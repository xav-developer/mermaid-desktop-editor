import { expect, test, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { launchApp, launchEnvironment, activeTab, setContent, state, quitApp } from './helpers'

type Run = Awaited<ReturnType<typeof launchApp>>
type ExplorerReadProbe = { entered: boolean; finished: boolean; release: () => void; restore: () => void }
const row = (page: Page, key: string) => page.locator(`[role="treeitem"][data-path=${JSON.stringify(key)}]`)
// Приложение печатает сокращённый путь нативным разделителем: `\` на Windows.
const SEP = process.platform === 'win32' ? '\\' : '/'

test('основная строка: немедленный selection, реальные click/dblclick, dirty dedup и directory link', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    await fs.symlink(root, path.join(root, 'cycle'), 'dir')
    await choose(run, root)
    await run.app.evaluate(
      (_, target) => {
        const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
        const original = fs.promises.readFile
        const probe = { reads: 0 }
        ;(globalThis as unknown as { fileReadProbe: typeof probe }).fileReadProbe = probe
        fs.promises.readFile = (async (...args: Parameters<typeof original>) => {
          if (String(args[0]) === target) probe.reads++
          return original(...args)
        }) as typeof original
      },
      path.join(root, 'top.mmd')
    )
    await setContent(run.page, 'flowchart TD\n Initial-->Dirty')
    const initial = await state(run.page)
    const tree = run.page.getByRole('tree')
    const header = run.page.locator('.explorer__header')
    const expand = header.getByRole('button', { name: 'Развернуть ветку', exact: true })
    const collapse = header.getByRole('button', { name: 'Свернуть ветку', exact: true })
    for (const target of ['.explorer__name', '.explorer__icon', '.explorer__label']) {
      const file = row(run.page, 'top.mmd').locator(target)
      const folder = row(run.page, 'a').locator(target)
      const position = target === '.explorer__label' ? { x: 215, y: 11 } : undefined
      await folder.click({ position })
      await expect(row(run.page, 'a')).toHaveAttribute('aria-selected', 'true')
      await expect(row(run.page, 'a')).toHaveAttribute('aria-expanded', 'false')
      await expect(tree).toBeFocused()
      await expect(expand).toBeEnabled()
      await folder.dblclick({ position })
      await expect(row(run.page, 'a')).toHaveAttribute('aria-expanded', 'true')
      await expect(row(run.page, 'a/inside.MMD')).toBeVisible()
      await folder.click({ position })
      await expect(row(run.page, 'a')).toHaveAttribute('aria-expanded', 'true')
      await folder.dblclick({ position })
      await expect(row(run.page, 'a')).toHaveAttribute('aria-expanded', 'false')
      await file.click({ position })
      await expect(row(run.page, 'top.mmd')).toHaveAttribute('aria-selected', 'true')
      await expect(expand).toBeDisabled()
      await expect(collapse).toBeDisabled()
      expect((await state(run.page)).activeId).toBe(initial.activeId)
      expect(
        (await state(run.page)).tabs.map(({ docId, content, saveState }) => ({ docId, content, saveState }))
      ).toEqual(initial.tabs.map(({ docId, content, saveState }) => ({ docId, content, saveState })))
    }
    expect(
      await run.app.evaluate(
        () => (globalThis as unknown as { fileReadProbe: { reads: number } }).fileReadProbe.reads
      )
    ).toBe(0)
    await row(run.page, 'top.mmd').locator('.explorer__icon').dblclick()
    await expect.poll(async () => (await activeTab(run.page)).path).toBe(path.join(root, 'top.mmd'))
    expect((await state(run.page)).tabs).toHaveLength(initial.tabs.length + 1)
    await setContent(run.page, 'flowchart TD\n Dirty-->Preserved')
    const opened = await activeTab(run.page)
    await run.page.evaluate((id) => {
      ;(window as unknown as { __MDE_TEST__: { activate: (id: string) => void } }).__MDE_TEST__.activate(id)
    }, initial.activeId!)
    await row(run.page, 'top.mmd').locator('.explorer__name').click()
    expect((await state(run.page)).activeId).toBe(initial.activeId)
    await row(run.page, 'top.mmd').locator('.explorer__name').dblclick()
    await expect.poll(async () => (await state(run.page)).activeId).toBe(opened.docId)
    for (const target of ['.explorer__name', '.explorer__icon', '.explorer__label']) {
      await row(run.page, 'top.mmd')
        .locator(target)
        .dblclick(target === '.explorer__label' ? { position: { x: 180, y: 11 } } : {})
      expect((await state(run.page)).tabs).toHaveLength(initial.tabs.length + 1)
      expect((await activeTab(run.page)).content).toContain('Dirty-->Preserved')
    }
    await row(run.page, 'cycle').locator('.explorer__label').dblclick()
    await tree.press('Enter')
    await tree.press('ArrowRight')
    await expect(row(run.page, 'cycle')).not.toHaveAttribute('aria-expanded')
    await expect(row(run.page, 'cycle').getByRole('button')).toHaveCount(0)
    expect((await state(run.page)).activeId).toBe(opened.docId)
    await row(run.page, 'a').click()
    await tree.press('Enter')
    await expect(row(run.page, 'a')).toHaveAttribute('aria-expanded', 'true')
    await tree.press('ArrowRight')
    await expect(row(run.page, 'a/deep')).toHaveAttribute('aria-selected', 'true')
    await tree.press('ArrowLeft')
    await expect(row(run.page, 'a')).toHaveAttribute('aria-selected', 'true')
    await tree.press('Home')
    await expect(row(run.page, '')).toHaveAttribute('aria-selected', 'true')
    await tree.press('End')
    await expect(row(run.page, 'top.mmd')).toHaveAttribute('aria-selected', 'true')
    await tree.press('Enter')
    expect((await activeTab(run.page)).docId).toBe(opened.docId)
    expect((await activeTab(run.page)).content).toContain('Dirty-->Preserved')
    const descendant = await tree.getAttribute('aria-activedescendant')
    await expect(run.page.locator(`#${descendant}`)).toHaveAttribute('aria-selected', 'true')
    await fs.unlink(path.join(root, 'top.mmd'))
    await expect(row(run.page, 'top.mmd')).toHaveCount(0)
    await expect(row(run.page, '')).toHaveAttribute('aria-selected', 'true')
    await expect(tree).toBeFocused()
  } finally {
    await run.close()
  }
})

test('chevron изолирует реальный двойной gesture и сохраняет native detail=0', async () => {
  const run = await launchApp()
  try {
    await choose(run, await fixture(run))
    const initial = (await state(run.page)).activeId
    const folder = row(run.page, 'a')
    const toggle = folder.getByRole('button', { name: /^(Развернуть|Свернуть) папку$/ })
    await toggle.click()
    await expect(folder).toHaveAttribute('aria-expanded', 'true')
    await toggle.dblclick()
    await expect(folder).toHaveAttribute('aria-expanded', 'false')
    await toggle.dblclick()
    await expect(folder).toHaveAttribute('aria-expanded', 'true')
    await toggle.evaluate((button) => (button as HTMLButtonElement).click())
    await expect(folder).toHaveAttribute('aria-expanded', 'false')
    await expect(folder).toHaveAttribute('aria-selected', 'true')
    expect((await state(run.page)).activeId).toBe(initial)
  } finally {
    await run.close()
  }
})

for (const expanded of [false, true]) {
  test(`repair1: chevron dblclick из expanded=${expanded} сохраняет focus и последующую клавиатуру`, async () => {
    const run = await launchApp()
    try {
      await choose(run, await fixture(run))
      const folder = row(run.page, 'a')
      const tree = run.page.getByRole('tree')
      const toggle = folder.getByRole('button', { name: /^(Развернуть|Свернуть) папку$/ })
      if (expanded) {
        await toggle.click()
        await expect(row(run.page, 'a/deep')).toBeVisible()
      }
      await toggle.dblclick()
      await expect(folder).toHaveAttribute('aria-expanded', String(!expanded))
      await expect(tree).toBeFocused()
      if (!expanded) await expect(row(run.page, 'a/deep')).toBeVisible()
      // page.keyboard не возвращает focus на tree, в отличие от locator.press().
      await run.page.keyboard.press('ArrowDown')
      await expect(row(run.page, expanded ? 'b' : 'a/deep')).toHaveAttribute('aria-selected', 'true')
      await folder.locator('.explorer__label').click()
      await run.page.keyboard.press('ArrowRight')
      await expect(folder).toHaveAttribute('aria-expanded', 'true')
      await expect(row(run.page, expanded ? 'a' : 'a/deep')).toHaveAttribute('aria-selected', 'true')
      await run.page.keyboard.press('End')
      await expect(row(run.page, 'top.mmd')).toHaveAttribute('aria-selected', 'true')
      await expect(tree).toBeFocused()
    } finally {
      await run.close()
    }
  })
}

