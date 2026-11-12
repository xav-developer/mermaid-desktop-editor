import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, activeTab, waitForRender } from './helpers'
import { preserveClipboard, readNativeSvg, restoreClipboard } from './nativeClipboard'
import { pngPlan } from '../../src/shared/export'
import { createHash } from 'node:crypto'

const raw = '```mermaid\nflowchart TD\n A-->B\n```\n'

test('repair1 N11: >200k/501 blocks сохраняют sparse view после restart; external reorder инвалидирует mapping', async () => {
  const run = await launchApp()
  let restarted: Run | undefined, changed: Run | undefined
  try {
    const file = await open(
      run,
      'large',
      '# PRIVATE_LARGE_SENTINEL\n' + 'text '.repeat(41000) + '\n' + raw.repeat(501)
    )
    await block(run, 500)
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    await run.page.getByRole('button', { name: 'Увеличить', exact: true }).click()
    const view = await run.page.locator('.preview__canvas').getAttribute('style')
    await run.close({ keepProfile: true, keepFiles: true })
    const json = await fs.readFile(path.join(run.userData, 'settings.json'), 'utf8')
    expect(json).not.toContain('PRIVATE_LARGE_SENTINEL')
    const saved = JSON.parse(json).session.views.find((entry: { path: string }) => entry.path === file).view
    expect(saved.blockIndex).toBe(500)
    expect(saved.blocks.blockCount).toBe(501)
    expect(saved.blocks.entries).toHaveLength(1)
    expect(saved.blocks.sourceHash).toBe(
      createHash('sha256')
        .update(await fs.readFile(file))
        .digest('hex')
    )
    restarted = await launchApp({ userData: run.userData })
    await expect(restarted.page.locator('.pane--editor select')).toHaveValue('500')
    await expect.poll(() => waitForRender(restarted!.page)).toBe('ok')
    expect(await restarted.page.locator('.preview__canvas').getAttribute('style')).toBe(view)
    await restarted.close({ keepProfile: true })
    await fs.writeFile(file, raw.replace('A-->B', 'Changed-->First') + (await fs.readFile(file, 'utf8')))
    changed = await launchApp({ userData: run.userData })
    await expect(changed.page.locator('.pane--editor select')).toHaveValue('0')
    await expect.poll(() => waitForRender(changed!.page)).toBe('ok')
    const session = await changed.page.evaluate(() => window.api.app.getSession())
    // До нового debounce на диске ещё может быть прежний snapshot; UI не применяет его ordinal.
    expect(session.openPaths).toContain(file)
    expect(await changed.page.locator('.preview__canvas').getAttribute('style')).not.toBe(view)
  } finally {
    if (changed) await changed.close()
    if (restarted) await restarted.close()
    await run.close()
  }
})

