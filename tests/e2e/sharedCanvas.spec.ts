import { expect, test, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { activeTab, launchApp, quitApp, setContent, state, type LaunchedApp } from './helpers'
import { preserveClipboard, readNativeSvg, restoreClipboard } from './nativeClipboard'

const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true })
const toggle = (page: Page) => button(page, 'Общий холст').click()
const cards = (page: Page) => page.locator('.canvas-diagram')
const source = (name: string) => `flowchart TD\n A[${name}]-->B[Done]`

async function open(page: Page, file: string): Promise<void> {
  await page.evaluate(async (name) => {
    const api = (window as unknown as { __MDE_TEST__: { openPath: (file: string) => Promise<unknown> } })
      .__MDE_TEST__
    await api.openPath(name)
  }, file)
}

async function load(run: LaunchedApp, names: string[]): Promise<void> {
  await run.page.getByRole('tab').first().press('Delete')
  await expect(run.page.getByRole('tab')).toHaveCount(0)
  for (const name of names) {
    const file = path.join(run.workDir, `${name}.mmd`)
    await fs.writeFile(file, source(name))
    await open(run.page, file)
  }
}

async function order(page: Page, names: string[]): Promise<void> {
  const expected = names.map((name) => `${name}.mmd`)
  await expect(page.locator('.tab__title')).toHaveText(expected)
  await expect(page.locator('.canvas-diagram__header span:last-child')).toHaveText(expected)
  const ids = (await state(page)).tabs.map((tab) => tab.docId)
  expect(
    await cards(page).evaluateAll((nodes) => nodes.map((node) => node.getAttribute('data-doc-id')))
  ).toEqual(ids)
}

async function command(run: LaunchedApp, name: string, payload?: string): Promise<void> {
  await run.app.evaluate(
    ({ BrowserWindow }, message) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))
        ?.webContents.send('menu:command', message)
    },
    { command: name, payload }
  )
}

// Задерживаем одну реальную задачу после debounce, чтобы проверка не зависела от скорости CI.
async function holdNextRender(run: LaunchedApp): Promise<() => Promise<void>> {
  await run.app.evaluate(({ BrowserWindow }) => {
    const host = BrowserWindow.getAllWindows().find((win) =>
      win.webContents.getURL().endsWith('/render.html')
    )!
    const contents = host.webContents
    const send = contents.send.bind(contents)
    contents.send = (channel, ...args) => {
      if (channel !== 'render:work') return send(channel, ...args)
      contents.send = send
      Object.assign(globalThis, { resumePreview: () => send(channel, ...args) })
    }
  })
  return async () => {
    await run.app.evaluate(() => (globalThis as unknown as { resumePreview: () => void }).resumePreview())
  }
}

async function waitForHeldRender(run: LaunchedApp): Promise<void> {
  await expect.poll(() => run.app.evaluate(() => 'resumePreview' in globalThis)).toBe(true)
}