for (const childKind of ['directory', 'file'] as const) {
  test(`repair1: dblclick по строке при загрузке, read завершается между clicks, ребёнок ${childKind} не активируется`, async () => {
    const run = await launchApp()
    try {
      const root = await fixture(run)
      const target = childKind === 'directory' ? 'a' : 'loading-file'
      const child = childKind === 'directory' ? 'a/deep' : 'loading-file/child.mmd'
      if (childKind === 'file') {
        await fs.mkdir(path.join(root, target))
        await fs.writeFile(path.join(root, child), 'flowchart TD\n Child-->File')
      }
      await choose(run, root)
      const initial = await state(run.page)
      await run.app.evaluate(
        (_, target) => {
          const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
          const original = fs.promises.readdir
          let release!: () => void
          const gate = new Promise<void>((resolve) => {
            release = resolve
          })
          const probe: ExplorerReadProbe = {
            entered: false,
            finished: false,
            release,
            restore: () => {
              fs.promises.readdir = original
            }
          }
          ;(globalThis as unknown as { detailReadProbe: ExplorerReadProbe }).detailReadProbe = probe
          fs.promises.readdir = (async (...args: Parameters<typeof original>) => {
            const result = await original(...args)
            if (String(args[0]) === target && typeof args[1] === 'object' && !args[1]?.encoding) {
              probe.entered = true
              await gate
              probe.finished = true
            }
            return result
          }) as typeof original
        },
        path.join(root, target)
      )
      const folder = row(run.page, target)
      const label = folder.locator('.explorer__label')
      const iconSize = await folder.locator('.explorer__icon').boundingBox()
      await folder.getByRole('button', { name: 'Развернуть папку', exact: true }).click()
      await expect(folder).toHaveAttribute('aria-busy', 'true')
      const loader = folder.locator('.explorer__loader')
      await expect(loader).toBeVisible()
      await run.page.emulateMedia({ reducedMotion: 'reduce' })
      await expect(loader).toHaveCSS('animation-name', 'none')
      expect(await loader.boundingBox()).toEqual(iconSize)
      await expect(folder.locator('.explorer__detail')).toHaveCount(0)
      await run.page.exposeFunction('releaseDetailRead', () =>
        run.app.evaluate(() =>
          (globalThis as unknown as { detailReadProbe: ExplorerReadProbe }).detailReadProbe.release()
        )
      )
      type ClickTrace = {
        detail: number
        path: string | undefined
        loading: string | null
        childPresent: boolean
      }
      await run.page.evaluate(
        ({ target, child }) => {
          const events: ClickTrace[] = []
          ;(window as unknown as { detailClicks: ClickTrace[] }).detailClicks = events
          document.addEventListener(
            'click',
            (event) => {
              const element = event.target as HTMLElement
              events.push({
                detail: event.detail,
                path: element.closest<HTMLElement>('[data-path]')?.dataset.path,
                loading: document.querySelector(`[data-path="${target}"]`)!.getAttribute('aria-busy'),
                childPresent: Boolean(document.querySelector(`[data-path="${child}"]`))
              })
              if (events.length === 1)
                void (window as unknown as { releaseDetailRead: () => Promise<void> }).releaseDetailRead()
            },
            { capture: true }
          )
        },
        { target, child }
      )
      const before = await label.boundingBox()
      await label.dblclick({ delay: 100, position: { x: 120, y: 10 } })
      const events = await run.page.evaluate(
        () => (window as unknown as { detailClicks: ClickTrace[] }).detailClicks
      )
      console.info('repair1 detail clicks', events)
      expect(events).toHaveLength(2)
      expect(events[0]).toMatchObject({ detail: 1, path: target, loading: 'true', childPresent: false })
      // Доказываем нужное окно гонки: второй настоящий click уже после применения read.
      expect(events[1]).toMatchObject({ detail: 2, loading: 'false', childPresent: true })
      await expect(folder).toHaveAttribute('aria-selected', 'true')
      await expect(folder).toHaveAttribute('aria-expanded', 'false')
      await expect(row(run.page, child)).toHaveCount(0)
      expect((await state(run.page)).activeId).toBe(initial.activeId)
      expect((await state(run.page)).tabs).toEqual(initial.tabs)
      expect(events[1]!.path).toBe(target)
      expect(await label.boundingBox()).toEqual(before)
      await expect(folder.locator('.explorer__detail')).toHaveCount(0)
      await expect(folder).toHaveAttribute('aria-selected', 'true')
      await folder.getByRole('button', { name: 'Развернуть папку', exact: true }).click()
      await expect(row(run.page, child)).toHaveAttribute('aria-selected', 'false')
      if (childKind === 'directory')
        await expect(row(run.page, child)).toHaveAttribute('aria-expanded', 'false')
    } finally {
      await run.app.evaluate(() => {
        const probe = (globalThis as unknown as { detailReadProbe?: ExplorerReadProbe }).detailReadProbe
        probe?.release()
        probe?.restore()
      })
      await run.close()
    }
  })
}

test('геометрия SVG/header/строк, hover без сдвига, ru/en, zoom и pointer capture resize', async () => {
  const run = await launchApp()
  try {
    await choose(run, await fixture(run))
    const separator = run.page.locator('.explorer-separator')
    const bounds = (key: string) => settledNameBounds(run.page, key)
    const before = await bounds('a')
    await row(run.page, 'a').hover()
    expect(await bounds('a')).toEqual(before)
    await row(run.page, 'a').click()
    expect(await bounds('a')).toEqual(before)
    await row(run.page, 'a').locator('.explorer__label').dblclick()
    expect(await bounds('a')).toEqual(before)
    const handle = (await separator.boundingBox())!
    await run.page.mouse.move(handle.x + 3, handle.y + 30)
    await run.page.mouse.down()
    await run.page.mouse.move(handle.x + 63, handle.y + 50)
    await run.page.mouse.up()
    await expect(separator).toHaveAttribute('aria-valuenow', '300')
    await run.page.mouse.move(handle.x + 100, handle.y + 50)
    await expect(separator).toHaveAttribute('aria-valuenow', '300')
    for (const language of ['ru', 'en'] as const) {
      await run.app.evaluate(({ BrowserWindow }, language) => {
        const win = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )!
        win.setSize(720, 480)
        win.webContents.setZoomFactor(1.5)
        win.webContents.send('menu:command', { command: 'view.language', payload: language })
        win.webContents.send('menu:command', { command: 'view.toggleTheme' })
      }, language)
      await expect(run.page.locator('html')).toHaveAttribute('lang', language)
      const names =
        language === 'ru'
          ? ['Открыть папку…', 'Развернуть ветку', 'Свернуть ветку']
          : ['Open folder…', 'Expand branch', 'Collapse branch']
      for (const name of names) {
        const button = run.page.locator('.explorer__header').getByRole('button', { name, exact: true })
        await expect(button).toHaveAttribute('title', name)
        await expect(button.locator('svg')).toHaveAttribute('aria-hidden', 'true')
      }
      for (const key of ['Home', 'End']) {
        await separator.focus()
        await separator.press(key)
        const geometry = await run.page.locator('.explorer').evaluate((panel) => {
          const header = panel.querySelector('.explorer__header')!.getBoundingClientRect()
          return {
            header: header.height,
            rows: [...panel.querySelectorAll('.explorer__label')].map(
              (el) => el.getBoundingClientRect().height
            ),
            buttons: [...panel.querySelectorAll('.explorer__header button')].map((el) => {
              const box = el.getBoundingClientRect()
              const icon = el.querySelector('svg')!.getBoundingClientRect()
              return (
                box.width === 26 &&
                box.height === 26 &&
                icon.width === 18 &&
                icon.height === 18 &&
                box.right <= header.right &&
                box.bottom <= header.bottom
              )
            }),
            chevrons: [...panel.querySelectorAll('.tool-btn--tree-chevron')].map((el) => {
              const box = el.getBoundingClientRect()
              const icon = el.querySelector('svg')!.getBoundingClientRect()
              return box.width === 20 && box.height === 24 && icon.width === 18 && icon.height === 18
            }),
            overflow: document.documentElement.scrollWidth > innerWidth
          }
        })
        expect(geometry.header).toBe(34)
        expect(geometry.rows.every((height) => height === 24)).toBe(true)
        expect(geometry.buttons).toEqual([true, true, true])
        expect(geometry.chevrons.length).toBeGreaterThan(0)
        expect(geometry.chevrons.every(Boolean)).toBe(true)
        expect(geometry.overflow).toBe(false)
      }
    }
  } finally {
    await run.close()
  }
})