test('repair1 N11: delayed hashes не перезаписывают latest session; Save и Quit ждут финальную пару source/view', async () => {
  const run = await launchApp()
  try {
    const file = await open(run, 'hash-race')
    await expect
      .poll(async () => (await run.page.evaluate(() => window.api.app.getSession())).openPaths)
      .toContain(file)
    await run.page.evaluate(() => {
      const digest = crypto.subtle.digest.bind(crypto.subtle)
      const pending: Array<() => Promise<void>> = []
      crypto.subtle.digest = (algorithm, data) =>
        new Promise((resolve) => {
          pending.push(async () => resolve(await digest(algorithm, data)))
        })
      Object.assign(window, { __hashes: pending })
    })
    const hashCount = () =>
      run.page.evaluate(() => (window as unknown as { __hashes: unknown[] }).__hashes.length)
    const release = (index: number) =>
      run.page.evaluate(
        (index) => (window as unknown as { __hashes: Array<() => Promise<void>> }).__hashes[index]!(),
        index
      )
    await edit(run, 'OLD')
    await expect.poll(hashCount).toBe(1)
    await edit(run, 'NEW')
    await expect.poll(hashCount).toBe(2)
    await release(1)
    const latestContent = (await activeTab(run.page)).content
    const latestHash = createHash('sha256').update(latestContent).digest('hex')
    await expect
      .poll(
        async () =>
          (await run.page.evaluate(() => window.api.app.getSession())).views?.find(
            (entry) => entry.path === file
          )?.view.blocks?.sourceHash
      )
      .toBe(latestHash)
    await release(0)
    await saveMenu(run)
    await expect.poll(() => fs.readFile(file, 'utf8')).toBe(latestContent)
    await edit(run, 'FINAL')
    await expect.poll(hashCount).toBe(3)
    const finalContent = (await activeTab(run.page)).content
    await saveMenu(run)
    await expect.poll(() => fs.readFile(file, 'utf8')).toBe(finalContent)
    const closed = run.app.waitForEvent('close')
    await run.app.evaluate(({ app }) => {
      setImmediate(() => app.quit())
    })
    await expect(run.page.locator('.app')).toBeVisible()
    await release(2)
    await closed
    const settings = JSON.parse(await fs.readFile(path.join(run.userData, 'settings.json'), 'utf8'))
    expect(
      settings.session.views.find((entry: { path: string }) => entry.path === file).view.blocks.sourceHash
    ).toBe(createHash('sha256').update(finalContent).digest('hex'))
    expect(await fs.readdir(path.join(run.userData, 'recovery')).catch(() => [])).toEqual([])
  } finally {
    await run.close()
  }
})