test('общий холст: перестановка, выбор по схеме, правка и экспорт только выбранного файла', async () => {
  const run = await launchApp()
  const { page, workDir } = run
  const tabs = page.getByRole('tab')
  const headers = page.locator('.canvas-diagram__header')
  try {
    await button(page, 'Диаграмма').click()
    await toggle(page)
    await expect(cards(page).first()).toContainText('Пустая диаграмма')
    await load(run, ['Gateway', 'Orders', 'Auth'])
    await expect(cards(page).locator('svg')).toHaveCount(3)
    await tabs.first().click()
    await headers.last().dragTo(headers.nth(1))
    await order(page, ['Gateway', 'Auth', 'Orders'])
    await expect(page.locator('.canvas-diagram.is-active')).toContainText('Gateway.mmd')
    await button(page, 'Код').click()
    await cards(page).nth(1).click()
    await expect(page.getByRole('tab', { selected: true })).toContainText('Auth.mmd')
    await expect(page.locator('.canvas-diagram.is-active')).toContainText('Auth.mmd')
    await button(page, 'Код').click()
    const editor = page.locator('.cm-content')
    await expect(editor).toHaveCount(1)
    await expect(editor).toContainText('Auth')
    const resume = await holdNextRender(run)
    await editor.click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
    await page.keyboard.insertText(source('Changed'))
    await waitForHeldRender(run)
    await expect(button(page, 'Копировать SVG')).toBeDisabled()
    await expect(button(page, 'Экспорт…')).toBeDisabled()
    await expect(cards(page).nth(1)).toContainText('Предпросмотр устарел')
    await resume()
    await expect(cards(page).nth(1).locator('svg')).toContainText('Changed')
    await expect(cards(page).first().locator('svg')).toContainText('Gateway')
    await expect(cards(page).last().locator('svg')).toContainText('Orders')
    await preserveClipboard(run.app)
    try {
      await button(page, 'Копировать SVG').click()
      await expect(page.getByText('Диаграмма скопирована', { exact: true })).toBeVisible()
      const copied = await readNativeSvg(run.app)
      expect(copied).toContain('Changed')
      expect(copied).not.toMatch(/Gateway|Orders/)
    } finally {
      await restoreClipboard(run.app)
    }
    await command(run, 'file.save')
    await expect.poll(() => fs.readFile(path.join(workDir, 'Auth.mmd'), 'utf8')).toBe(source('Changed'))
    expect(await fs.readFile(path.join(workDir, 'Orders.mmd'), 'utf8')).toBe(source('Orders'))
    await button(page, 'Экспорт…').click()
    await button(page, 'Экспортировать').click()
    await expect.poll(() => fs.readdir(workDir)).toContain('Auth.svg')
    const svg = await fs.readFile(path.join(workDir, 'Auth.svg'), 'utf8')
    expect(svg).toContain('Changed')
    expect(svg).not.toMatch(/Gateway|Orders/)
    await tabs.last().press('Shift+Home')
    await order(page, ['Orders', 'Gateway', 'Auth'])
    await tabs.first().dragTo(tabs.nth(1))
    await order(page, ['Gateway', 'Orders', 'Auth'])
    await tabs.first().click()
    await button(page, 'Экспорт…').click()
    await expect(page.locator('.dialog')).toBeVisible()
    await open(page, path.join(workDir, 'Auth.mmd'))
    await expect(page.locator('.dialog')).toHaveCount(0)
    await expect(tabs.last()).toHaveAttribute('aria-selected', 'true')
    await order(page, ['Gateway', 'Orders', 'Auth'])
    await toggle(page)
    await expect(page.locator('.preview__canvas svg')).toHaveCount(1)
    await expect(page.locator('.preview__canvas svg')).toContainText('Changed')
  } finally {
    await run.close()
  }
})

test('общий холст: внешняя правка, переименование, локальная ошибка и конфликт фоновой вкладки', async () => {
  const run = await launchApp()
  const { page, workDir } = run
  try {
    await load(run, ['Gateway', 'Auth', 'Orders'])
    await toggle(page)
    const tabs = page.getByRole('tab')
    const middle = cards(page).nth(1)
    await expect(middle.locator('svg')).toContainText('Auth')
    await tabs.first().click()
    const file = path.join(workDir, 'Auth.mmd')
    const renamed = path.join(workDir, 'Login.mmd')
    await fs.writeFile(file, source('External'))
    await expect(middle.locator('svg')).toContainText('External')
    await fs.rename(file, renamed)
    await order(page, ['Gateway', 'Login', 'Orders'])
    expect((await activeTab(page)).displayName).toBe('Gateway.mmd')
    await fs.writeFile(renamed, 'broken source')
    await expect(middle).toContainText('Ошибка в диаграмме')
    await expect(cards(page).last().locator('svg')).toContainText('Orders')
    await fs.writeFile(renamed, source('Fixed'))
    await expect(middle.locator('svg')).toContainText('Fixed')
    await tabs.nth(1).click()
    await setContent(page, source('Local'))
    await tabs.first().click()
    await expect(middle.locator('svg')).toContainText('Local')
    await fs.writeFile(renamed, source('Conflict'))
    await expect(page.locator('.dialog')).toContainText('Файл изменён на диске')
    expect((await state(page)).tabs[1]).toMatchObject({
      content: source('Local'),
      diskState: 'external-change'
    })
    await page.getByRole('button', { name: /Перезагрузить/ }).click()
    await expect(middle.locator('svg')).toContainText('Conflict')
    expect((await activeTab(page)).displayName).toBe('Gateway.mmd')
  } finally {
    await run.close()
  }
})

