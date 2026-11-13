import { test, expect } from '@playwright/test'
import type { PreloadApi } from '../../src/preload/index'
declare global {
  interface Window {
    api: PreloadApi
  }
}
import { promises as fs } from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { spawn } from 'node:child_process'
import { launchApp, launchEnvironment, quitApp, activeTab, state, waitForRender } from './helpers'
import { preserveClipboard, readNativeSvg, restoreClipboard } from './nativeClipboard'

test('N05/N09: cold argv, настоящий second-instance, dedup и reorder после restart', async () => {
  const folder = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-open-'))
  const first = path.join(folder, 'first', 'same.mmd'),
    second = path.join(folder, 'second', 'same.mmd')
  await fs.mkdir(path.dirname(first))
  await fs.mkdir(path.dirname(second))
  await fs.writeFile(first, 'flowchart TD\n A-->B')
  await fs.writeFile(second, 'flowchart LR\n C-->D')
  const run = await launchApp({ args: [first] })
  let restarted: Awaited<ReturnType<typeof launchApp>> | undefined
  try {
    await expect.poll(async () => (await activeTab(run.page)).path).toBe(first)
    const executable = await run.app.evaluate(() => process.execPath)
    await run.app.evaluate(({ app }) => {
      const events: Array<{ argv: string[]; cwd: string }> = []
      Object.assign(globalThis, { __secondInstances: events })
      app.on('second-instance', (_event, argv, cwd) => events.push({ argv, cwd }))
    })
    const child = spawn(
      executable,
      [
        ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
        path.resolve('out/main/index.js'),
        second,
        first
      ],
      {
        env: launchEnvironment(run.userData, run.workDir),
        cwd: process.cwd(),
        stdio: ['ignore', 'ignore', 'pipe']
      }
    )
    let stderr = '',
      error: string | null = null
    let exit: { code: number | null; signal: string | null } | null = null
    child.stderr!.on('data', (chunk) => {
      stderr = (stderr + String(chunk)).slice(-8000)
    })
    child.once('error', (cause) => {
      error = cause.message
    })
    child.once('exit', (code, signal) => {
      exit = { code, signal }
    })
    try {
      await expect
        .poll(() => ({ exit, error }), { message: 'Второй процесс должен штатно завершиться' })
        .toEqual({ exit: { code: 0, signal: null }, error: null })
      await expect
        .poll(() =>
          run.app.evaluate(
            () => (globalThis as unknown as { __secondInstances: unknown[] }).__secondInstances.length
          )
        )
        .toBe(1)
      const events = await run.app.evaluate(
        () =>
          (globalThis as unknown as { __secondInstances: Array<{ argv: string[]; cwd: string }> })
            .__secondInstances
      )
      expect(events).toHaveLength(1)
      expect(events[0]!.argv.slice(-2)).toEqual([second, first])
      expect(events[0]!.cwd).toBe(process.cwd())
      await expect.poll(async () => (await state(run.page)).tabs.filter((tab) => tab.path).length).toBe(2)
      await expect.poll(async () => (await activeTab(run.page)).path).toBe(first)
    } catch (cause) {
      throw new Error(`second-instance: ${JSON.stringify({ exit, error, stderr })}`, { cause })
    } finally {
      if (!exit) child.kill()
    }
    await expect(run.page.locator('.tab__title').filter({ hasText: first })).toHaveCount(1)
    await expect(run.page.locator('.tab__title').filter({ hasText: second })).toHaveCount(1)
    // setInputFiles создаёт File с реальным native path, в отличие от new File().
    await run.page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.id = 'native-drop-fixture'
      input.hidden = true
      document.body.append(input)
    })
    await run.page.locator('#native-drop-fixture').setInputFiles(second)
    await run.page.locator('#native-drop-fixture').evaluate((input) => {
      const data = new DataTransfer()
      data.items.add((input as HTMLInputElement).files![0]!)
      document
        .querySelector('.cm-content')!
        .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    })
    await expect.poll(async () => (await activeTab(run.page)).path).toBe(second)
    expect((await state(run.page)).tabs.filter((tab) => tab.path).length).toBe(2)
    await run.page.getByRole('tab').filter({ hasText: first }).click()
    await run.page.getByRole('tab', { selected: true }).press('Shift+End')
    await quitApp(run)
    await run.close({ keepFiles: true, keepProfile: true })
    restarted = await launchApp({ userData: run.userData })
    expect((await state(restarted.page)).tabs.map((tab) => tab.path)).toEqual([second, first])
    expect((await activeTab(restarted.page)).path).toBe(first)
  } finally {
    if (restarted) await restarted.close()
    await run.close()
    await fs.rm(folder, { recursive: true, force: true })
  }
})