test('repair1 N02/N14: wide SVG через native clipboard/batch и wide PNG через actual handler/capture', async () => {
  const run = await launchApp()
  try {
    await preserveClipboard(run.app)
    const target = path.join(run.workDir, 'wide.png')
    await run.app.evaluate(
      ({ dialog }, { target, folder }) => {
        dialog.showSaveDialog = async () => ({ canceled: false, filePath: target })
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
      },
      { target, folder: run.workDir }
    )
    const image = {
      suggestedName: 'wide.png',
      svg: '<svg xmlns="http://www.w3.org/2000/svg" width="28776" height="59" viewBox="0 0 28776 59"><rect width="28776" height="59" fill="red"/></svg>',
      width: 28776,
      height: 59,
      scale: 1 as const,
      background: null
    }
    const display = await run.page.evaluate(() => window.api.export.displayScale())
    const plan = pngPlan(image.width, image.height, image.scale, display)
    const result = await run.page.evaluate((image) => window.api.export.png(image), image)
    expect(result).toMatchObject({ ok: true, width: plan.width, height: plan.height, limited: true })
    const bytes = await fs.readFile(target)
    expect(bytes.readUInt32BE(16)).toBe(plan.width)
    expect(bytes.readUInt32BE(20)).toBe(plan.height)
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
    const svgImage = { ...image, ...rendered, format: 'svg' as const }
    expect(await run.page.evaluate((image) => window.api.export.clipboard(image), svgImage)).toEqual({
      ok: true
    })
    expect(await readNativeSvg(run.app)).toBe(rendered.svg)
    const token = await run.page.evaluate(() =>
      window.api.export.batchStart({ name: 'wide.md', format: 'svg', overwrite: false })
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
  const file = path.join(run.workDir, name + '.md')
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
  await run.page.evaluate(() => (window as unknown as { __menuDelivered: Promise<void> }).__menuDelivered)
}
async function count(run: Run, n: number): Promise<void> {
  await expect(run.page.locator('.pane--editor select option')).toHaveCount(n)
}
async function text(run: Run, value: string): Promise<void> {
  await expect.poll(async () => (await activeTab(run.page)).content).toBe(value)
}
async function edit(run: Run, letter: string): Promise<void> {
  await run.page.locator('.cm-content').fill(`flowchart TD\n A-->${letter}`)
}
async function block(run: Run, index: number): Promise<void> {
  await run.page.locator('.pane--editor select').selectOption(String(index))
}
async function duplicate(run: Run): Promise<void> {
  await run.page.getByRole('button', { name: 'Дублировать блок', exact: true }).click()
}

test('repair1 N10: отменённый native edit не воскресает после structural Undo; Ctrl+Y', async () => {
  const run = await launchApp()
  try {
    await open(run, 'canceled')
    await edit(run, 'X')
    await menu(run)
    await text(run, raw)
    await duplicate(run)
    await count(run, 2)
    await menu(run)
    await menu(run)
    await text(run, raw)
    await menu(run, true)
    await count(run, 2)
    expect((await activeTab(run.page)).content).not.toContain('-->X')
    await menu(run)
    await run.page.locator('.cm-content').focus()
    await run.page.keyboard.press('Control+y')
    await count(run, 2)
  } finally {
    await run.close()
  }
})

test('repair1 N10: native prehistory Y → Dup → UndoDup → UndoY → RedoY → RedoDup', async () => {
  const run = await launchApp()
  try {
    await open(run, 'prehistory')
    await edit(run, 'Y')
    const edited = (await activeTab(run.page)).content
    await duplicate(run)
    await menu(run)
    await text(run, edited)
    await menu(run)
    await text(run, raw)
    await menu(run, true)
    await text(run, edited)
    await menu(run, true)
    await count(run, 2)
    expect((await activeTab(run.page)).content.match(/-->Y/g)).toHaveLength(2)
  } finally {
    await run.close()
  }
})

test('repair1 N10: до structure Undo остаётся per-block; после неё segments идут по времени', async () => {
  const run = await launchApp()
  try {
    await open(run, 'native', raw + raw)
    await edit(run, 'X')
    await block(run, 1)
    await edit(run, 'Y')
    await block(run, 0)
    await menu(run)
    expect((await activeTab(run.page)).content).not.toContain('-->X')
    expect((await activeTab(run.page)).content).toContain('-->Y')
    await open(run, 'segments')
    await duplicate(run)
    await block(run, 0)
    await edit(run, 'X')
    await block(run, 1)
    await edit(run, 'Y')
    await menu(run)
    expect((await activeTab(run.page)).content).not.toContain('-->Y')
    expect((await activeTab(run.page)).content).toContain('-->X')
    await menu(run)
    expect((await activeTab(run.page)).content).not.toContain('-->X')
    await menu(run)
    await text(run, raw)
    await menu(run, true)
    await count(run, 2)
    await menu(run, true)
    expect((await activeTab(run.page)).content).toContain('-->X')
    await menu(run, true)
    expect((await activeTab(run.page)).content).toContain('-->Y')
    await menu(run)
    await block(run, 0)
    await edit(run, 'Z')
    await menu(run, true)
    await duplicate(run)
    await menu(run)
    await block(run, 1)
    await run.page.locator('.cm-content').focus()
    await run.page.keyboard.press('Control+y')
    expect((await activeTab(run.page)).content).not.toContain('-->Y')
    expect((await activeTab(run.page)).content).toContain('-->Z')
  } finally {
    await run.close()
  }
})

test('repair1 N07/N11: structure сохраняет source view; historical states применяют текущие настройки hidden Undo/Redo', async () => {
  const run = await launchApp()
  try {
    await open(run, 'views')
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    await run.page.getByRole('button', { name: 'Увеличить', exact: true }).click()
    const originalView = await run.page.locator('.preview__canvas').getAttribute('style')
    await duplicate(run)
    await block(run, 0)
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
    await run.page.getByRole('button', { name: 'Delete block', exact: true }).click()
    await count(run, 0)
    await menu(run)
    await count(run, 1)
    await expect.poll(() => waitForRender(run.page)).toBe('ok')
    expect(await run.page.locator('.preview__canvas').getAttribute('style')).toBe(originalView)
  } finally {
    await run.close()
  }
})