test('общий холст: 50 файлов, Fit ниже 10%, панорамирование, переход к краю и очистка', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    await load(
      run,
      Array.from({ length: 50 }, (_, i) => `Service${i}`)
    )
    await toggle(page)
    await expect(cards(page).locator('svg')).toHaveCount(50, { timeout: 45000 })
    const row = page.locator('.canvas-row')
    const viewport = page.locator('.preview__viewport')
    await button(page, '100%').click()
    await page.getByRole('tab').first().click()
    await expect(cards(page).first()).toBeInViewport()
    await button(page, 'Диаграмма').click()
    await expect(viewport).toBeHidden()
    await page.getByRole('tab').last().click()
    await button(page, 'Диаграмма').click()
    await expect(cards(page).last()).toBeInViewport()
    await page.getByRole('tab').last().press('Shift+Home')
    await expect(cards(page).first()).toBeInViewport()
    await page.getByRole('tab').first().press('Shift+End')
    await expect(cards(page).last()).toBeInViewport()
    await expect(page.locator('.zoom-label').first()).toHaveText('100%')
    const before = await row.boundingBox()
    const box = (await viewport.boundingBox())!
    await page.mouse.move(box.x + 30, box.y + 30)
    await page.mouse.down()
    await page.mouse.move(box.x + 110, box.y + 30)
    await page.mouse.up()
    await expect.poll(async () => (await row.boundingBox())!.x).toBeCloseTo(before!.x + 80, 0)
    expect((await activeTab(page)).displayName).toBe('Service49.mmd')
    await command(run, 'view.fit')
    await expect
      .poll(() =>
        row.evaluate((el) => {
          const bounds = el.getBoundingClientRect()
          const view = el.parentElement!.getBoundingClientRect()
          return (
            bounds.width / (el as HTMLElement).offsetWidth < 0.1 &&
            bounds.left >= view.left &&
            bounds.right <= view.right
          )
        })
      )
      .toBe(true)
    await button(page, '100%').click()
    await command(run, 'file.closeOthers')
    await expect(cards(page)).toHaveCount(1)
    await expect(page.locator('.dialog')).toContainText('49')
    await page.keyboard.press('Escape')
    await expect(cards(page).first()).toBeInViewport()
    await expect(cards(page).first()).toContainText('Service49.mmd')
    await page.getByRole('tab').press('Delete')
    await expect(cards(page)).toHaveCount(0)
    await button(page, 'Новый документ').click()
    await expect(cards(page)).toHaveCount(1)
  } finally {
    await run.close()
  }
})

test('общий холст: история редактора при скрытом коде, отмена закрытия и смена режима', async () => {
  const run = await launchApp({ env: { MDE_E2E_CONFIRM: 'cancel' } })
  const { page } = run
  try {
    await load(run, ['Gateway', 'Orders'])
    await toggle(page)
    await expect(cards(page).locator('svg')).toHaveCount(2)
    const edit = async (text: string) => {
      await page.locator('.cm-content').click()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
      await page.keyboard.insertText(text)
      await expect.poll(async () => (await activeTab(page)).content).toBe(text)
    }
    await cards(page).first().click()
    await edit(source('FirstEdit'))
    const cursor = (await activeTab(page)).cursor
    await cards(page).last().click()
    await edit(source('SecondEdit'))
    await button(page, 'Код').click()
    await cards(page).first().click()
    await command(run, 'edit.undo')
    await expect.poll(async () => (await activeTab(page)).content).toBe(source('Gateway'))
    await cards(page).last().click()
    expect((await activeTab(page)).content).toBe(source('SecondEdit'))
    await cards(page).first().click()
    await command(run, 'edit.redo')
    await expect.poll(async () => (await activeTab(page)).content).toBe(source('FirstEdit'))
    await button(page, 'Код').click()
    await expect(page.locator('.cm-content')).toContainText('FirstEdit')
    expect((await activeTab(page)).cursor).toEqual(cursor)
    await expect(cards(page).first().locator('svg')).toContainText('FirstEdit')
    await expect(cards(page).last().locator('svg')).toContainText('SecondEdit')
    await page.getByRole('tab', { selected: true }).press('Delete')
    expect(
      await page.evaluate(() =>
        (window as unknown as { __MDE_TEST__: { closeAll: () => Promise<boolean> } }).__MDE_TEST__.closeAll()
      )
    ).toBe(false)
    await expect(page.getByRole('tab').first()).toBeFocused()
    await order(page, ['Gateway', 'Orders'])
    await toggle(page)
    expect((await state(page)).tabs.map((tab) => tab.saveState)).toEqual(['dirty', 'dirty'])
    await expect(page.locator('.preview__canvas svg')).toContainText('FirstEdit')
  } finally {
    await run.close()
  }
})