test('N06/N07: native bulk Save/Close и настройки после restart', async () => {
  const run = await launchApp()
  let restarted: Awaited<ReturnType<typeof launchApp>> | undefined
  const command = (accelerator: string) =>
    run.app.evaluate(({ Menu, BrowserWindow }, accelerator) => {
      const item = Menu.getApplicationMenu()!
        .items.flatMap((item) => item.submenu?.items ?? [])
        .find((item) => item.accelerator === accelerator)!
      item.click(
        item,
        BrowserWindow.getAllWindows().find((win) => win.isVisible())!,
        { triggeredByAccelerator: true }
      )
    }, accelerator)
  try {
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->B')
    await run.page.getByRole('button', { name: 'Новый документ', exact: true }).click()
    await run.page.locator('.cm-content').fill('flowchart LR\n C-->D')
    await command('CmdOrCtrl+Alt+S')
    await expect
      .poll(async () => (await state(run.page)).tabs.every((tab) => tab.saveState === 'clean' && tab.path))
      .toBe(true)
    for (const tab of (await state(run.page)).tabs)
      expect(await fs.readFile(tab.path!, 'utf8')).toBe(tab.content)
    await run.page.keyboard.press('Escape')
    await run.page.locator('.cm-content').fill('flowchart LR\n Changed-->D')
    await command('CmdOrCtrl+Alt+Shift+W')
    await expect.poll(async () => (await state(run.page)).tabs.length).toBe(1)
    expect((await activeTab(run.page)).saveState).toBe('dirty')
    await run.page.keyboard.press('Escape')
    await command('CmdOrCtrl+Alt+S')
    await expect.poll(async () => (await activeTab(run.page)).saveState).toBe('clean')
    await run.page.keyboard.press('Escape')
    await run.page.getByRole('button', { name: 'Настройки', exact: true }).click()
    await run.page.locator('#font-size').fill('23')
    await run.page.locator('#font-size').press('Tab')
    await run.page.locator('#line-wrap').uncheck()
    await run.page.locator('#indent-size').fill('5')
    await run.page.locator('#indent-size').press('Tab')
    await run.page.locator('#theme-mode').selectOption('dark')
    await run.page.locator('#ui-language').selectOption('en')
    await run.page.keyboard.press('Escape')
    const bounds = await run.app.evaluate(({ BrowserWindow }) => {
      const win = BrowserWindow.getAllWindows().find((win) => win.isVisible())!
      win.setSize(960, 640)
      return win.getNormalBounds()
    })
    await quitApp(run)
    const saved = JSON.parse(await fs.readFile(path.join(run.userData, 'settings.json'), 'utf8'))
    expect(saved.window).toMatchObject({ ...bounds })
    await run.close({ keepFiles: true, keepProfile: true })
    restarted = await launchApp({ userData: run.userData })
    await expect(restarted.page.locator('.cm-editor')).toHaveCSS('font-size', '23px')
    await expect(restarted.page.locator('.cm-content')).not.toHaveClass(/cm-lineWrapping/)
    await restarted.page.getByRole('button', { name: 'Settings', exact: true }).click()
    await expect(restarted.page.locator('#indent-size')).toHaveValue('5')
    await expect(restarted.page.locator('#theme-mode')).toHaveValue('dark')
    await expect(restarted.page.locator('#ui-language')).toHaveValue('en')
    expect((await activeTab(restarted.page)).content).toContain('Changed-->D')
  } finally {
    await restarted?.close()
    await run.close()
  }
})

