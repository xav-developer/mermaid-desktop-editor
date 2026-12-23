import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, quitApp, activeTab, waitForRender } from './helpers'
import { preserveClipboard, readNativeSvg, restoreClipboard } from './nativeClipboard'

const raw = 'flowchart TD\n A-->B\n'

test('Mermaid >200k: session хранит только view и восстанавливает manual preview', async () => {
  const run = await launchApp()
  let restarted: Run | undefined
  try {
    const file = await open(run, 'large', '%% PRIVATE_LARGE_SENTINEL\n' + '%% comment\n'.repeat(21000) + raw)
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    await run.page.getByRole('button', { name: 'Увеличить', exact: true }).click()
    const view = await run.page.locator('.preview__canvas').getAttribute('style')
    await quitApp(run)
    const json = await fs.readFile(path.join(run.userData, 'settings.json'), 'utf8')
    expect(json).not.toContain('PRIVATE_LARGE_SENTINEL')
    const saved = JSON.parse(json).session.views.find((entry: { path: string }) => entry.path === file).view
    expect(saved.blocks).toBeUndefined()
    expect(saved.blockIndex).toBeUndefined()
    expect(saved.preview.mode).toBe('manual')
    restarted = await launchApp({ userData: run.userData })
    await expect.poll(() => waitForRender(restarted!.page)).toBe('ok')
    expect(await restarted.page.locator('.preview__canvas').getAttribute('style')).toBe(view)
  } finally {
    if (restarted) await restarted.close()
    await run.close()
  }
})

test('Mermaid Save/Quit сохраняют последний текст и session без plaintext', async () => {
  const run = await launchApp()
  try {
    const file = await open(run, 'hash-race')
    await expect
      .poll(async () => (await run.page.evaluate(() => window.api.app.getSession())).openPaths)
      .toContain(file)
    await edit(run, 'OLD')
    await edit(run, 'NEW')
    const latestContent = (await activeTab(run.page)).content
    await saveMenu(run)
    await expect.poll(() => fs.readFile(file, 'utf8')).toBe(latestContent)
    await edit(run, 'FINAL')
    const finalContent = (await activeTab(run.page)).content
    await saveMenu(run)
    await expect.poll(() => fs.readFile(file, 'utf8')).toBe(finalContent)
    const closed = run.app.waitForEvent('close')
    await run.app.evaluate(({ app }) => {
      setImmediate(() => app.quit())
    })
    await closed
    const settings = JSON.parse(await fs.readFile(path.join(run.userData, 'settings.json'), 'utf8'))
    expect(settings.session.openPaths).toContain(file)
    expect(JSON.stringify(settings)).not.toContain(finalContent)
    expect(await fs.readdir(path.join(run.userData, 'recovery')).catch(() => [])).toEqual([])
  } finally {
    await run.close()
  }
})

test('repair1 N02/N14: wide SVG через native clipboard/batch/file без растровых ограничений', async () => {
  const run = await launchApp()
  try {
    await preserveClipboard(run.app)
    const target = path.join(run.workDir, 'wide.svg')
    await run.app.evaluate(
      ({ dialog }, { target, folder }) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
      },
      { target, folder: run.workDir }
    )
    const image = {
      suggestedName: 'wide.svg',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="28776" height="59" viewBox="0 0 28776 59"><rect width="28776" height="59" fill="red"/></svg>'
    }
    const result = await run.page.evaluate((image) => window.api.export.svg(image), image)
    expect(result).toMatchObject({ ok: true })
    expect(await fs.readFile(target, 'utf8')).toBe(image.svg)
    const rendered = await run.page.evaluate(() =>
      window.api.render.run({
        code:
          'flowchart LR\n' +
          Array.from({ length: 150 }, (_, index) => ` A${index}-->A${index + 1}`).join('\n'),
        kind: 'export',
        theme: 'light',
        language: 'ru'
      })
    )
    expect(rendered.kind).toBe('ok')
    if (rendered.kind !== 'ok') throw new Error('Wide diagram did not render')
    expect(rendered.width).toBeGreaterThan(16384)
    const svgImage = { svg: rendered.svg }
    expect(await run.page.evaluate((image) => window.api.export.clipboard(image), svgImage)).toEqual({
      ok: true
    })
    expect(await readNativeSvg(run.app)).toBe(rendered.svg)
    const token = await run.page.evaluate(() =>
      window.api.export.batchStart({ name: 'wide.md', overwrite: false })
    )
    expect(token).toBeTruthy()
    expect(
      await run.page.evaluate(({ token, image }) => window.api.export.batchWrite(token!, 1, image), {
        token,
        image: svgImage
      })
    ).toMatchObject({ ok: true })
    expect(await fs.readFile(path.join(run.workDir, 'wide-block-001.svg'), 'utf8')).toBe(rendered.svg)
    await run.page.evaluate((token) => window.api.export.batchEnd(token!), token)
  } finally {
    try {
      await restoreClipboard(run.app)
    } finally {
      await run.close()
    }
  }
})