test('общий холст: локальные маркеры и цвета после перестановки и смены темы', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    await load(run, ['One', 'Two'])
    const tabs = page.getByRole('tab')
    await setContent(page, `${source('Two')}\n style A fill:#00ff00`)
    await tabs.first().click()
    await setContent(page, `${source('One')}\n style A fill:#ff0000`)
    await toggle(page)
    const colors = () =>
      cards(page)
        .locator('.canvas-diagram__svg')
        .evaluateAll((elements) =>
          elements.map((element) => {
            const root = element.shadowRoot!
            const shape = root.querySelector('.node rect')
            const end = root.querySelector('[marker-end]')?.getAttribute('marker-end')
            const id = end?.match(/#([^)"']+)/)?.[1]
            if (!shape || !id || !root.getElementById(id)) return null
            return getComputedStyle(shape).fill
          })
        )
    await expect.poll(colors).toEqual(['rgb(255, 0, 0)', 'rgb(0, 255, 0)'])
    await tabs.first().press('Shift+End')
    const svgIds = () =>
      cards(page)
        .locator('svg')
        .evaluateAll((nodes) => nodes.map((node) => node.id))
    const before = await svgIds()
    const theme = await page.locator('html').getAttribute('data-theme')
    const resume = await holdNextRender(run)
    await command(run, 'view.toggleTheme')
    await waitForHeldRender(run)
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme === 'dark' ? 'light' : 'dark')
    await expect(button(page, 'Копировать SVG')).toBeDisabled()
    await expect(button(page, 'Экспорт…')).toBeDisabled()
    await resume()
    await expect
      .poll(async () => (await state(page)).tabs.map((tab) => tab.render.kind))
      .toEqual(['ok', 'ok'])
    await expect.poll(async () => (await svgIds()).filter((id) => !before.includes(id))).toHaveLength(2)
    await expect.poll(colors).toEqual(['rgb(0, 255, 0)', 'rgb(255, 0, 0)'])
    await command(run, 'view.language', 'en')
    await expect(button(page, 'Shared canvas')).toHaveAttribute('aria-pressed', 'true')
    await expect(button(page, 'Fit')).toBeVisible()
  } finally {
    await run.close()
  }
})