test('N07/N15/N17/N18: настройки, панели, pan и однострочные tabs через UI', async () => {
  const run = await launchApp()
  try {
    const page = run.page
    await page.locator('.cm-content').fill('flowchart TD\n A[Label] --> B[Other]')
    await expect.poll(() => waitForRender(page)).toBe('ok')
    await page.getByRole('button', { name: 'Настройки', exact: true }).click()
    await page.locator('#font-size').fill('20')
    await page.locator('#font-size').press('Tab')
    await page.locator('#line-wrap').uncheck()
    await page.locator('#indent-size').fill('4')
    await page.locator('#indent-size').press('Tab')
    await page.keyboard.press('Escape')
    await expect(page.locator('.cm-editor')).toHaveCSS('font-size', '20px')
    await page.getByRole('button', { name: 'Код', exact: true }).click()
    await expect(page.locator('.pane--editor')).toBeHidden()
    await expect(page.getByRole('button', { name: 'Диаграмма', exact: true })).toBeDisabled()
    await page.getByRole('button', { name: 'Код', exact: true }).click()
    await page.locator('.cm-content').click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await expect.poll(async () => (await activeTab(page)).content).toBe('')
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+Shift+z' : 'Control+Shift+z')
    await expect.poll(() => waitForRender(page)).toBe('ok')
    const label = page.locator('.preview__canvas text').first()
    const box = await label.boundingBox()
    expect(box).not.toBeNull()
    const before = await page.locator('.preview__canvas').getAttribute('style')
    await page.mouse.move(box!.x + 8, box!.y + 8)
    await page.mouse.down()
    await page.mouse.move(box!.x + 70, box!.y + 40, { steps: 5 })
    await page.mouse.up()
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
    expect(await page.locator('.preview__canvas').getAttribute('style')).not.toBe(before)
    await page.locator('.cm-content').fill('journey\n title Trip\n section Walk\n Step: 5: Alice')
    await expect.poll(() => waitForRender(page)).toBe('ok')
    const htmlLabel = await page.locator('.preview__canvas foreignObject').first().boundingBox()
    expect(htmlLabel).not.toBeNull()
    await page.mouse.move(htmlLabel!.x + 5, htmlLabel!.y + 5)
    await page.mouse.down()
    await page.mouse.move(5, 5, { steps: 5 })
    await page.mouse.up()
    expect(await page.evaluate(() => window.getSelection()?.toString())).toBe('')
    await expect(page.locator('.preview__viewport')).not.toHaveClass(/is-panning/)
    for (let i = 0; i < 12; i++)
      await page.getByRole('button', { name: 'Новый документ', exact: true }).click()
    await run.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.isVisible())!
        .setSize(720, 600)
    )
    const geometry = await page
      .locator('.tabs')
      .evaluate((el) => ({ height: el.clientHeight, scroll: el.scrollHeight, top: el.scrollTop }))
    expect(geometry.scroll).toBe(geometry.height)
    expect(geometry.top).toBe(0)
    await page.getByRole('tab', { selected: true }).press('Home')
    await expect(page.getByRole('tab', { selected: true })).toBeInViewport()
    await page.getByRole('tab', { selected: true }).press('End')
    await expect(page.getByRole('tab', { selected: true })).toBeInViewport()
  } finally {
    await run.close()
  }
})