test('repair2: invalidation не сдвигает строки и обновляет список', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    await choose(run, root)
    const folder = row(run.page, 'a')
    const before = await settledNameBounds(run.page, 'a')
    await run.app.evaluate((_, root) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const original = fs.promises.readdir
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const probe: ExplorerReadProbe = {
        entered: false,
        finished: false,
        release,
        restore: () => {
          fs.promises.readdir = original
        }
      }
      ;(globalThis as unknown as { geometryReadProbe: ExplorerReadProbe }).geometryReadProbe = probe
      fs.promises.readdir = (async (...args: Parameters<typeof original>) => {
        const result = await original(...args)
        if (String(args[0]) === root && typeof args[1] === 'object' && !args[1]?.encoding) {
          probe.entered = true
          await gate
          probe.finished = true
        }
        return result
      }) as typeof original
    }, root)
    // Настоящая запись/watcher invalidation после reference, без подмены DOM/store.
    await fs.writeFile(path.join(root, 'new.mmd'), 'flowchart TD\n A-->Changed')
    await expect
      .poll(() =>
        run.app.evaluate(
          () => (globalThis as unknown as { geometryReadProbe: ExplorerReadProbe }).geometryReadProbe.entered
        )
      )
      .toBe(true)
    await expect(row(run.page, '')).toHaveAttribute('aria-busy', 'true')
    await expect(row(run.page, '').locator('.explorer__loader')).toBeVisible()
    await expect(row(run.page, '').locator('.explorer__detail')).toHaveCount(0)
    await expect(row(run.page, 'top.mmd')).toBeVisible()
    await expect(row(run.page, 'new.mmd')).toHaveCount(0)
    const loading = await folder.locator('.explorer__name').boundingBox()
    expect(loading).toEqual(before)
    await folder.hover()
    expect(await folder.locator('.explorer__name').boundingBox()).toEqual(loading)
    await folder.click()
    await expect(folder).toHaveAttribute('aria-selected', 'true')
    await expect(folder).toHaveAttribute('aria-expanded', 'false')
    expect(await folder.locator('.explorer__name').boundingBox()).toEqual(loading)
    await run.app.evaluate(() =>
      (globalThis as unknown as { geometryReadProbe: ExplorerReadProbe }).geometryReadProbe.release()
    )
    // Равенство проверяется один раз: helper ждёт состояние, а не нужную геометрию.
    expect(await settledNameBounds(run.page, 'a')).toEqual(before)
    await expect(row(run.page, 'new.mmd')).toBeVisible()
  } finally {
    await run.app.evaluate(() => {
      const probe = (globalThis as unknown as { geometryReadProbe?: ExplorerReadProbe }).geometryReadProbe
      probe?.release()
      probe?.restore()
    })
    await run.close()
  }
})

test('сохранение из редактора обновляет каталог без сдвига строк', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    await choose(run, root)
    await row(run.page, 'top.mmd').locator('.explorer__label').dblclick()
    await expect.poll(async () => (await activeTab(run.page)).path).toBe(path.join(root, 'top.mmd'))
    const content = 'flowchart TD\n Saved-->FromEditor'
    await run.page.locator('.cm-content').fill(content)
    const before = await settledNameBounds(run.page, 'a')
    await run.app.evaluate((_, root) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const original = fs.promises.readdir
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const probe: ExplorerReadProbe = {
        entered: false,
        finished: false,
        release,
        restore: () => {
          fs.promises.readdir = original
        }
      }
      ;(globalThis as unknown as { saveReadProbe: ExplorerReadProbe }).saveReadProbe = probe
      fs.promises.readdir = (async (...args: Parameters<typeof original>) => {
        const result = await original(...args)
        if (String(args[0]) === root && typeof args[1] === 'object' && !args[1]?.encoding) {
          probe.entered = true
          await gate
          probe.finished = true
        }
        return result
      }) as typeof original
    }, root)
    await run.app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu()!
        .items.flatMap((entry) => entry.submenu?.items ?? [])
        .find((entry) => entry.accelerator === 'CmdOrCtrl+S')!
      item.click(
        item,
        BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))!,
        { triggeredByAccelerator: true }
      )
    })
    await expect.poll(() => fs.readFile(path.join(root, 'top.mmd'), 'utf8')).toBe(content)
    await expect
      .poll(() =>
        run.app.evaluate(
          () => (globalThis as unknown as { saveReadProbe: ExplorerReadProbe }).saveReadProbe.entered
        )
      )
      .toBe(true)
    const rootRow = row(run.page, '')
    await expect(rootRow).toHaveAttribute('aria-busy', 'true')
    await expect(rootRow.locator('.explorer__loader')).toBeVisible()
    await expect(rootRow.locator('.explorer__detail')).toHaveCount(0)
    await expect(row(run.page, 'top.mmd')).toBeVisible()
    expect(await row(run.page, 'a').locator('.explorer__name').boundingBox()).toEqual(before)
    await run.app.evaluate(() =>
      (globalThis as unknown as { saveReadProbe: ExplorerReadProbe }).saveReadProbe.release()
    )
    expect(await settledNameBounds(run.page, 'a')).toEqual(before)
    await expect(rootRow.locator('.explorer__loader')).toHaveCount(0)
    await expect(rootRow.locator('.explorer__icon')).toBeVisible()
    await expect.poll(async () => (await activeTab(run.page)).saveState).toBe('clean')
  } finally {
    await run.app.evaluate(() => {
      const probe = (globalThis as unknown as { saveReadProbe?: ExplorerReadProbe }).saveReadProbe
      probe?.release()
      probe?.restore()
    })
    await run.close()
  }
})

async function settledNameBounds(
  page: Page,
  key: string
): Promise<{ x: number; y: number; width: number; height: number }> {
  // Busy и bbox читаются в одной renderer-задаче: между проверкой и замером read не вклинится.
  const snapshot = await page.waitForFunction(
    (key) => {
      const root = document.querySelector('[role="treeitem"][data-path=""]')
      const name = document.querySelector(
        `[role="treeitem"][data-path=${JSON.stringify(key)}] .explorer__name`
      )
      if (root?.getAttribute('aria-busy') !== 'false' || !name) return null
      const { x, y, width, height } = name.getBoundingClientRect()
      return { x, y, width, height }
    },
    key,
    { timeout: 15_000 }
  )
  try {
    const bounds = await snapshot.jsonValue()
    if (!bounds) throw new Error('Не получена геометрия строки после загрузки root')
    return bounds
  } finally {
    await snapshot.dispose()
  }
}

test('retry/loading detail вне activation area; двойной gesture не повторяет pending read; native Enter', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    await choose(run, root)
    await run.app.evaluate(
      (_, target) => {
        const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
        const original = fs.promises.readdir
        let release!: () => void
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        const probe = { reads: 0, release, fail: true }
        ;(globalThis as unknown as { retryProbe: typeof probe }).retryProbe = probe
        fs.promises.readdir = (async (...args: Parameters<typeof original>) => {
          // DirectoryExplorer.list; не считаем отдельное чтение watcher через readdirp.
          if (String(args[0]) === target && typeof args[1] === 'object' && !args[1]?.encoding) {
            probe.reads++
            if (probe.reads === 2) await gate
            if (probe.fail) throw Object.assign(new Error('Ошибка fixture'), { code: 'EACCES' })
          }
          return original(...args)
        }) as typeof original
      },
      path.join(root, 'a')
    )
    const folder = row(run.page, 'a')
    const tree = run.page.getByRole('tree')
    await folder.locator('.explorer__label').dblclick()
    const retry = folder.getByRole('button', { name: 'Повторить загрузку', exact: true })
    await expect(retry).toBeVisible()
    await folder.locator('.explorer__detail').dblclick({ position: { x: 20, y: 6 } })
    await expect(folder).toHaveAttribute('aria-expanded', 'true')
    await retry.dblclick()
    await expect(folder).toHaveAttribute('aria-busy', 'true')
    await expect(folder).toHaveAttribute('aria-selected', 'true')
    await expect(row(run.page, 'b')).toHaveAttribute('aria-expanded', 'false')
    await expect(row(run.page, 'node_modules')).toHaveAttribute('aria-expanded', 'false')
    await folder.locator('.explorer__detail').dblclick()
    await expect(folder).toHaveAttribute('aria-expanded', 'true')
    expect(
      await run.app.evaluate(
        () => (globalThis as unknown as { retryProbe: { reads: number } }).retryProbe.reads
      )
    ).toBe(2)
    await run.app.evaluate(() =>
      (globalThis as unknown as { retryProbe: { release: () => void } }).retryProbe.release()
    )
    await expect(retry).toBeVisible()
    await run.app.evaluate(() => {
      ;(globalThis as unknown as { retryProbe: { fail: boolean } }).retryProbe.fail = false
    })
    await retry.dblclick()
    await expect(row(run.page, 'a/inside.MMD')).toBeVisible()
    await expect(folder).toHaveAttribute('aria-expanded', 'true')
    await expect(folder).toHaveAttribute('aria-selected', 'true')
    await expect(tree).toBeFocused()
    expect(
      await run.app.evaluate(
        () => (globalThis as unknown as { retryProbe: { reads: number } }).retryProbe.reads
      )
    ).toBe(3)
    await run.app.evaluate(() => {
      ;(globalThis as unknown as { retryProbe: { fail: boolean } }).retryProbe.fail = true
    })
    await fs.writeFile(path.join(root, 'a', 'trigger.mmd'), '')
    await expect(retry).toBeVisible()
    await run.app.evaluate(() => {
      ;(globalThis as unknown as { retryProbe: { fail: boolean } }).retryProbe.fail = false
    })
    await retry.focus()
    await retry.press('Enter')
    await expect(row(run.page, 'a/trigger.mmd')).toBeVisible()
    await expect(folder).toHaveAttribute('aria-expanded', 'true')
    await expect(tree).toBeFocused()
  } finally {
    await run.app.evaluate(() =>
      (globalThis as unknown as { retryProbe?: { release: () => void } }).retryProbe?.release()
    )
    await run.close()
  }
})

