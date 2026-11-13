import { expect, test, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { launchApp, launchEnvironment, activeTab, setContent, state, quitApp } from './helpers'

type Run = Awaited<ReturnType<typeof launchApp>>
type ExplorerReadProbe = { entered: boolean; finished: boolean; release: () => void; restore: () => void }
const row = (page: Page, key: string) => page.locator(`[role="treeitem"][data-path=${JSON.stringify(key)}]`)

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
  await expect(run.page.getByRole('tree')).toHaveAttribute('aria-label', await fs.realpath(folder))
  await expect(row(run.page, 'top.mmd')).toBeVisible()
}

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
    await row(run.page, 'top.mmd').click()
    const opened = (await state(run.page)).tabs.length
    await row(run.page, 'alias.mmd').click()
    expect((await state(run.page)).tabs.length).toBe(opened)
    await expect(row(run.page, 'top.mmd')).toHaveAttribute('data-active', 'true')
    await expect(row(run.page, 'alias.mmd')).toHaveAttribute('data-active', 'true')
    await setContent(run.page, 'flowchart TD\n Dirty-->Preserved')
    const dirty = await activeTab(run.page)
    await row(run.page, 'a').click()
    await expect(
      run.page.getByRole('button', { name: 'Развернуть ветку', exact: true }).first()
    ).toBeEnabled()
    const outside = path.join(run.workDir, 'outside.md')
    await fs.writeFile(outside, '# Markdown\n```mermaid\nflowchart LR\nX-->Y\n```')
    await run.page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (file: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      outside
    )
    await expect(run.page.getByRole('tree')).toHaveAttribute('aria-label', root)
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
    await row(run.page, 'a').getByRole('button').click()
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
    await row(run.page, 'added.mmd').click()
    await fs.rename(added, path.join(root, 'renamed.mermaid'))
    await expect(row(run.page, 'renamed.mermaid')).toBeVisible()
    await expect(row(run.page, 'added.mmd')).toHaveCount(0)
    await expect(row(run.page, '')).toHaveAttribute('aria-selected', 'true')
    await row(run.page, 'top.mmd').click()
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
      expect(
        await run.page.evaluate(
          () =>
            document.documentElement.scrollWidth <= window.innerWidth &&
            document.querySelector('.explorer-workspace')!.getBoundingClientRect().right <= window.innerWidth
        )
      ).toBe(true)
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
    await row(run.page, 'top.mmd').click()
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
      await expect(run.page.getByRole('tree')).toHaveAttribute('aria-label', root)
    }
    const userData = run.userData
    await quitApp(run)
    const saved = JSON.parse(await fs.readFile(path.join(userData, 'settings.json'), 'utf8'))
    expect(saved.explorer).toEqual({ rootPath: root, width: 150, visible: true })
    expect(saved.session.openPaths).toContain(path.join(root, 'top.mmd'))
    run = await launchApp({ userData })
    workDirs.push(run.workDir)
    await expect(run.page.getByRole('tree')).toHaveAttribute('aria-label', root)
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
      rootPath: root,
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

test('argv mixed batch выбирает первую папку; файлы продолжают открываться', async () => {
  const seed = await launchApp()
  const root = await fixture(seed)
  const outside = path.join(seed.workDir, 'outside.md')
  await fs.writeFile(outside, '# document')
  await seed.close({ keepFiles: true })
  const run = await launchApp({ args: [root, outside, path.join(root, 'a')] })
  try {
    await expect(run.page.getByRole('tree')).toHaveAttribute('aria-label', root)
    await expect.poll(async () => (await state(run.page)).tabs.some((tab) => tab.path === outside)).toBe(true)
    await expect(run.page.locator('.toast')).toContainText('одну корневую папку')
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
    await row(run.page, 'a').getByRole('button').click()
    await expect(row(run.page, 'a/folder-0')).toHaveAttribute('aria-expanded', 'false')
    await expect(row(run.page, 'a/folder-0/deep')).toHaveCount(0)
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
      await expect(run.page.getByRole('tree')).toHaveAttribute('aria-label', root)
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
      .poll(() => run.page.evaluate(() => window.api.explorer.state().then((s) => s.generation)))
      .toBe(3)
    await expect(run.page.getByRole('tree')).toHaveAttribute('aria-label', root)
    const outside = path.join(run.workDir, 'drop.md')
    await fs.writeFile(outside, '# Markdown')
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
    await expect(run.page.getByRole('tree')).toHaveAttribute('aria-label', root)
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
    await expect(run.page.getByRole('tree')).toHaveAttribute('aria-label', root)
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
    const toggle = row(run.page, 'a').getByRole('button')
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