test('repair1 RenderHost: реальный sandbox не имеет privileged preload/Node, UI продолжает Save', async () => {
  const run = await launchApp()
  try {
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->B')
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    const boundary = await run.app.evaluate(async ({ BrowserWindow }) => {
      const host = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/render.html')
      )!
      return host.webContents.executeJavaScript(
        `({api: typeof window.api, require: typeof require, process: typeof process, exposed: Object.keys(window.renderHost).sort()})`
      )
    })
    expect(boundary).toEqual({
      api: 'undefined',
      require: 'undefined',
      process: 'undefined',
      exposed: ['listen', 'result']
    })
    const target = path.join(run.workDir, 'after-host.mmd')
    await run.app.evaluate((_, file) => {
      process.env['MDE_E2E_SAVE_PATH'] = file
    }, target)
    await saveMenu(run)
    await expect.poll(() => fs.readFile(target, 'utf8').catch(() => '')).toBe('flowchart TD\n A-->B')
  } finally {
    await run.close()
  }
})

type Run = Awaited<ReturnType<typeof launchApp>>
async function saveMenu(run: Run): Promise<void> {
  await run.app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()!
      .items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.accelerator === 'CmdOrCtrl+S')!
    item.click(
      item,
      BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))!,
      { triggeredByAccelerator: true }
    )
  })
}
async function open(run: Run, name: string, content = raw): Promise<string> {
  const file = path.join(run.workDir, name + '.mmd')
  await fs.writeFile(file, content)
  await run.page.evaluate(
    (file) =>
      (
        window as unknown as { __MDE_TEST__: { openPath: (file: string) => Promise<unknown> } }
      ).__MDE_TEST__.openPath(file),
    file
  )
  return file
}
async function menu(run: Run, redo = false): Promise<void> {
  await run.page.evaluate((redo) => {
    const delivered = new Promise<void>((resolve) => {
      const unsubscribe = window.api.app.onMenuCommand((command) => {
        if (command.command !== (redo ? 'edit.redo' : 'edit.undo')) return
        unsubscribe()
        resolve()
      })
    })
    Object.assign(window, { __menuDelivered: delivered })
  }, redo)
  await clickHistoryMenu(run, redo)
  await run.page.evaluate(() => (window as unknown as { __menuDelivered: Promise<void> }).__menuDelivered)
}
async function clickHistoryMenu(run: Run, redo: boolean): Promise<void> {
  await run.app.evaluate(({ Menu, BrowserWindow }, redo) => {
    const accelerator = redo ? 'CmdOrCtrl+Shift+Z' : 'CmdOrCtrl+Z'
    const item = Menu.getApplicationMenu()!
      .items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.accelerator === accelerator)!
    item.click(
      item,
      BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))!,
      { triggeredByAccelerator: true }
    )
  }, redo)
}
async function text(run: Run, value: string): Promise<void> {
  await expect.poll(async () => (await activeTab(run.page)).content).toBe(value)
}
async function edit(run: Run, letter: string): Promise<void> {
  await run.page.locator('.cm-content').fill(`flowchart TD\n A-->${letter}`)
}

test('Mermaid: отменённый native edit не воскресает после нового ввода; Ctrl+Y', async () => {
  const run = await launchApp()
  try {
    await open(run, 'canceled')
    await edit(run, 'X')
    await menu(run)
    await text(run, raw)
    await edit(run, 'NEW')
    await menu(run, true)
    expect((await activeTab(run.page)).content).not.toContain('-->X')
    await menu(run)
    await run.page.locator('.cm-content').focus()
    await run.page.keyboard.press('Control+y')
    await text(run, 'flowchart TD\n A-->NEW')
  } finally {
    await run.close()
  }
})

type HistorySnapshot = { content: string; undo: number; redo: number; from?: number; to?: number }