async function fixture(run: Run): Promise<string> {
  const root = path.join(run.workDir, 'root')
  await fs.mkdir(path.join(root, 'a', 'deep'), { recursive: true })
  await fs.mkdir(path.join(root, 'b'))
  await fs.mkdir(path.join(root, '.hidden'))
  await fs.mkdir(path.join(root, 'node_modules'))
  for (const name of ['a/inside.MMD', 'a/deep/nested.mermaid', 'top.mmd', 'ignored.md', 'other.txt'])
    await fs.writeFile(path.join(root, name), 'flowchart TD\n A-->B')
  return fs.realpath(root)
}

async function choose(run: Run, folder: string): Promise<void> {
  await run.app.evaluate(({ BrowserWindow }, folder) => {
    process.env['MDE_E2E_OPEN_FOLDER'] = folder
    BrowserWindow.getAllWindows()
      .find((win) => win.webContents.getURL().endsWith('/index.html'))!
      .webContents.send('menu:command', { command: 'file.openFolder' })
  }, folder)
  const root = await fs.realpath(folder)
  await expect(run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)).toBeVisible()
  await expect(
    run.page.locator(`[role=treeitem][title=${JSON.stringify(path.join(root, 'top.mmd'))}]`)
  ).toBeVisible()
}

test('wide root: визуальный порядок компонентов RTL-пути', async () => {
  const run = await launchApp()
  try {
    const folder = path.join(run.workDir, 'מסמכים', 'docs')
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(path.join(folder, 'top.mmd'), '')
    await choose(run, folder)
    const root = await fs.realpath(folder)
    const item = run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
    const wide = item.locator('.explorer__root-path')
    await expect(wide).toHaveText(`[ ...${SEP}מסמכים${SEP}docs ]`)
    const positions = await wide.evaluate((element, separator) => {
      const text = element.querySelector('bdi')!.firstChild!
      const value = text.textContent!
      const measure = (start: number, length: number): number => {
        const range = document.createRange()
        range.setStart(text, start)
        range.setEnd(text, start + length)
        return range.getBoundingClientRect().left
      }
      return [
        measure(0, 3),
        measure(3, 1),
        measure(value.indexOf('מסמכים'), 'מסמכים'.length),
        measure(value.lastIndexOf(separator), 1),
        measure(value.indexOf('docs'), 4)
      ]
    }, SEP)
    for (let i = 1; i < positions.length; i++) expect(positions[i]).toBeGreaterThan(positions[i - 1]!)
  } finally {
    await run.close()
  }
})

test('короткий полный путь восстановленного недоступного root виден без ellipsis', async () => {
  let run = await launchApp()
  const workDirs = [run.workDir]
  try {
    const userData = run.userData
    const root = path.resolve('/', path.basename(run.workDir), 'docs')
    await quitApp(run)
    const settingsPath = path.join(userData, 'settings.json')
    const saved = JSON.parse(await fs.readFile(settingsPath, 'utf8'))
    saved.explorer = { rootPaths: [root], width: 360, visible: true }
    await fs.writeFile(settingsPath, JSON.stringify(saved))
    run = await launchApp({ userData })
    workDirs.push(run.workDir)
    const item = row(run.page, '')
    await expect(item).toHaveAttribute('title', root)
    await expect(item).toHaveAttribute('aria-label', `docs [ ${root} ]`)
    await expect(item.getByRole('alert')).toBeVisible()
    const geometry = await item.locator('.explorer__root-clip').evaluate((clip) => {
      const text = clip.querySelector('bdi')!.firstChild!
      const range = document.createRange()
      range.selectNodeContents(text)
      const bounds = range.getBoundingClientRect()
      const container = clip.getBoundingClientRect()
      return {
        text: text.textContent,
        left: bounds.left,
        right: bounds.right,
        container: { left: container.left, right: container.right }
      }
    })
    expect(geometry.text).toBe(root)
    expect(geometry.left).toBeGreaterThanOrEqual(geometry.container.left)
    expect(geometry.right).toBeLessThanOrEqual(geometry.container.right)
  } finally {
    await run.close()
    for (const dir of workDirs) await fs.rm(dir, { recursive: true, force: true })
  }
})

test('при ширине 200 помещающийся путь сохраняет родительский компонент', async () => {
  const run = await launchApp()
  try {
    const folder = path.join(run.workDir, 'a', 'docs')
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(path.join(folder, 'top.mmd'), '')
    await choose(run, folder)
    const root = await fs.realpath(folder)
    const item = run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
    const separator = run.page.getByRole('separator', { name: 'Ширина проводника' })
    await separator.focus()
    await separator.press('Home')
    for (let i = 0; i < 6; i++) await separator.press('ArrowRight')
    await expect(separator).toHaveAttribute('aria-valuenow', '200')
    const geometry = await item.locator('.explorer__root-clip').evaluate((clip) => {
      const text = clip.querySelector('bdi')!.firstChild!
      const range = document.createRange()
      range.selectNodeContents(text)
      const bounds = range.getBoundingClientRect()
      const container = clip.getBoundingClientRect()
      return {
        text: text.textContent,
        left: bounds.left,
        right: bounds.right,
        clipLeft: container.left,
        clipRight: container.right
      }
    })
    expect(geometry.text).toBe(`...${SEP}a${SEP}docs`)
    expect(geometry.left).toBeGreaterThanOrEqual(geometry.clipLeft)
    expect(geometry.right).toBeLessThanOrEqual(geometry.clipRight)
  } finally {
    await run.close()
  }
})

test('repair2: узкий root не перекрывается Remove в обеих темах', async () => {
  const run = await launchApp()
  try {
    const folder = path.join(run.workDir, 'long-parent-directory-for-explorer', 'docs')
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(path.join(folder, 'top.mmd'), '')
    for (let i = 0; i < 50; i++) await fs.writeFile(path.join(folder, `file-${i}.mmd`), '')
    await choose(run, folder)
    const root = await fs.realpath(folder)
    const item = run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
    await expect(item.locator('.explorer__root-path')).toHaveText(
      `[ ...${SEP}long-parent-directory-for-explorer${SEP}docs ]`
    )
    await expect(item.locator('.explorer__root-path')).toBeVisible()
    const separator = run.page.getByRole('separator', { name: 'Ширина проводника' })
    await separator.focus()
    await separator.press('Home')
    await expect(separator).toHaveAttribute('aria-valuenow', '140')
    await expect(item).toHaveAttribute('aria-label', `docs [ ${root} ]`)
    for (let theme = 0; theme < 2; theme++) {
      const dark = await run.page.locator('html').evaluate((html) => html.classList.contains('theme-dark'))
      await expect(item).toHaveAttribute('title', root)
      const geometry = await item.evaluate((element, separator) => {
        const name = element.querySelector('.explorer__name')!.getBoundingClientRect()
        const pathElement = element.querySelector('.explorer__root-path')!
        const pathBox = pathElement.getBoundingClientRect()
        const remove = element.querySelector('.explorer__remove')!.getBoundingClientRect()
        const text = pathElement.querySelector('bdi')!.firstChild!
        const value = text.textContent!
        const start = value.lastIndexOf(`${separator}docs`)
        const range = document.createRange()
        range.setStart(text, start)
        range.setEnd(text, start + 5)
        const suffix = range.getBoundingClientRect()
        const nameText = element.querySelector('.explorer__name')!.firstChild!
        range.selectNodeContents(nameText)
        const fullName = range.getBoundingClientRect()
        const open = document.createRange()
        open.selectNodeContents(pathElement.firstChild!)
        const close = document.createRange()
        close.selectNodeContents(pathElement.lastChild!)
        const openBox = open.getBoundingClientRect()
        const closeBox = close.getBoundingClientRect()
        return {
          nameWidth: name.width,
          nameRight: name.right,
          pathWidth: pathBox.width,
          pathRight: pathBox.right,
          suffixLeft: suffix.left,
          suffixRight: suffix.right,
          pathLeft: pathBox.left,
          removeLeft: remove.left,
          fullNameLeft: fullName.left,
          fullNameRight: fullName.right,
          openLeft: openBox.left,
          openRight: openBox.right,
          closeLeft: closeBox.left,
          closeRight: closeBox.right,
          text: pathElement.textContent,
          hitRemove:
            document
              .elementFromPoint(remove.left + remove.width / 2, remove.top + remove.height / 2)
              ?.closest('.explorer__remove') !== null
        }
      }, SEP)
      expect(geometry.nameWidth).toBeGreaterThan(14)
      expect(geometry.pathWidth).toBeGreaterThan(0)
      expect(geometry.nameRight).toBeLessThanOrEqual(geometry.removeLeft)
      expect(geometry.pathRight).toBeLessThanOrEqual(geometry.removeLeft)
      expect(geometry.suffixLeft).toBeGreaterThanOrEqual(geometry.pathLeft)
      expect(geometry.suffixRight).toBeLessThanOrEqual(geometry.pathRight)
      expect(geometry.fullNameLeft).toBeGreaterThanOrEqual(geometry.pathLeft - geometry.nameWidth)
      expect(geometry.fullNameRight).toBeLessThanOrEqual(geometry.nameRight)
      expect(geometry.text).toBe(`[ ...${SEP}long-parent-directory-for-explorer${SEP}docs ]`)
      expect(geometry.openLeft).toBeGreaterThanOrEqual(geometry.pathLeft)
      expect(geometry.openRight).toBeLessThanOrEqual(geometry.suffixLeft)
      expect(geometry.closeLeft).toBeGreaterThanOrEqual(geometry.suffixRight)
      expect(geometry.closeRight).toBeLessThanOrEqual(geometry.pathRight)
      expect(geometry.hitRemove).toBe(true)
      await run.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().endsWith('/index.html'))!
          .webContents.send('menu:command', { command: 'view.toggleTheme' })
      })
      await expect
        .poll(() => run.page.locator('html').evaluate((html) => html.classList.contains('theme-dark')))
        .toBe(!dark)
    }
    await item.getByRole('button', { name: `Убрать папку из проводника ${root}` }).click()
    await expect(item).toHaveCount(0)
  } finally {
    await run.close()
  }
})