test('общий холст: две копии step в отдельных Shadow DOM после смены темы и вкладок', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    const code =
      '---\nconfig:\n  flowchart:\n    stepNumbers: true\n---\nflowchart LR\nA e1@--> B\ne1@{ step: 1 }'
    await setContent(page, code)
    await button(page, 'Новый документ').click()
    await expect(page.getByRole('tab')).toHaveCount(2)
    await setContent(page, code)
    await toggle(page)
    const diagrams = cards(page).locator('.canvas-diagram__svg')
    const checkSteps = async () => {
      await expect(diagrams.locator('.edge-step-badge[data-step="1"] text')).toHaveText(['1', '1'])
      const ids = await diagrams.evaluateAll((hosts) =>
        hosts.map((host) => {
          const root = host.shadowRoot!
          const svg = root.querySelector('svg')!
          const dot = svg.querySelector('.edge-step-dot[data-step="1"]')!
          const motion = dot.querySelector('animateMotion')!
          const highlight = svg.querySelector('.edge-step-highlight animateTransform')!
          if (
            !motion.getAttribute('path')?.trim() ||
            !motion.id ||
            root.querySelectorAll(`[id="${motion.id}"]`).length !== 1 ||
            !motion.getAttribute('begin')?.includes(`${motion.id}.end`) ||
            dot.querySelector('animateTransform')?.getAttribute('begin') !== `${motion.id}.begin` ||
            highlight.getAttribute('begin') !== `${motion.id}.begin`
          )
            throw new Error(`Нарушена связь анимации step в ${svg.id}`)
          return svg.id
        })
      )
      expect(new Set(ids).size).toBe(2)
      return ids
    }
    const before = await checkSteps()
    const theme = await page.locator('html').getAttribute('data-theme')
    await command(run, 'view.toggleTheme')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme === 'dark' ? 'light' : 'dark')
    await expect
      .poll(async () => (await state(page)).tabs.map((tab) => tab.render.kind))
      .toEqual(['ok', 'ok'])
    const after = await checkSteps()
    expect(after.filter((id) => before.includes(id))).toEqual([])
    await page.getByRole('tab').first().click()
    await expect(page.locator('.canvas-diagram.is-active svg')).toHaveAttribute('id', after[0]!)
    await toggle(page)
    await expect(page.locator('.preview__canvas svg')).toHaveAttribute('id', after[0]!)
    await page.getByRole('tab').last().click()
    await expect(page.locator('.preview__canvas svg')).toHaveAttribute('id', after[1]!)
  } finally {
    await run.close()
  }
})

test('выбор схемы переводит фокус для стрелок, Delete и закрытия через меню', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    await load(run, ['Gateway', 'Orders', 'Auth'])
    await toggle(page)
    await expect(cards(page).locator('svg')).toHaveCount(3)
    const tabs = page.getByRole('tab')
    await tabs.first().click()
    await tabs.first().focus()
    await cards(page).nth(1).click()
    await expect(tabs.nth(1)).toBeFocused()
    await page.keyboard.press('ArrowRight')
    await expect(tabs.last()).toBeFocused()
    await cards(page).nth(1).click()
    await page.keyboard.press('Delete')
    await order(page, ['Gateway', 'Auth'])
    await expect(page.getByRole('tab', { selected: true })).toBeFocused()
    await cards(page).first().click()
    await command(run, 'file.closeTab')
    await order(page, ['Auth'])
  } finally {
    await run.close()
  }
})

async function holdBackgroundRender(run: LaunchedApp): Promise<void> {
  const { page } = run
  await load(run, ['One', 'Two', 'Three'])
  await toggle(page)
  await expect(cards(page).locator('svg')).toHaveCount(3)
  // Смена темы гарантирует новую задачу для One независимо от прогрева кеша.
  await page.getByRole('tab').first().click()
  await holdNextRender(run)
  await command(run, 'view.toggleTheme')
  await waitForHeldRender(run)
  await page.getByRole('tab').last().click()
  await expect(cards(page).nth(1)).toContainText('Предпросмотр устарел')
}

test('общий холст: закрытие фонового документа во время рендера освобождает очередь', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    await holdBackgroundRender(run)
    await page.locator('.tab__close').first().click()
    await order(page, ['Two', 'Three'])
    await expect(page.locator('.canvas-diagram__status')).toHaveCount(0)
    await expect(cards(page).first().locator('svg')).toContainText('Two')
    await expect(cards(page).last().locator('svg')).toContainText('Three')
    expect((await activeTab(page)).displayName).toBe('Three.mmd')
  } finally {
    await run.close()
  }
})

test('общий холст: сбой процесса на фоновой схеме не блокирует следующие задачи', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    await holdBackgroundRender(run)
    await run.app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/render.html'))!
        .webContents.forcefullyCrashRenderer()
    })
    await expect(cards(page).first()).toContainText('Ошибка в диаграмме')
    await expect(page.locator('.canvas-diagram__status')).toHaveCount(1)
    await expect(cards(page).nth(1).locator('svg')).toContainText('Two')
    await expect(cards(page).last().locator('svg')).toContainText('Three')
    await cards(page).first().click()
    await expect(page.locator('.canvas-diagram__status')).toHaveCount(0)
    await expect(cards(page).first().locator('svg')).toContainText('One')
  } finally {
    await run.close()
  }
})

