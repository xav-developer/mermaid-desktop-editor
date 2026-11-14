import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { spawn } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { launchApp, launchEnvironment, state, type LaunchedApp } from './helpers'

async function captureErrors(run: LaunchedApp) {
  await run.app.evaluate(({ dialog }) => {
    const errors: Electron.MessageBoxOptions[] = []
    Object.assign(globalThis, { __formatErrors: errors })
    dialog.showMessageBox = (async (...args: unknown[]) => {
      errors.push(args.at(-1) as Electron.MessageBoxOptions)
      return { response: 0, checkboxChecked: false }
    }) as typeof dialog.showMessageBox
  })
}
async function errorCount(run: LaunchedApp) {
  return run.app.evaluate(
    () => (globalThis as unknown as { __formatErrors: unknown[] }).__formatErrors.length
  )
}
async function send(run: LaunchedApp, channel: string, payload: unknown) {
  await run.app.evaluate(
    ({ BrowserWindow }, { channel, payload }) => {
      BrowserWindow.getAllWindows()
        .find((win) => win.webContents.getURL().endsWith('/index.html'))!
        .webContents.send(channel, payload)
    },
    { channel, payload }
  )
}

test('UI17 formats: direct IPC/menu/recent/dialog/system/drop/second-instance не принимают .md, mixed batch продолжается', async () => {
  const run = await launchApp()
  try {
    await captureErrors(run)
    const bad = path.join(run.workDir, 'old.Md')
    const bytes = Buffer.from('\uFEFF# untouched\r\n```mermaid\n A-->B\n```\nprose')
    await fs.writeFile(bad, bytes)
    const good = path.join(run.workDir, 'good.mmd')
    await fs.writeFile(good, 'flowchart LR\n A-->B')
    const second = path.join(run.workDir, 'second.mermaid')
    await fs.writeFile(second, 'flowchart TD\n C-->D')
    expect(await run.page.evaluate((file) => window.api.doc.openPath({ path: file }), bad)).toBeNull()
    expect(await errorCount(run)).toBe(1)
    expect(
      await run.page.evaluate((file) => window.api.doc.openPath({ path: file, silent: true }), bad)
    ).toBeNull()
    expect(await errorCount(run)).toBe(1)
    await send(run, 'menu:command', { command: 'file.openRecent', payload: { path: bad } })
    await expect.poll(() => errorCount(run)).toBe(2)
    await run.app.evaluate(
      (_, paths) => {
        process.env['MDE_E2E_OPEN_PATHS'] = JSON.stringify(paths)
      },
      [bad, good]
    )
    await send(run, 'menu:command', { command: 'file.open' })
    await expect.poll(async () => (await state(run.page)).tabs.some((tab) => tab.path === good)).toBe(true)
    expect(await errorCount(run)).toBe(3)
    await send(run, 'app:openPaths', [bad, second])
    await expect.poll(async () => (await state(run.page)).tabs.some((tab) => tab.path === second)).toBe(true)
    expect(await errorCount(run)).toBe(4)
    await run.page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.multiple = true
      input.id = 'format-drop'
      input.hidden = true
      document.body.append(input)
    })
    await run.page.locator('#format-drop').setInputFiles([bad, good])
    await run.page.locator('#format-drop').evaluate((input) => {
      const data = new DataTransfer()
      for (const file of (input as HTMLInputElement).files!) data.items.add(file)
      document
        .querySelector('.app')!
        .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    })
    await expect.poll(() => errorCount(run)).toBe(5)
    const executable = await run.app.evaluate(() => process.execPath)
    const child = spawn(
      executable,
      [
        ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
        path.resolve('out/main/index.js'),
        bad,
        second
      ],
      { env: launchEnvironment(run.userData, run.workDir), stdio: 'ignore' }
    )
    try {
      const result = await new Promise<{ code: number | null; signal: string | null }>((resolve, reject) => {
        child.once('error', reject)
        child.once('exit', (code, signal) => resolve({ code, signal }))
      })
      expect(result).toEqual({ code: 0, signal: null })
      await expect.poll(() => errorCount(run)).toBe(6)
    } finally {
      if (child.exitCode === null) child.kill()
    }
    expect((await state(run.page)).tabs.filter((tab) => tab.path).map((tab) => tab.path)).toEqual([
      good,
      second
    ])
    expect((await run.page.evaluate(() => window.api.app.getSettings())).recentFiles).not.toContain(bad)
    const messages = await run.app.evaluate(
      () => (globalThis as unknown as { __formatErrors: Electron.MessageBoxOptions[] }).__formatErrors
    )
    for (const message of messages) expect(message.detail).toContain('.mmd')
    for (const format of ['markdown', 'unknown']) {
      expect(
        await run.page.evaluate(async (format) => {
          try {
            await window.api.doc.create({ content: '# no live markdown', format: format as 'mermaid' })
            return false
          } catch {
            return true
          }
        }, format)
      ).toBe(true)
    }
    expect(await fs.readFile(bad)).toEqual(bytes)
  } finally {
    await run.close()
  }
})