test('папка, формат, dedup, alias active marker, внешний файл и dirty root switch', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    await fs.symlink(root, path.join(root, 'cycle'), 'dir')
    await fs.symlink(path.join(root, 'top.mmd'), path.join(root, 'alias.mmd'))
    await choose(run, root)
    await expect(row(run.page, '.hidden')).toBeVisible()
    await expect(row(run.page, 'node_modules')).toBeVisible()
    await expect(row(run.page, 'ignored.md')).toHaveCount(0)
    await expect(row(run.page, 'cycle')).not.toHaveAttribute('aria-expanded')
    await row(run.page, 'top.mmd').dblclick()
    await expect
      .poll(async () => (await state(run.page)).tabs.filter((tab) => Boolean(tab.path)).length)
      .toBe(1)
    const opened = (await state(run.page)).tabs.length
    await row(run.page, 'alias.mmd').dblclick()
    await expect(row(run.page, 'top.mmd')).toHaveAttribute('data-active', 'true')
    await expect(row(run.page, 'alias.mmd')).toHaveAttribute('data-active', 'true')
    expect((await state(run.page)).tabs.length).toBe(opened)
    await setContent(run.page, 'flowchart TD\n Dirty-->Preserved')
    const dirty = await activeTab(run.page)
    await row(run.page, 'a').click()
    await expect(
      run.page.locator('.explorer__header').getByRole('button', { name: 'Развернуть ветку', exact: true })
    ).toBeEnabled()
    const outside = path.join(run.workDir, 'outside.mmd')
    await fs.writeFile(outside, 'flowchart LR\nX-->Y')
    await run.page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (file: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      outside
    )
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
    ).toBeVisible()
    await expect(row(run.page, 'a')).toHaveAttribute('aria-selected', 'true')
    const other = path.join(run.workDir, 'other')
    await fs.mkdir(other)
    await fs.writeFile(path.join(other, 'top.mmd'), 'flowchart LR\nX-->Y')
    await choose(run, other)
    expect((await state(run.page)).tabs.find((tab) => tab.docId === dirty.docId)?.content).toContain(
      'Dirty-->Preserved'
    )
    await run.page.evaluate(async (docId) => {
      const hooks = (
        window as unknown as {
          __MDE_TEST__: { activate: (id: string) => void; save: () => Promise<boolean> }
        }
      ).__MDE_TEST__
      hooks.activate(docId)
      if (!(await hooks.save())) throw new Error('Не удалось сохранить выбранную вкладку')
    }, dirty.docId)
    expect(await fs.readFile(path.join(root, 'top.mmd'), 'utf8')).toContain('Dirty-->Preserved')
    expect(await fs.readFile(path.join(other, 'top.mmd'), 'utf8')).toContain('X-->Y')
  } finally {
    await run.close()
  }
})