test('N10: mixed-EOL duplicate/delete и cross-block Undo', async () => {
  const run = await launchApp()
  try {
    const file = path.join(run.workDir, 'blocks.md')
    const raw = '\uFEFF# header\r\n\n```mermaid\r\nflowchart TD\n A-->B\r\n```\nTAIL\r'
    await fs.writeFile(file, raw)
    await run.page.evaluate((file) => window.api.doc.openPath({ path: file }), file)
    // Открытие через штатную команду обновляет store, прямой IPC выше только проверяет dedup Main.
    await run.page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (path: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      file
    )
    await run.page.getByRole('button', { name: 'Дублировать блок' }).click()
    await expect(run.page.locator('.pane--editor select option')).toHaveCount(2)
    await run.page.locator('.cm-content').fill('flowchart LR\n X-->Y')
    await run.page.locator('.pane--editor select').selectOption('0')
    await run.page.locator('.cm-content').fill('flowchart TD\n C-->D')
    const undo = async (redo = false) =>
      run.app.evaluate(({ Menu, BrowserWindow }, redo) => {
        const walk = (items: Electron.MenuItem[]): Electron.MenuItem | undefined => {
          for (const item of items) {
            if (item.accelerator === (redo ? 'CmdOrCtrl+Shift+Z' : 'CmdOrCtrl+Z')) return item
            const found = item.submenu && walk(item.submenu.items)
            if (found) return found
          }
          return undefined
        }
        const item = walk(Menu.getApplicationMenu()!.items)!
        item.click(
          item,
          BrowserWindow.getAllWindows().find((win) => win.isVisible())!,
          { triggeredByAccelerator: true }
        )
      }, redo)
    await undo()
    await expect.poll(async () => (await activeTab(run.page)).content).not.toContain('C-->D')
    await undo()
    await expect.poll(async () => (await activeTab(run.page)).content).not.toContain('X-->Y')
    await undo()
    await expect.poll(async () => (await activeTab(run.page)).content).toBe(raw.slice(1))
    await undo(true)
    await expect(run.page.locator('.pane--editor select option')).toHaveCount(2)
    await undo()
    await expect.poll(async () => (await activeTab(run.page)).content).toBe(raw.slice(1))
    await run.page.getByRole('button', { name: 'Удалить блок' }).click()
    await expect(run.page.locator('.pane--editor select option')).toHaveCount(0)
    await undo()
    await expect(run.page.locator('.pane--editor select option')).toHaveCount(1)
    await expect.poll(async () => (await activeTab(run.page)).content).toBe(raw.slice(1))
    await run.page.getByRole('button', { name: 'Добавить блок' }).click()
    await expect(run.page.locator('.pane--editor select option')).toHaveCount(2)
    const branch = (await activeTab(run.page)).content
    await undo(true)
    expect((await activeTab(run.page)).content).toBe(branch)
  } finally {
    await run.close()
  }
})

test('N10: последний structural Undo доступен и при превышении бюджета снимков', async () => {
  const run = await launchApp()
  try {
    const file = path.join(run.workDir, 'large.md')
    const raw = '# ' + 'a'.repeat(2_100_000) + '\n```mermaid\nflowchart TD\n A-->B\n```\n'
    await fs.writeFile(file, raw)
    await run.page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (path: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      file
    )
    await run.page.getByRole('button', { name: 'Удалить блок' }).click()
    await run.app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu()!
        .items.flatMap((item) => item.submenu?.items ?? [])
        .find((item) => item.accelerator === 'CmdOrCtrl+Z')!
      item.click(
        item,
        BrowserWindow.getAllWindows().find((win) => win.isVisible())!,
        { triggeredByAccelerator: true }
      )
    })
    await expect.poll(async () => (await activeTab(run.page)).content === raw).toBe(true)
    await expect(run.page.locator('.pane--editor select option')).toHaveCount(1)
  } finally {
    await run.close()
  }
})