test('UI17 legacy: recovery JSON остаётся read-only после close/restart/prune; session/recent и cold argv фильтруются', async () => {
  const profile = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-ui17-profile-'))
  const files = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-ui17-files-'))
  const bad = path.join(files, 'legacy.MD'),
    good = path.join(files, 'good.mermaid')
  const raw =
    '\uFEFF# prose\r\n```mermaid\r\nA-->B\r\n```\ntext\n~~~mermaid\nC-->D\n~~~\n```mermaid\nunclosed'
  await fs.writeFile(bad, raw)
  await fs.writeFile(good, 'flowchart LR\n A-->B')
  await fs.mkdir(path.join(profile, 'recovery'))
  const snapshots: Array<{ file: string; bytes: string }> = []
  for (const extra of [{ path: null, format: 'markdown' }, { path: bad }, { path: null, format: 'future' }]) {
    const docId = randomUUID(),
      file = path.join(profile, 'recovery', `${docId}.json`)
    const bytes = JSON.stringify(
      {
        docId,
        content: raw,
        eol: 'crlf',
        bom: true,
        savedAt: 1,
        sequence: 7,
        size: 234,
        baseHash: 'a'.repeat(64),
        mtimeMs: 123,
        unknown: { keep: true },
        view: { blocks: { source: raw, entries: [] } },
        ...extra
      },
      null,
      3
    )
    await fs.writeFile(file, bytes)
    snapshots.push({ file, bytes })
  }
  await fs.writeFile(
    path.join(profile, 'settings.json'),
    JSON.stringify({
      recentFiles: [bad, good],
      session: { openPaths: [bad, good], activePath: bad }
    })
  )
  const run = await launchApp({ userData: profile, args: [bad, good] })
  let restarted: LaunchedApp | undefined
  try {
    // Recovery приостанавливает appReady: stub установлен до обработки cold argv.
    await captureErrors(run)
    const dialog = run.page.getByRole('dialog')
    await expect(dialog).toBeVisible()
    await expect(dialog.getByRole('button', { name: 'Восстановить', exact: true })).toHaveCount(3)
    for (const button of await dialog.getByRole('button', { name: 'Восстановить', exact: true }).all())
      await expect(button).toBeDisabled()
    for (const { file } of snapshots) {
      const location = dialog.locator('code').filter({ hasText: file })
      await expect(location).toHaveText(file)
      await expect(location).toHaveCSS('user-select', 'text')
    }
    await expect(dialog).toContainText('Полный исходный текст')
    await run.page.keyboard.press('Escape')
    await expect.poll(() => errorCount(run)).toBe(1)
    expect((await state(run.page)).tabs.filter((tab) => tab.path).map((tab) => tab.path)).toEqual([good])
    expect((await run.page.evaluate(() => window.api.app.getSettings())).recentFiles).toEqual([good])
    for (const { file, bytes } of snapshots) expect(await fs.readFile(file, 'utf8')).toBe(bytes)
    await run.close({ keepProfile: true })
    restarted = await launchApp({ userData: profile })
    await expect(restarted.page.getByRole('dialog')).toBeVisible()
    for (const { file, bytes } of snapshots) expect(await fs.readFile(file, 'utf8')).toBe(bytes)
    expect(await fs.readFile(bad, 'utf8')).toBe(raw)
  } finally {
    await restarted?.close()
    await run.close()
    await fs.rm(files, { recursive: true, force: true })
  }
})