for (const input of ['fill', 'keyboard'] as const) {
  test(`Mermaid: native Undo/Redo сохраняет последовательные edits (${input})`, async () => {
    const run = await launchApp()
    const { page } = run
    const trace: Record<string, unknown> = {}
    try {
      await open(run, 'prehistory')
      const history = await page.evaluateHandle(() => {
        const hooks = (
          window as unknown as { __MDE_TEST__: { getEditorHistory(): Partial<HistorySnapshot> } }
        ).__MDE_TEST__
        const commands: string[] = []
        window.api.app.onMenuCommand(({ command }) => {
          if (command === 'edit.undo' || command === 'edit.redo') commands.push(command)
        })
        return () => ({ ...hooks.getEditorHistory(), commands, delivered: commands.length })
      })
      const expectedCommands: string[] = []
      const check = async (step: string, expected: HistorySnapshot) => {
        await expect
          .poll(
            async () => {
              const snapshot = await history.evaluate((read) => read())
              trace[step] = snapshot
              return snapshot
            },
            { message: step }
          )
          .toMatchObject({ ...expected, commands: expectedCommands, delivered: expectedCommands.length })
      }
      const prefix = 'flowchart TD\n A-->'
      const y = prefix + 'Y'
      const z = prefix + 'Z'
      const editor = page.locator('.cm-content')
      await editor.focus()
      await check('open', { content: raw, undo: 0, redo: 0 })
      for (const [before, letter, depth] of [
        [raw, 'Y', 1],
        [y, 'Z', 2]
      ] as const) {
        // Без отдельного выделения CodeMirror может объединить две быстрые замены в один Undo.
        await expect(editor).toBeFocused()
        await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowDown' : 'Control+End')
        const from = input === 'fill' ? 0 : prefix.length
        if (input === 'fill') {
          await page.keyboard.press(
            process.platform === 'darwin' ? 'Meta+Shift+ArrowUp' : 'Control+Shift+Home'
          )
        } else {
          for (let i = from; i < before.length; i++) await page.keyboard.press('Shift+ArrowLeft')
        }
        await check(`select ${letter}`, {
          content: before,
          from,
          to: before.length,
          undo: depth - 1,
          redo: 0
        })
        if (input === 'fill') await edit(run, letter)
        else await page.keyboard.press(letter)
        await check(`edit ${letter}`, { content: prefix + letter, undo: depth, redo: 0 })
      }
      for (const [command, content, undo, redo] of [
        ['edit.undo', y, 1, 1],
        ['edit.undo', raw, 0, 2],
        ['edit.redo', y, 1, 1],
        ['edit.redo', z, 2, 0]
      ] as const) {
        expectedCommands.push(command)
        await clickHistoryMenu(run, command === 'edit.redo')
        await check(`${expectedCommands.length} ${command}`, { content, undo, redo })
      }
    } finally {
      await run.close()
      await test.info().attach(`history-${input}`, {
        body: JSON.stringify(trace, null, 2),
        contentType: 'application/json'
      })
    }
  })
}

test('Mermaid: Undo независим между документами', async () => {
  const run = await launchApp()
  try {
    const first = await open(run, 'native')
    await edit(run, 'X')
    await open(run, 'second')
    await edit(run, 'Y')
    await run.page.getByRole('tab', { name: /native.mmd/ }).click()
    await menu(run)
    await text(run, raw)
    expect((await activeTab(run.page)).path).toBe(first)
    await run.page.getByRole('tab', { name: /second.mmd/ }).click()
    expect((await activeTab(run.page)).content).toContain('-->Y')
    await menu(run)
    await text(run, raw)
    await menu(run, true)
    expect((await activeTab(run.page)).content).toContain('-->Y')
  } finally {
    await run.close()
  }
})

test('Mermaid: cached states применяют текущие настройки при hidden Undo/Redo', async () => {
  const run = await launchApp()
  try {
    await open(run, 'views')
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    await run.page.getByRole('button', { name: 'Увеличить', exact: true }).click()
    const originalView = await run.page.locator('.preview__canvas').getAttribute('style')
    await edit(run, 'EDIT')
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    expect(await run.page.locator('.preview__canvas').getAttribute('style')).toBe(originalView)
    await run.page.getByRole('button', { name: 'Настройки', exact: true }).click()
    await run.page.locator('#font-size').fill('23')
    await run.page.locator('#font-size').press('Tab')
    await run.page.locator('#line-wrap').uncheck()
    await run.page.locator('#theme-mode').selectOption('dark')
    await run.page.locator('#ui-language').selectOption('en')
    await run.page.keyboard.press('Escape')
    await run.page.getByRole('button', { name: 'Code', exact: true }).click()
    await menu(run)
    await menu(run, true)
    await menu(run)
    await run.page.getByRole('button', { name: 'Code', exact: true }).click()
    await expect(run.page.locator('.cm-editor')).toHaveCSS('font-size', '23px')
    await expect(run.page.locator('.cm-content')).not.toHaveClass(/cm-lineWrapping/)
    await expect(run.page.locator('.cm-editor')).toHaveCSS('background-color', 'rgb(40, 44, 52)')
    await text(run, raw)
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    expect(await run.page.locator('.preview__canvas').getAttribute('style')).toBe(originalView)
  } finally {
    await run.close()
  }
})