test('N12: snippet fields принимают Tab, identifiers текущего buffer и Undo сохранены', async () => {
  const run = await launchApp()
  try {
    await run.page.locator('.cm-content').fill('sequenceDiagram\npar')
    await run.page.locator('.cm-content').press('Control+Space')
    await run.page.getByText('participant-message', { exact: true }).click()
    await run.page.keyboard.type('Alice')
    await run.page.keyboard.press('Tab')
    await run.page.keyboard.type('Bob')
    await run.page.keyboard.press('Tab')
    await run.page.keyboard.type('Hello')
    await expect.poll(async () => (await activeTab(run.page)).content).toContain('Alice->>Bob: Hello')
    await run.page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
    await expect.poll(async () => (await activeTab(run.page)).content).not.toContain('Hello')
  } finally {
    await run.close()
  }
})

for (const display of [1, 1.25, 2])
  test(`N02: PNG corners/alpha physical dimensions при display ${display}`, async () => {
    const run = await launchApp({
      args: [`--force-device-scale-factor=${display}`, '--force-color-profile=srgb']
    })
    try {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80" viewBox="0 0 100 80"><rect width="50" height="40" fill="#ff0000"/><rect x="50" width="50" height="40" fill="#0000ff"/><rect x="50" y="40" width="50" height="40" fill="#00ff00"/></svg>'
      for (const scale of [1, 2, 3] as const) {
        const result = await run.page.evaluate(
          ({ svg, scale }) =>
            window.api.export.png({
              suggestedName: `corners-${scale}.png`,
              svg,
              width: 100,
              height: 80,
              scale,
              background: null
            }),
          { svg, scale }
        )
        expect(result.ok).toBe(true)
        if (!result.ok) throw new Error('capture failed')
        expect(result).toMatchObject({ width: 100 * scale, height: 80 * scale, limited: false })
        const image = await run.app.evaluate(({ nativeImage }, file) => {
          const image = nativeImage.createFromPath(file),
            size = image.getSize(),
            bytes = image.toBitmap()
          const pixel = (x: number, y: number) => [
            ...bytes.subarray((y * size.width + x) * 4, (y * size.width + x) * 4 + 4)
          ]
          return {
            size,
            topLeft: pixel(10, 10),
            topRight: pixel(size.width - 10, 10),
            bottomRight: pixel(size.width - 10, size.height - 10),
            bottomLeft: pixel(10, size.height - 10)
          }
        }, result.path)
        expect(image.size).toEqual({ width: 100 * scale, height: 80 * scale })
        expect(image.topLeft).toEqual([0, 0, 255, 255])
        expect(image.topRight).toEqual([255, 0, 0, 255])
        expect(image.bottomRight).toEqual([0, 255, 0, 255])
        expect(image.bottomLeft[3]).toBe(0)
      }
    } finally {
      await run.close()
    }
  })

test('N03: отдельный PID, heavy render не блокирует ввод/Save; cancel, crash и следующая задача', async () => {
  const run = await launchApp()
  try {
    const heavy =
      'flowchart TD\n' +
      Array.from({ length: 400 }, (_, i) =>
        Array.from({ length: Math.min(10, 399 - i) }, (_, j) => `N${i}-->N${i + j + 1}`).join('\n')
      ).join('\n')
    const pending = run.page.evaluate(
      (code) => window.api.render.run({ code, theme: 'light', language: 'ru', kind: 'export' }),
      heavy
    )
    await expect
      .poll(() =>
        run.app.evaluate(
          ({ BrowserWindow }) =>
            BrowserWindow.getAllWindows().filter((win) => win.webContents.getURL().endsWith('/render.html'))
              .length
        )
      )
      .toBe(1)
    const pids = await run.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows().map((win) => win.webContents.getOSProcessId())
    )
    expect(new Set(pids).size).toBe(pids.length)
    const start = Date.now()
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->B')
    await run.app.evaluate(({ Menu, BrowserWindow }) => {
      const items = Menu.getApplicationMenu()!.items.flatMap((item) => item.submenu?.items ?? [])
      const save = items.find((item) => item.accelerator === 'CmdOrCtrl+S')!
      save.click(
        save,
        BrowserWindow.getAllWindows().find((win) => win.isVisible())!,
        { triggeredByAccelerator: true }
      )
    })
    await expect.poll(async () => (await activeTab(run.page)).saveState).toBe('clean')
    const elapsed = Date.now() - start
    console.log('heavy input+save ms', elapsed)
    expect(elapsed).toBeLessThan(5000)
    await run.page.evaluate(() => window.api.render.cancel('export'))
    expect((await pending).kind).toBe('empty')
    const next = await run.page.evaluate(() =>
      window.api.render.run({ code: 'flowchart TD\n A-->B', theme: 'light', language: 'ru', kind: 'export' })
    )
    expect(next.kind).toBe('ok')
    const crashed = run.page.evaluate(
      (code) => window.api.render.run({ code, theme: 'light', language: 'ru', kind: 'export' }),
      heavy
    )
    // Запрос должен достигнуть Main прежде, чем прерывается именно его host, а не idle predecessor.
    await run.page.waitForTimeout(150)
    await run.app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/render.html'))!
        .webContents.forcefullyCrashRenderer()
    )
    expect((await crashed).kind).toBe('error')
    expect(
      (
        await run.page.evaluate(() =>
          window.api.render.run({
            code: 'sequenceDiagram\n A->>B: next',
            theme: 'light',
            language: 'ru',
            kind: 'export'
          })
        )
      ).kind
    ).toBe('ok')
  } finally {
    await run.close()
  }
})