test('общий холст: 100 файлов, тяжёлые схемы, смена режима и освобождение документов', async () => {
  test.setTimeout(180000)
  const run = await launchApp()
  const { page, workDir } = run
  try {
    const session = await page.context().newCDPSession(page)
    const measure = async () => {
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())))
      )
      await session.send('HeapProfiler.collectGarbage')
      await session.send('HeapProfiler.collectGarbage')
      const { usedSize } = await session.send('Runtime.getHeapUsage')
      const { nodes } = await session.send('Memory.getDOMCounters')
      return { heapMiB: Math.round((usedSize / 1048576) * 10) / 10, nodes }
    }
    const before = await measure()
    await load(
      run,
      Array.from({ length: 100 }, (_, i) => `S${i}`)
    )
    await toggle(page)
    await expect(cards(page).locator('svg')).toHaveCount(100, { timeout: 60000 })
    const simple = await measure()
    const large = (i: number) =>
      'flowchart TD\n' +
      Array.from({ length: 400 }, (_, n) => ` S${i}_${n}-->S${i}_${(n + 1) % 400}`).join('\n')
    await Promise.all([0, 1, 2].map((i) => fs.writeFile(path.join(workDir, `S${i}.mmd`), large(i))))
    for (const i of [0, 1, 2]) {
      await expect(cards(page).nth(i).locator('svg')).toContainText(`S${i}_399`, { timeout: 60000 })
    }
    await button(page, '100%').click()
    await expect(cards(page).last()).toBeInViewport()
    const heavy = await measure()
    for (let i = 0; i < 5; i++) {
      await toggle(page)
      await expect(page.locator('.preview__canvas svg')).toHaveCount(1)
      await toggle(page)
      await expect(cards(page).locator('svg')).toHaveCount(100)
    }
    const repeated = await measure()
    await command(run, 'file.closeSaved')
    await expect(page.locator('.dialog')).toContainText('100')
    await page.keyboard.press('Escape')
    await expect(cards(page)).toHaveCount(0)
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            (
              window as unknown as { __MDE_TEST__: { getState: () => { cacheSizes: unknown } } }
            ).__MDE_TEST__.getState().cacheSizes
        )
      )
      .toEqual({ render: 0, editor: 0 })
    const after = await measure()
    const settled = await measure()
    console.log('CANVAS_MEMORY', JSON.stringify({ before, simple, heavy, repeated, after, settled }))
    // После закрытия должны освободиться как минимум узлы трёх крупных SVG.
    expect(settled.nodes).toBeLessThan(simple.nodes)
    await session.detach()
  } finally {
    await run.close()
  }
})

test('общий холст: порядок и индивидуальный масштаб сохраняются при перезапуске', async () => {
  const run = await launchApp()
  const { page } = run
  let second: LaunchedApp | undefined
  try {
    await load(run, ['Gateway', 'Orders', 'Auth'])
    await page.getByRole('tab').first().click()
    await expect(page.locator('.preview__canvas svg')).toContainText('Gateway')
    await button(page, '100%').click()
    await button(page, 'Увеличить').click()
    await toggle(page)
    await expect(cards(page).locator('svg')).toHaveCount(3)
    await page
      .locator('.canvas-diagram__header')
      .last()
      .dragTo(page.locator('.canvas-diagram__header').first())
    await order(page, ['Auth', 'Gateway', 'Orders'])
    await button(page, 'Показать целиком').click()
    await quitApp(run)
    second = await launchApp({ userData: run.userData })
    await expect(button(second.page, 'Общий холст')).toHaveAttribute('aria-pressed', 'false')
    await expect(second.page.locator('.zoom-label').first()).toHaveText('120%')
    expect((await activeTab(second.page)).displayName).toBe('Gateway.mmd')
    await toggle(second.page)
    await order(second.page, ['Auth', 'Gateway', 'Orders'])
  } finally {
    await second?.close()
    await run.close()
  }
})