test('вложенные roots открывают один физический файл в одной вкладке', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    const nested = path.join(root, 'a')
    const file = path.join(nested, 'inside.MMD')
    await choose(run, root)
    await row(run.page, 'a').dblclick()
    await expect(row(run.page, 'a/inside.MMD')).toBeVisible()
    await row(run.page, 'a/inside.MMD').dblclick()
    await expect
      .poll(async () => (await state(run.page)).tabs.filter((tab) => tab.path === file).length)
      .toBe(1)
    const first = (await state(run.page)).tabs.find((tab) => tab.path === file)!
    await run.app.evaluate(({ BrowserWindow }, folder) => {
      process.env['MDE_E2E_OPEN_FOLDER'] = folder
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))!
        .webContents.send('menu:command', { command: 'file.openFolder' })
    }, nested)
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(nested)}]`)
    ).toBeVisible()
    await expect(row(run.page, 'inside.MMD')).toBeVisible()
    await row(run.page, 'inside.MMD').dblclick()
    await expect.poll(async () => (await activeTab(run.page)).docId).toBe(first.docId)
    expect((await state(run.page)).tabs.filter((tab) => tab.path === file)).toHaveLength(1)
  } finally {
    await run.close()
  }
})

test('synthetic mixed drop продолжает после ошибки папки и открывает остальные roots и файлы', async () => {
  const run = await launchApp()
  try {
    const folders = ['drop-a', 'drop-bad', 'drop-c'].map((name) => path.join(run.workDir, name))
    const files = ['drop-one.mmd', 'drop-two.mmd'].map((name) => path.join(run.workDir, name))
    await Promise.all(folders.map((folder) => fs.mkdir(folder)))
    await Promise.all(files.map((file) => fs.writeFile(file, 'flowchart LR\n A-->B')))
    const canonical = await Promise.all(folders.map((folder) => fs.realpath(folder)))
    await run.app.evaluate((_, bad) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const original = fs.promises.opendir
      fs.promises.opendir = (async (...args: Parameters<typeof original>) => {
        if (String(args[0]) === bad) throw new Error('injected failure')
        return original(...args)
      }) as typeof original
    }, canonical[1])
    await run.page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = true
      input.id = 'mixed-drop-input'
      document.body.append(input)
    })
    const cdp = await run.page.context().newCDPSession(run.page)
    const dom = await cdp.send('DOM.getDocument')
    const input = await cdp.send('DOM.querySelector', {
      nodeId: dom.root.nodeId,
      selector: '#mixed-drop-input'
    })
    const paths = [folders[0]!, files[0]!, folders[1]!, files[1]!, folders[2]!]
    await cdp.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: paths })
    const received = await run.page.locator('#mixed-drop-input').evaluate((element) => {
      const data = new DataTransfer()
      for (const file of Array.from((element as HTMLInputElement).files!)) data.items.add(file)
      const paths = Array.from(data.files, (file) => window.api.doc.droppedPath(file))
      document
        .querySelector('.app')!
        .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
      return paths
    })
    expect(received).toEqual(paths)
    await expect(run.page.locator('.toast--error').filter({ hasText: folders[1] })).toBeVisible()
    await expect
      .poll(async () => (await state(run.page)).tabs.map((tab) => tab.path).filter(Boolean))
      .toEqual(files)
    await expect
      .poll(() =>
        run.page.evaluate(() => window.api.explorer.state().then((s) => s.roots.map((root) => root.path)))
      )
      .toEqual([canonical[0], canonical[2]])
    await cdp.detach()
  } finally {
    await run.close()
  }
})

test('selected branch, collapse descendants, hide/show, resize и шесть комбинаций областей', async () => {
  const run = await launchApp()
  try {
    await choose(run, await fixture(run))
    const expand = run.page.locator('.explorer__header').getByRole('button', { name: 'Развернуть ветку' })
    const collapse = run.page.locator('.explorer__header').getByRole('button', { name: 'Свернуть ветку' })
    await row(run.page, 'a').click()
    await expand.click()
    await expect(row(run.page, 'a/deep/nested.mermaid')).toBeVisible()
    await expect(row(run.page, 'b')).toHaveAttribute('aria-expanded', 'false')
    await collapse.click()
    await row(run.page, 'a').getByRole('button', { name: 'Развернуть папку', exact: true }).click()
    await expect(row(run.page, 'a/deep')).toHaveAttribute('aria-expanded', 'false')
    const separator = run.page.getByRole('separator', { name: 'Ширина проводника' })
    await separator.focus()
    await separator.press('Home')
    await separator.press('ArrowRight')
    await expect(separator).toHaveAttribute('aria-valuenow', '150')
    const toggle = run.page.getByRole('button', { name: 'Проводник', exact: true })
    const originalRatio = await run.page.evaluate(() =>
      window.api.app.getSettings().then((s) => s.ui.splitRatio)
    )
    for (const explorer of [false, true]) {
      if ((await toggle.getAttribute('aria-pressed')) !== String(explorer)) await toggle.click()
      for (const layout of ['both', 'editor', 'preview']) {
        const code = run.page.getByRole('button', { name: 'Код', exact: true })
        const preview = run.page.getByRole('button', { name: 'Диаграмма', exact: true })
        if ((await code.getAttribute('aria-pressed')) === 'false') await code.click()
        if ((await preview.getAttribute('aria-pressed')) === 'false') await preview.click()
        if (layout === 'editor') await preview.click()
        if (layout === 'preview') await code.click()
        await expect(run.page.locator('.explorer')).toHaveCount(explorer ? 1 : 0)
        expect(await run.page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
          true
        )
      }
    }
    await expect(separator).toHaveAttribute('aria-valuenow', '150')
    await expect(row(run.page, 'a')).toHaveAttribute('aria-selected', 'true')
    await expect(row(run.page, 'a')).toHaveAttribute('aria-expanded', 'true')
    expect(await run.page.evaluate(() => window.api.app.getSettings().then((s) => s.ui.splitRatio))).toBe(
      originalRatio
    )
    await row(run.page, 'top.mmd').click()
    await expect(expand).toBeDisabled()
    await expect(collapse).toBeDisabled()
  } finally {
    await run.close()
  }
})

test('watchers create/rename/unlink, selected removal, missing document и Save As', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    await choose(run, root)
    const added = path.join(root, 'added.mmd')
    await fs.writeFile(added, 'flowchart TD\n New-->File')
    await expect(row(run.page, 'added.mmd')).toBeVisible()
    await row(run.page, 'added.mmd').dblclick()
    await expect.poll(async () => (await activeTab(run.page)).path).toBe(added)
    await fs.rename(added, path.join(root, 'renamed.mermaid'))
    await expect(row(run.page, 'renamed.mermaid')).toBeVisible()
    await expect(row(run.page, 'added.mmd')).toHaveCount(0)
    await expect(row(run.page, '')).toHaveAttribute('aria-selected', 'true')
    await row(run.page, 'top.mmd').dblclick()
    await expect.poll(async () => (await activeTab(run.page)).path).toBe(path.join(root, 'top.mmd'))
    await fs.unlink(path.join(root, 'top.mmd'))
    await expect(row(run.page, 'top.mmd')).toHaveCount(0)
    await expect.poll(async () => (await activeTab(run.page)).diskState).toBe('deleted')
    await run.app.evaluate(
      (_, target) => {
        process.env['MDE_E2E_SAVE_PATH'] = target
      },
      path.join(root, 'saved.mmd')
    )
    expect(
      await run.page.evaluate(() =>
        (window as unknown as { __MDE_TEST__: { saveAs: () => Promise<boolean> } }).__MDE_TEST__.saveAs()
      )
    ).toBe(true)
    await expect(row(run.page, 'saved.mmd')).toBeVisible()
  } finally {
    await run.close()
  }
})

test('keyboard, full path, большой каталог, минимальное окно zoom 1.5, темы и ru/en', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    const long = `${'long-'.repeat(35)}.mmd`
    await fs.writeFile(path.join(root, long), '')
    for (let index = 0; index < 1000; index++) await fs.writeFile(path.join(root, `${index}.mmd`), '')
    const start = Date.now()
    await choose(run, root)
    await expect(run.page.getByRole('treeitem')).toHaveCount(1007)
    console.info(`Проводник E2E: 1000 файлов, ${Date.now() - start} мс`)
    await expect(row(run.page, long)).toHaveAttribute('title', path.join(root, long))
    const tree = run.page.getByRole('tree')
    await tree.focus()
    await tree.press('Home')
    await tree.press('ArrowDown')
    await expect(row(run.page, '.hidden')).toHaveAttribute('aria-selected', 'true')
    await tree.press('ArrowRight')
    await expect(row(run.page, '.hidden')).toHaveAttribute('aria-expanded', 'true')
    await tree.press('ArrowLeft')
    await expect(row(run.page, '.hidden')).toHaveAttribute('aria-expanded', 'false')
    await tree.press('ArrowLeft')
    await expect(row(run.page, '')).toHaveAttribute('aria-selected', 'true')
    await run.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/index.html')
      )!
      win.setSize(720, 480)
      win.webContents.setZoomFactor(1.5)
    })
    for (const language of ['en', 'ru'] as const) {
      await run.app.evaluate(({ BrowserWindow }, language) => {
        const contents = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )!.webContents
        contents.send('menu:command', { command: 'view.language', payload: language })
        contents.send('menu:command', { command: 'view.toggleTheme' })
      }, language)
      await expect(run.page.locator('html')).toHaveAttribute('lang', language)
      const layout = await run.page.evaluate(() => ({
        scrollWidth: document.documentElement.scrollWidth,
        innerWidth: window.innerWidth,
        workspaceRight: document.querySelector('.explorer-workspace')!.getBoundingClientRect().right
      }))
      expect(layout.scrollWidth).toBeLessThanOrEqual(layout.innerWidth)
      // Рамка окна и zoom 1.5 дают дробную CSS-ширину viewport; допускаем субпиксельную границу.
      expect(layout.workspaceRight).toBeLessThanOrEqual(layout.innerWidth + 1)
    }
  } finally {
    await run.close()
  }
})

test('root/width/visibility и document session переживают restart; cancel/invalid candidate не меняют root', async () => {
  let run = await launchApp()
  let root = ''
  const workDirs = [run.workDir]
  try {
    root = await fixture(run)
    await choose(run, root)
    await row(run.page, 'top.mmd').dblclick()
    const separator = run.page.getByRole('separator', { name: 'Ширина проводника' })
    await separator.focus()
    await separator.press('Home')
    await separator.press('ArrowRight')
    for (const candidate of ['', path.join(root, 'absent')]) {
      await run.app.evaluate(({ BrowserWindow }, candidate) => {
        process.env['MDE_E2E_OPEN_FOLDER'] = candidate
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().endsWith('/index.html'))!
          .webContents.send('menu:command', { command: 'file.openFolder' })
      }, candidate)
      await expect(
        run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
      ).toBeVisible()
    }
    const userData = run.userData
    await quitApp(run)
    const saved = JSON.parse(await fs.readFile(path.join(userData, 'settings.json'), 'utf8'))
    expect(saved.explorer).toEqual({ rootPaths: [root], width: 150, visible: true })
    expect(saved.session.openPaths).toContain(path.join(root, 'top.mmd'))
    run = await launchApp({ userData })
    workDirs.push(run.workDir)
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
    ).toBeVisible()
    await expect(run.page.getByRole('separator', { name: 'Ширина проводника' })).toHaveAttribute(
      'aria-valuenow',
      '150'
    )
    expect((await state(run.page)).tabs.some((tab) => tab.path === path.join(root, 'top.mmd'))).toBe(true)
    await expect(row(run.page, 'a')).toHaveAttribute('aria-expanded', 'false')
    await run.page.getByRole('button', { name: 'Проводник', exact: true }).click()
    await quitApp(run)
    run = await launchApp({ userData })
    workDirs.push(run.workDir)
    await expect(run.page.getByRole('button', { name: 'Проводник', exact: true })).toHaveAttribute(
      'aria-pressed',
      'false'
    )
    await expect(run.page.locator('.explorer')).toHaveCount(0)
    expect(await run.page.evaluate(() => window.api.explorer.state())).toMatchObject({
      roots: [expect.objectContaining({ path: root })],
      visible: false,
      width: 150
    })
    await run.page.getByRole('button', { name: 'Проводник', exact: true }).click()
    await expect(row(run.page, 'top.mmd')).toBeVisible()
  } finally {
    await run.close()
    for (const dir of workDirs) await fs.rm(dir, { recursive: true, force: true })
  }
})

test('argv mixed batch открывает обе папки и файлы', async () => {
  const seed = await launchApp()
  const root = await fixture(seed)
  const outside = path.join(seed.workDir, 'outside.mermaid')
  await fs.writeFile(outside, 'flowchart LR')
  await seed.close({ keepFiles: true })
  const run = await launchApp({ args: [root, outside, path.join(root, 'a')] })
  try {
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
    ).toBeVisible()
    await expect.poll(async () => (await state(run.page)).tabs.some((tab) => tab.path === outside)).toBe(true)
    await expect
      .poll(() =>
        run.page.evaluate(() => window.api.explorer.state().then((s) => s.roots.map((root) => root.path)))
      )
      .toEqual([root, path.join(root, 'a')])
  } finally {
    await run.close()
    await fs.rm(seed.workDir, { recursive: true, force: true })
  }
})

test('collapse во время реального lazy обхода не раскрывается поздними ответами', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    for (let index = 0; index < 150; index++)
      await fs.mkdir(path.join(root, 'a', `folder-${index}`, 'deep'), { recursive: true })
    await choose(run, root)
    await row(run.page, 'a').click()
    await run.page.locator('.explorer__header').getByRole('button', { name: 'Развернуть ветку' }).click()
    await run.page.locator('.explorer__header').getByRole('button', { name: 'Свернуть ветку' }).click()
    await expect(row(run.page, 'a')).toHaveAttribute('aria-expanded', 'false')
    await expect(
      run.page.locator('.explorer__header').getByRole('button', { name: 'Развернуть ветку' })
    ).toBeEnabled()
    // IPC round-trip после cancel; затем раскрываем только первый уровень.
    await run.page.evaluate(() => window.api.explorer.state())
    await row(run.page, 'a').getByRole('button', { name: 'Развернуть папку', exact: true }).click()
    await expect(row(run.page, 'a/folder-0')).toHaveAttribute('aria-expanded', 'false')
    await expect(row(run.page, 'a/folder-0/deep')).toHaveCount(0)
  } finally {
    await run.close()
  }
})

test('ожидающий classification batch не перехватывает поздний ручной выбор', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    const candidates = ['queued-one', 'queued-two', 'after-choice'].map((name) =>
      path.join(run.workDir, name)
    )
    await Promise.all(candidates.map((folder) => fs.mkdir(folder)))
    const folders = await Promise.all(candidates.map((folder) => fs.realpath(folder)))
    await choose(run, root)
    await run.app.evaluate((_, first) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const original = fs.promises.stat
      let release!: () => void
      const gate = new Promise<void>((resolve) => {
        release = resolve
      })
      const probe = {
        entered: false,
        release,
        restore: () => {
          fs.promises.stat = original
        }
      }
      ;(globalThis as unknown as { classificationProbe: typeof probe }).classificationProbe = probe
      fs.promises.stat = (async (...args: Parameters<typeof original>) => {
        if (String(args[0]) === first) {
          probe.entered = true
          await gate
        }
        return original(...args)
      }) as typeof original
    }, folders[0])
    await run.page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'queued-drop'
      document.body.append(input)
    })
    const cdp = await run.page.context().newCDPSession(run.page)
    const dom = await cdp.send('DOM.getDocument')
    const input = await cdp.send('DOM.querySelector', { nodeId: dom.root.nodeId, selector: '#queued-drop' })
    const drop = async (folder: string) => {
      await cdp.send('DOM.setFileInputFiles', { nodeId: input.nodeId, files: [folder] })
      await run.page.locator('#queued-drop').evaluate((element) => {
        const data = new DataTransfer()
        data.items.add((element as HTMLInputElement).files![0]!)
        document
          .querySelector('.app')!
          .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
      })
    }
    await drop(folders[0]!)
    await expect
      .poll(() =>
        run.app.evaluate(
          () =>
            (globalThis as unknown as { classificationProbe: { entered: boolean } }).classificationProbe
              .entered
        )
      )
      .toBe(true)
    await drop(folders[1]!)
    await row(run.page, 'a').click()
    await run.app.evaluate(() =>
      (
        globalThis as unknown as { classificationProbe: { release: () => void } }
      ).classificationProbe.release()
    )
    await expect
      .poll(() =>
        run.page.evaluate(() => window.api.explorer.state().then((s) => s.roots.map((r) => r.path)))
      )
      .toEqual([root, folders[0], folders[1]])
    await expect(row(run.page, 'a')).toHaveAttribute('aria-selected', 'true')
    await drop(folders[2]!)
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(folders[2])}]`)
    ).toHaveAttribute('aria-selected', 'true')
    await cdp.detach()
  } finally {
    await run.app.evaluate(() => {
      const probe = (
        globalThis as unknown as { classificationProbe?: { release: () => void; restore: () => void } }
      ).classificationProbe
      probe?.release()
      probe?.restore()
    })
    await run.close()
  }
})