test('N08/N09: gallery создаёт dirty документ; reorder и обычные табы работают без селектора', async () => {
  const run = await launchApp()
  try {
    await run.page.locator('.cm-content').fill('flowchart TD\n Keep-->Me')
    await run.page.getByRole('button', { name: 'Примеры', exact: true }).click()
    await run.page.getByRole('button', { name: 'sequence', exact: true }).click()
    await expect.poll(async () => (await state(run.page)).tabs.length).toBe(2)
    expect((await activeTab(run.page)).saveState).toBe('dirty')
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    const id = (await activeTab(run.page)).docId
    await run.page.getByRole('tab', { selected: true }).press('Shift+Home')
    expect((await state(run.page)).tabs[0]!.docId).toBe(id)
    expect((await state(run.page)).tabs[1]!.content).toContain('Keep-->Me')
    await expect(run.page.locator('.tab-strip select')).toHaveCount(0)
    await run.page.getByRole('tab').nth(1).click()
    await expect.poll(async () => (await activeTab(run.page)).content).toContain('Keep-->Me')
  } finally {
    await run.close()
  }
})

test('N14: clipboard SVG/PNG roundtrip и batch skip сохраняют готовые результаты', async () => {
  const run = await launchApp()
  try {
    await preserveClipboard(run.app)
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->B')
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    await run.page.getByRole('button', { name: 'Копировать SVG', exact: true }).click()
    await expect
      .poll(() =>
        run.app.evaluate(async ({ clipboard }) => (await clipboard.read()).flatMap((item) => item.types))
      )
      .toContain('image/svg+xml')
    const svg = await readNativeSvg(run.app)
    expect(svg).toContain('<svg')
    expect(svg).toContain('viewBox')
    await run.page.getByRole('button', { name: 'Копировать PNG', exact: true }).click()
    await expect
      .poll(() =>
        run.app.evaluate(async ({ clipboard }) => (await clipboard.read()).flatMap((item) => item.types))
      )
      .toContain('image/png')
    const signature = await run.app.evaluate(async ({ clipboard }) => {
      const item = (await clipboard.read()).find((item) => item.types.includes('image/png'))!
      return [...new Uint8Array(await ((await item.getType('image/png')) as Blob).arrayBuffer()).slice(0, 8)]
    })
    expect(signature).toEqual([137, 80, 78, 71, 13, 10, 26, 10])
    const file = path.join(run.workDir, 'batch.md')
    await fs.writeFile(
      file,
      '```mermaid\nflowchart TD\n A-->B\n```\n```mermaid\nsequenceDiagram\n A->>B: next\n```\n'
    )
    await fs.writeFile(path.join(run.workDir, 'batch-block-001.svg'), 'existing')
    await run.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, run.workDir)
    await run.page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (path: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      file
    )
    await run.page.getByRole('button', { name: 'Экспорт блоков', exact: true }).click()
    await run.page.getByRole('button', { name: 'Экспортировать', exact: true }).click()
    await expect
      .poll(() => fs.readFile(path.join(run.workDir, 'batch-block-002.svg'), 'utf8').catch(() => ''))
      .toContain('<svg')
    expect(await fs.readFile(path.join(run.workDir, 'batch-block-001.svg'), 'utf8')).toBe('existing')
    await expect(run.page.getByText(/1: Пропущено/)).toBeVisible()
    await expect(run.page.getByText(/2: Записано/)).toBeVisible()
    await run.page.getByRole('button', { name: 'Отмена', exact: true }).click()
    expect(await fs.readFile(path.join(run.workDir, 'batch-block-002.svg'), 'utf8')).toContain('<svg')
  } finally {
    try {
      await restoreClipboard(run.app)
    } finally {
      await run.close()
    }
  }
})

test('N11: два block preview и cursor сохраняются после реального restart', async () => {
  const run = await launchApp()
  let restarted: Awaited<ReturnType<typeof launchApp>> | undefined
  const settle = () =>
    run.page.evaluate(async () => {
      await document.fonts.ready
      // Сначала завершаем отложенный CodeMirror scrollIntoView от клавиатуры.
      for (let frame = 0; frame < 20; frame++)
        await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
    })
  try {
    const file = path.join(run.workDir, 'views.md')
    const comments = '%% scroll\n'.repeat(200)
    await fs.writeFile(
      file,
      `\`\`\`mermaid\nflowchart TD\n A-->B\n${comments}\`\`\`\n\`\`\`mermaid\nflowchart LR\n C-->D\n${comments}\`\`\`\n`
    )
    await run.page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (path: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      file
    )
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    await run.page.getByRole('button', { name: 'Увеличить', exact: true }).click()
    await run.page.locator('.cm-content').click()
    await run.page.keyboard.press('Control+Home')
    await run.page.keyboard.press('ArrowRight')
    const firstCursor = (await activeTab(run.page)).cursor
    await settle()
    await run.page.locator('.cm-scroller').evaluate((el) => {
      el.scrollTop = 400
    })
    await expect.poll(() => run.page.locator('.cm-scroller').evaluate((el) => el.scrollTop)).toBe(400)
    await settle()
    const first = await run.page.locator('.preview__canvas').getAttribute('style')
    await run.page.locator('.pane--editor select').selectOption('1')
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    await run.page.getByRole('button', { name: 'Увеличить', exact: true }).click()
    await run.page.getByRole('button', { name: 'Увеличить', exact: true }).click()
    const second = await run.page.locator('.preview__canvas').getAttribute('style')
    await run.page.locator('.cm-content').click()
    await run.page.keyboard.press('Control+Home')
    await run.page.keyboard.press('ArrowRight')
    await run.page.keyboard.press('ArrowRight')
    const secondCursor = (await activeTab(run.page)).cursor
    expect(secondCursor).not.toEqual(firstCursor)
    await settle()
    await run.page.locator('.cm-scroller').evaluate((el) => {
      el.scrollTop = 650
    })
    await expect.poll(() => run.page.locator('.cm-scroller').evaluate((el) => el.scrollTop)).toBe(650)
    await settle()
    await run.page.getByRole('button', { name: 'Дублировать блок', exact: true }).click()
    await expect(run.page.locator('.pane--editor select option')).toHaveCount(3)
    expect((await activeTab(run.page)).cursor).toEqual({ line: 1, column: 1 })
    await expect.poll(() => run.page.locator('.cm-scroller').evaluate((el) => el.scrollTop)).toBe(0)
    await run.app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu()!
        .items.flatMap((item) => item.submenu?.items ?? [])
        .find((item) => item.accelerator === 'CmdOrCtrl+Z')!
      item.click(
        item,
        BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))!,
        { triggeredByAccelerator: true }
      )
    })
    await expect(run.page.locator('.pane--editor select option')).toHaveCount(2)
    expect((await activeTab(run.page)).cursor).toEqual(secondCursor)
    await expect
      .poll(() => run.page.locator('.cm-scroller').evaluate((el) => Math.abs(el.scrollTop - 650)))
      .toBeLessThanOrEqual(1)
    await quitApp(run)
    await run.close({ keepProfile: true, keepFiles: true })
    const saved = JSON.parse(await fs.readFile(path.join(run.userData, 'settings.json'), 'utf8'))
    const entries = saved.session.views.find((entry: { path: string }) => entry.path === file).view.blocks
      .entries
    expect(entries.map((entry: { view: { scroll: { top: number } } }) => entry.view.scroll.top)).toEqual([
      400, 650
    ])
    restarted = await launchApp({ userData: run.userData })
    await expect.poll(() => waitForRender(restarted!.page)).toBe('ok')
    await expect(restarted.page.locator('.pane--editor select')).toHaveValue('1')
    expect(await restarted.page.locator('.preview__canvas').getAttribute('style')).toBe(second)
    expect((await activeTab(restarted.page)).cursor).toEqual(secondCursor)
    await expect
      .poll(() => restarted!.page.locator('.cm-scroller').evaluate((el) => Math.abs(el.scrollTop - 650)))
      .toBeLessThanOrEqual(1)
    await restarted.page.locator('.pane--editor select').selectOption('0')
    await expect.poll(() => waitForRender(restarted!.page)).toBe('ok')
    expect(await restarted.page.locator('.preview__canvas').getAttribute('style')).toBe(first)
    expect((await activeTab(restarted.page)).cursor).toEqual(firstCursor)
    await expect
      .poll(() => restarted!.page.locator('.cm-scroller').evaluate((el) => Math.abs(el.scrollTop - 400)))
      .toBeLessThanOrEqual(1)
  } finally {
    await restarted?.close()
    await run.close()
  }
})