test('файлы следующих batches открываются пока validation первого root ожидает', async () => {
  const run = await launchApp()
  try {
    const candidates = ['A', 'B', 'C'].map((name) => path.join(run.workDir, name))
    await Promise.all(candidates.map((folder) => fs.mkdir(folder)))
    const folders = await Promise.all(candidates.map((folder) => fs.realpath(folder)))
    const files = ['one.mmd', 'two.mmd'].map((name) => path.join(run.workDir, name))
    await Promise.all(files.map((file) => fs.writeFile(file, 'flowchart TD\n A-->B')))
    await run.app.evaluate(
      ({ BrowserWindow }, { folders, files }) => {
        const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
        const original = fs.promises.opendir
        let release!: () => void
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        const probe = {
          entered: false,
          release,
          restore: () => {
            fs.promises.opendir = original
          }
        }
        ;(globalThis as unknown as { batchProbe: typeof probe }).batchProbe = probe
        fs.promises.opendir = (async (...args: Parameters<typeof original>) => {
          if (String(args[0]) === folders[0]) {
            probe.entered = true
            await gate
          }
          return original(...args)
        }) as typeof original
        const contents = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )!.webContents
        contents.send('app:openPaths', [folders[0], files[0], folders[1]])
        contents.send('app:openPaths', [files[1], folders[2]])
      },
      { folders, files }
    )
    await expect
      .poll(() =>
        run.app.evaluate(
          () => (globalThis as unknown as { batchProbe: { entered: boolean } }).batchProbe.entered
        )
      )
      .toBe(true)
    await expect
      .poll(async () => (await state(run.page)).tabs.map((tab) => tab.path).filter(Boolean))
      .toEqual(files)
    expect(await run.page.evaluate(() => window.api.explorer.state().then((s) => s.roots))).toHaveLength(0)
    await run.app.evaluate(() =>
      (globalThis as unknown as { batchProbe: { release: () => void } }).batchProbe.release()
    )
    await expect
      .poll(() =>
        run.page.evaluate(() => window.api.explorer.state().then((s) => s.roots.map((root) => root.path)))
      )
      .toEqual(folders)
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(folders[2])}]`)
    ).toHaveAttribute('aria-selected', 'true')
  } finally {
    await run.app.evaluate(() => {
      const probe = (globalThis as unknown as { batchProbe?: { release: () => void; restore: () => void } })
        .batchProbe
      probe?.release()
      probe?.restore()
    })
    await run.close()
  }
})

test('ошибки двух root не блокируют файл, следующий root и последующий batch', async () => {
  const run = await launchApp()
  try {
    const folders = ['badA', 'badB', 'goodC'].map((name) => path.join(run.workDir, name))
    await Promise.all(folders.map((folder) => fs.mkdir(folder)))
    const canonical = await Promise.all(folders.map((folder) => fs.realpath(folder)))
    const files = ['one.mmd', 'two.mmd'].map((name) => path.join(run.workDir, name))
    await Promise.all(files.map((file) => fs.writeFile(file, 'flowchart TD\n A-->B')))
    await run.app.evaluate(
      ({ BrowserWindow }, { folders, canonical, files }) => {
        const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
        const original = fs.promises.opendir
        fs.promises.opendir = (async (...args: Parameters<typeof original>) => {
          if (canonical.slice(0, 2).includes(String(args[0]))) throw new Error('injected failure')
          return original(...args)
        }) as typeof original
        const contents = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )!.webContents
        contents.send('app:openPaths', [folders[0], files[0], folders[1], folders[2]])
        contents.send('app:openPaths', [files[1]])
      },
      { folders, canonical, files }
    )
    await expect(run.page.locator('.toast--error').filter({ hasText: folders[0] })).toBeVisible()
    await expect(run.page.locator('.toast--error').filter({ hasText: folders[1] })).toBeVisible()
    await expect
      .poll(async () => (await state(run.page)).tabs.map((tab) => tab.path).filter(Boolean))
      .toEqual(files)
    await expect
      .poll(() =>
        run.page.evaluate(() => window.api.explorer.state().then((s) => s.roots.map((r) => r.path)))
      )
      .toEqual([canonical[2]])
  } finally {
    await run.close()
  }
})

test('batch больше 1000 обрабатывается целиком и не блокирует следующий batch', async () => {
  test.setTimeout(90_000)
  const run = await launchApp()
  try {
    const folders = ['first', 'last'].map((name) => path.join(run.workDir, name))
    await Promise.all(folders.map((folder) => fs.mkdir(folder)))
    const canonical = await Promise.all(folders.map((folder) => fs.realpath(folder)))
    const files = ['repeated.mmd', 'next.mmd'].map((name) => path.join(run.workDir, name))
    await Promise.all(files.map((file) => fs.writeFile(file, 'flowchart TD\n A-->B')))
    const aliases = Array.from({ length: 997 }, (_, index) => path.join(run.workDir, `alias-${index}.mmd`))
    await Promise.all(aliases.map((alias) => fs.symlink(files[0]!, alias)))
    const bad = `${run.workDir}/bad\0path`
    await run.app.evaluate(
      ({ BrowserWindow }, { folders, files, aliases, bad }) => {
        const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
        const stat = fs.promises.stat
        const realpath = fs.promises.realpath
        const targets = new Set(aliases)
        const probe = { classified: [] as string[], opened: [] as string[] }
        ;(globalThis as unknown as { largeBatchProbe: typeof probe }).largeBatchProbe = probe
        fs.promises.stat = (async (...args: Parameters<typeof stat>) => {
          if (targets.has(String(args[0]))) probe.classified.push(String(args[0]))
          return stat(...args)
        }) as typeof stat
        fs.promises.realpath = (async (...args: Parameters<typeof realpath>) => {
          if (targets.has(String(args[0]))) probe.opened.push(String(args[0]))
          return realpath(...args)
        }) as typeof realpath
        const contents = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )!.webContents
        const batch = [folders[0]!, files[0]!, ...aliases, bad, folders[1]!]
        contents.send('app:openPaths', batch)
        contents.send('app:openPaths', [files[1]])
      },
      { folders, files, aliases, bad }
    )
    await expect
      .poll(
        () => run.page.evaluate(() => window.api.explorer.state().then((s) => s.roots.map((r) => r.path))),
        { timeout: 60_000 }
      )
      .toEqual(canonical)
    await expect
      .poll(async () => (await state(run.page)).tabs.map((tab) => tab.path).filter(Boolean))
      .toEqual(files)
    await expect(run.page.locator('.toast--error').filter({ hasText: 'bad' })).toBeVisible()
    const probe = await run.app.evaluate(
      () =>
        (globalThis as unknown as { largeBatchProbe: { classified: string[]; opened: string[] } })
          .largeBatchProbe
    )
    // Порядок обхода зависит от ФС (readdir на ext4 не сохраняет порядок создания),
    // поэтому проверяем полноту набора, а не последовательность.
    const distinct = (items: string[]) => [...new Set(items)].sort()
    expect(distinct(probe.classified)).toEqual(distinct(aliases))
    expect(distinct(probe.opened)).toEqual(distinct(aliases))
  } finally {
    await run.close()
  }
})

test('настоящий second-instance с папками и ordered batches, затем native file drop сохраняет root', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    const other = path.join(root, 'a')
    const executable = await run.app.evaluate(() => process.execPath)
    const child = spawn(
      executable,
      [
        ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
        path.resolve('out/main/index.js'),
        root,
        other,
        path.join(root, 'top.mmd')
      ],
      { env: launchEnvironment(run.userData, run.workDir), stdio: 'ignore' }
    )
    let exited: { code: number | null; signal: string | null } | undefined
    child.once('exit', (code, signal) => {
      exited = { code, signal }
    })
    try {
      await expect.poll(() => exited).toEqual({ code: 0, signal: null })
      await expect(
        run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
      ).toBeVisible()
      await expect.poll(async () => (await activeTab(run.page)).path).toBe(path.join(root, 'top.mmd'))
    } finally {
      if (!exited) child.kill()
    }
    await run.app.evaluate(
      ({ BrowserWindow }, paths) => {
        const contents = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )!.webContents
        contents.send('app:openPaths', [paths[0]])
        contents.send('app:openPaths', [paths[1]])
      },
      [other, root]
    )
    await expect
      .poll(() =>
        run.page.evaluate(() => window.api.explorer.state().then((s) => s.roots.map((root) => root.path)))
      )
      .toEqual([root, other])
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
    ).toBeVisible()
    const outside = path.join(run.workDir, 'drop.mermaid')
    await fs.writeFile(outside, 'flowchart LR')
    await run.page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'explorer-drop'
      input.hidden = true
      document.body.append(input)
    })
    await run.page.locator('#explorer-drop').setInputFiles(outside)
    await run.page.locator('#explorer-drop').evaluate((input) => {
      const data = new DataTransfer()
      data.items.add((input as HTMLInputElement).files![0]!)
      document
        .querySelector('.app')!
        .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    })
    await expect.poll(async () => (await activeTab(run.page)).path).toBe(outside)
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
    ).toBeVisible()
  } finally {
    await run.close()
  }
})

test('исчезнувший root показывает retry; восстановление сохраняет focus дерева', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    await run.app.evaluate((_, root) => {
      process.env['MDE_E2E_OPEN_FOLDER'] = root
    }, root)
    await run.page.getByRole('button', { name: 'Проводник', exact: true }).click()
    await run.page.locator('.explorer__choose').click()
    await expect(row(run.page, 'top.mmd')).toBeVisible()
    await fs.rm(root, { recursive: true })
    const retry = run.page.getByRole('button', { name: 'Повторить загрузку', exact: true })
    await expect(retry).toBeVisible()
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(root)}]`)
    ).toBeVisible()
    await fs.mkdir(root)
    await fs.writeFile(path.join(root, 'restored.mmd'), '')
    await retry.click()
    await expect(row(run.page, 'restored.mmd')).toBeVisible()
    await expect(run.page.getByRole('tree')).toBeFocused()
    await expect(retry).toHaveCount(0)
    await fs.writeFile(path.join(root, 'after-retry.mmd'), '')
    await expect(row(run.page, 'after-retry.mmd')).toBeVisible()
  } finally {
    await run.close()
  }
})