test('N03: invalid parse и настоящий render deadline измеряются отдельно от UI heartbeat', async () => {
  const run = await launchApp()
  try {
    const invalid =
      'flowchart TD\n' +
      Array.from({ length: 4900 }, (_, i) => `N${i}["Node ${i}"]`).join('\n') +
      '\nA[unterminated'
    const dense =
      'flowchart TD\n' +
      Array.from({ length: 100 }, (_, i) =>
        Array.from({ length: 99 - i }, (_, j) => `N${i}-->N${i + j + 1}`).join('\n')
      ).join('\n')
    for (const [phase, code, expected] of [
      ['parse', invalid, 'error'],
      ['render', dense, 'timeout']
    ] as const) {
      const measurement = await run.page.evaluate(
        async ({ code }) => {
          let last = performance.now(),
            gap = 0
          const timer = setInterval(() => {
            const now = performance.now()
            gap = Math.max(gap, now - last)
            last = now
          }, 10)
          const started = performance.now()
          try {
            const result = await window.api.render.run({
              code,
              theme: 'light',
              language: 'ru',
              kind: 'export'
            })
            return { elapsed: performance.now() - started, gap, kind: result.kind }
          } finally {
            clearInterval(timer)
          }
        },
        { code }
      )
      console.log('N03', phase, measurement)
      expect(measurement.kind).toBe(expected)
      expect(measurement.gap).toBeLessThan(1000)
      expect(
        (
          await run.page.evaluate(() =>
            window.api.render.run({
              code: 'flowchart TD\n A-->B',
              theme: 'light',
              language: 'ru',
              kind: 'export'
            })
          )
        ).kind
      ).toBe('ok')
    }
  } finally {
    await run.close()
  }
})