test('repair1: collapse/re-expand до завершения Main read восстанавливает детей и watcher', async () => {
  const run = await launchApp()
  try {
    const root = await fixture(run)
    await choose(run, root)
    await run.app.evaluate(
      (_, target) => {
        const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
        const original = fs.promises.readdir
        let release!: () => void
        const gate = new Promise<void>((resolve) => {
          release = resolve
        })
        const probe: ExplorerReadProbe = {
          entered: false,
          finished: false,
          release,
          restore: () => {
            fs.promises.readdir = original
          }
        }
        ;(globalThis as unknown as { explorerReadProbe: ExplorerReadProbe }).explorerReadProbe = probe
        fs.promises.readdir = (async (...args: Parameters<typeof original>) => {
          const result = await original(...args)
          if (String(args[0]) === target && !probe.entered) {
            probe.entered = true
            await gate
            probe.finished = true
          }
          return result
        }) as typeof original
      },
      path.join(root, 'a')
    )
    const toggle = row(run.page, 'a').getByRole('button', { name: /^(Развернуть|Свернуть) папку$/ })
    await toggle.click()
    await expect
      .poll(() =>
        run.app.evaluate(
          () => (globalThis as unknown as { explorerReadProbe: ExplorerReadProbe }).explorerReadProbe.entered
        )
      )
      .toBe(true)
    await toggle.click()
    await expect(row(run.page, 'a')).toHaveAttribute('aria-expanded', 'false')
    await toggle.click()
    await expect(row(run.page, 'a/inside.MMD')).toBeVisible()
    await run.app.evaluate(() =>
      (globalThis as unknown as { explorerReadProbe: ExplorerReadProbe }).explorerReadProbe.release()
    )
    await expect
      .poll(() =>
        run.app.evaluate(
          () => (globalThis as unknown as { explorerReadProbe: ExplorerReadProbe }).explorerReadProbe.finished
        )
      )
      .toBe(true)
    await expect(row(run.page, 'a')).toHaveAttribute('aria-busy', 'false')
    await expect(row(run.page, 'a/inside.MMD')).toBeVisible()
    await fs.writeFile(path.join(root, 'a', 'after-reopen.mmd'), '')
    await expect(row(run.page, 'a/after-reopen.mmd')).toBeVisible()
    await expect(run.page.locator('.explorer [role="alert"]')).toHaveCount(0)
  } finally {
    await run.app.evaluate(() => {
      const probe = (globalThis as unknown as { explorerReadProbe?: ExplorerReadProbe }).explorerReadProbe
      probe?.release()
      probe?.restore()
    })
    await run.close()
  }
})

test('несколько корней сохраняются независимо от открытых документов', async () => {
  let run = await launchApp()
  const workDirs = [run.workDir]
  try {
    const first = await fixture(run)
    const secondDir = path.join(run.workDir, 'second')
    await fs.mkdir(secondDir)
    const second = await fs.realpath(secondDir)
    await fs.writeFile(path.join(second, 'top.mmd'), 'flowchart LR\nC-->D')
    await choose(run, first)
    await row(run.page, 'top.mmd').dblclick()
    await choose(run, second)
    await expect(run.page.locator('[role=treeitem][data-path=""]')).toHaveCount(2)
    await run.page
      .locator(`[role=treeitem][title=${JSON.stringify(path.join(second, 'top.mmd'))}]`)
      .dblclick()
    await expect.poll(async () => (await activeTab(run.page)).path).toBe(path.join(second, 'top.mmd'))
    expect((await state(run.page)).tabs.some((tab) => tab.path === path.join(first, 'top.mmd'))).toBe(true)
    const userData = run.userData
    await quitApp(run)
    run = await launchApp({ userData })
    workDirs.push(run.workDir)
    await expect
      .poll(() =>
        run.page
          .locator('[role=treeitem][data-path=""]')
          .evaluateAll((nodes) => nodes.map((n) => n.getAttribute('title')))
      )
      .toEqual([first, second])
    expect((await state(run.page)).tabs.some((tab) => tab.path === path.join(first, 'top.mmd'))).toBe(true)
    expect((await state(run.page)).tabs.some((tab) => tab.path === path.join(second, 'top.mmd'))).toBe(true)
    const firstRoot = run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(first)}]`)
    await firstRoot.getByRole('button', { name: `Убрать папку из проводника ${first}` }).click()
    await expect(run.page.locator('[role=treeitem][data-path=""]')).toHaveCount(1)
    expect((await state(run.page)).tabs.some((tab) => tab.path === path.join(first, 'top.mmd'))).toBe(true)
    expect((await state(run.page)).tabs.some((tab) => tab.path === path.join(second, 'top.mmd'))).toBe(true)
    await quitApp(run)
    run = await launchApp({ userData })
    workDirs.push(run.workDir)
    await expect(
      run.page.locator(`[role=treeitem][data-path=""][title=${JSON.stringify(second)}]`)
    ).toBeVisible()
    expect((await state(run.page)).tabs.some((tab) => tab.path === path.join(first, 'top.mmd'))).toBe(true)
    expect((await state(run.page)).tabs.some((tab) => tab.path === path.join(second, 'top.mmd'))).toBe(true)
  } finally {
    await run.close()
    for (const dir of workDirs) await fs.rm(dir, { recursive: true, force: true })
  }
})
