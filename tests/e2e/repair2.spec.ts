import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { launchApp, activeTab, state } from './helpers'
import { defaultBlockView } from '../../src/shared/documentView'
import { preserveClipboard, restoreClipboard } from './nativeClipboard'

type Run = Awaited<ReturnType<typeof launchApp>>
const raw = 'flowchart TD\n A-->B\n'
async function menu(run: Run, accelerator: string, command: string) {
  await run.page.evaluate((command) => {
    Object.assign(window, {
      __delivered: new Promise<void>((resolve) => {
        const off = window.api.app.onMenuCommand((event) => {
          if (event.command === command) {
            off()
            resolve()
          }
        })
      })
    })
  }, command)
  await run.app.evaluate(({ Menu, BrowserWindow }, accelerator) => {
    const item = Menu.getApplicationMenu()!
      .items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.accelerator === accelerator)!
    item.click(
      item,
      BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))!,
      { triggeredByAccelerator: true }
    )
  }, accelerator)
  await run.page.evaluate(() => (window as unknown as { __delivered: Promise<void> }).__delivered)
}
async function open(run: Run, file: string) {
  await run.page.evaluate(
    (file) =>
      (
        window as unknown as { __MDE_TEST__: { openPath: (file: string) => Promise<unknown> } }
      ).__MDE_TEST__.openPath(file),
    file
  )
}

test('repair2: Main menu click не означает завершённый Undo; delivery barrier сохраняет точный assertion', async () => {
  const run = await launchApp()
  try {
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->X')
    await run.app.evaluate(({ BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/index.html')
      )!.webContents
      const send = contents.send.bind(contents)
      contents.send = (channel, ...args) => {
        if (channel === 'menu:command' && args[0]?.command === 'edit.undo') {
          Object.assign(globalThis, {
            __deliverUndo: () => {
              contents.send = send
              send(channel, ...args)
            }
          })
        } else send(channel, ...args)
      }
    })
    const undo = menu(run, 'CmdOrCtrl+Z', 'edit.undo')
    await expect
      .poll(() =>
        run.app.evaluate(() => typeof (globalThis as unknown as { __deliverUndo?: unknown }).__deliverUndo)
      )
      .toBe('function')
    expect((await activeTab(run.page)).content).toContain('-->X')
    await run.app.evaluate(() => (globalThis as unknown as { __deliverUndo: () => void }).__deliverUndo())
    await undo
    expect((await activeTab(run.page)).content).toBe('')
  } finally {
    await run.close()
  }
})

for (const redo of ['menu', 'CtrlY', 'beforeinput'] as const) {
  test(`Mermaid: canceled native Redo через ${redo}, затем Undo отменяет именно Z`, async () => {
    const run = await launchApp()
    try {
      const file = path.join(run.workDir, 'branch.mmd')
      await fs.writeFile(file, raw)
      await open(run, file)
      await run.page.locator('.cm-content').fill('flowchart TD\n A-->Y')
      await menu(run, 'CmdOrCtrl+Z', 'edit.undo')
      await expect.poll(async () => (await activeTab(run.page)).content).toBe(raw)
      await run.page.locator('.cm-content').fill('flowchart TD\n A-->Z')
      const z = (await activeTab(run.page)).content
      if (redo === 'menu') await menu(run, 'CmdOrCtrl+Shift+Z', 'edit.redo')
      else if (redo === 'CtrlY') {
        await run.page.locator('.cm-content').focus()
        await run.page.keyboard.press('Control+y')
      } else
        await run.page
          .locator('.cm-content')
          .dispatchEvent('beforeinput', { inputType: 'historyRedo', bubbles: true, cancelable: true })
      expect((await activeTab(run.page)).content).toBe(z)
      await menu(run, 'CmdOrCtrl+Z', 'edit.undo')
      await expect.poll(async () => (await activeTab(run.page)).content).toBe(raw)
      await menu(run, 'CmdOrCtrl+Shift+Z', 'edit.redo')
      await expect.poll(async () => (await activeTab(run.page)).content).toBe(z)
    } finally {
      await run.close()
    }
  })
}

test('Mermaid: session + OpenRecent/OpenDialog/OS request создают одну вкладку с живым Main record', async () => {
  const run = await launchApp()
  try {
    const file = path.join(run.workDir, 'admission.mmd')
    await fs.writeFile(file, raw)
    await open(run, file)
    await expect
      .poll(async () =>
        (await run.page.evaluate(() => window.api.app.getSession())).views?.some(
          (entry) => entry.path === file
        )
      )
      .toBe(true)
    await run.page.reload()
    await run.page.waitForFunction(() =>
      Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__)
    )
    await run.app.evaluate(({ Menu, BrowserWindow }, file) => {
      const walk = (items: Electron.MenuItem[]): Electron.MenuItem[] =>
        items.flatMap((item) => [item, ...walk(item.submenu?.items ?? [])])
      const recent = walk(Menu.getApplicationMenu()!.items).find((item) => item.toolTip === file)!
      const win = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/index.html')
      )!
      recent.click(recent, win, { triggeredByAccelerator: true })
      process.env['MDE_E2E_OPEN_PATHS'] = JSON.stringify([file])
      const open = walk(Menu.getApplicationMenu()!.items).find((item) => item.accelerator === 'CmdOrCtrl+O')!
      open.click(open, win, { triggeredByAccelerator: true })
      win.webContents.send('app:openPaths', [file])
    }, file)
    await run.page.waitForFunction(() =>
      Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__)
    )
    await expect
      .poll(async () => (await state(run.page)).tabs.filter((tab) => tab.path === file).length)
      .toBe(1)
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->DIRTY')
    await open(run, file)
    expect((await activeTab(run.page)).content).toContain('DIRTY')
    await menu(run, 'CmdOrCtrl+S', 'file.save')
    await expect.poll(() => fs.readFile(file, 'utf8')).toContain('DIRTY')
    await menu(run, 'CmdOrCtrl+W', 'file.closeTab')
    await expect
      .poll(async () => (await state(run.page)).tabs.filter((tab) => tab.path === file).length)
      .toBe(0)
    await open(run, file)
    expect((await activeTab(run.page)).content).toContain('DIRTY')
  } finally {
    await run.close()
  }
})

for (const choice of ['cancel', 'discard', 'save'] as const) {
  test(`Mermaid: recovery write ACK предшествует публикации/drop; Close ${choice} сохраняет lifecycle`, async () => {
    const run = await launchApp({ env: { MDE_E2E_CONFIRM: choice } })
    try {
      const docId = randomUUID(),
        recovery = path.join(run.userData, 'recovery', `${docId}.json`)
      const view = defaultBlockView()
      await fs.mkdir(path.dirname(recovery), { recursive: true })
      await fs.writeFile(
        recovery,
        JSON.stringify({
          docId,
          path: path.join(run.workDir, 'restore.mmd'),
          displayName: 'restore.mmd',
          content: raw,
          format: 'mermaid',
          eol: 'lf',
          bom: false,
          baseHash: null,
          mtimeMs: null,
          savedAt: Date.now(),
          sequence: 1,
          size: Buffer.byteLength(raw),
          view
        })
      )
      await run.page.reload()
      await run.page.waitForFunction(() =>
        Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__)
      )
      await run.app.evaluate((_, directory) => {
        const fs = process.getBuiltinModule('node:fs')!
        const rename = fs.promises.rename
        fs.promises.rename = async (...args) => {
          if (String(args[1]).startsWith(directory)) {
            fs.promises.rename = rename
            await new Promise<void>((resolve) => Object.assign(globalThis, { __releaseRecovery: resolve }))
          }
          return rename(...args)
        }
      }, path.dirname(recovery))
      await run.page.getByRole('button', { name: 'Восстановить', exact: true }).click()
      await expect
        .poll(() =>
          run.app.evaluate(
            () => typeof (globalThis as unknown as { __releaseRecovery?: unknown }).__releaseRecovery
          )
        )
        .toBe('function')
      expect((await state(run.page)).tabs.some((tab) => tab.displayName === 'restore.mmd')).toBe(false)
      await menu(run, 'CmdOrCtrl+W', 'file.closeTab')
      expect(JSON.parse(await fs.readFile(recovery, 'utf8')).content).toBe(raw)
      await run.app.evaluate(() =>
        (globalThis as unknown as { __releaseRecovery: () => void }).__releaseRecovery()
      )
      await expect
        .poll(async () =>
          (await state(run.page)).tabs.some(
            (tab) => tab.displayName === 'restore.mmd' && tab.saveState === 'dirty'
          )
        )
        .toBe(true)
      const restored = await activeTab(run.page)
      await menu(run, 'CmdOrCtrl+W', 'file.closeTab')
      if (choice === 'cancel') {
        expect(
          await run.page.evaluate(() =>
            (
              window as unknown as { __MDE_TEST__: { closeAll: () => Promise<boolean> } }
            ).__MDE_TEST__.closeAll()
          )
        ).toBe(false)
        expect((await activeTab(run.page)).docId).toBe(restored.docId)
        expect((await activeTab(run.page)).saveState).toBe('dirty')
      } else {
        await expect
          .poll(async () => (await state(run.page)).tabs.some((tab) => tab.docId === restored.docId))
          .toBe(false)
        if (choice === 'save')
          expect(await fs.readFile(path.join(run.workDir, 'restore.mmd'), 'utf8')).toBe(raw)
        expect(await fs.readdir(path.dirname(recovery))).toEqual([])
      }
    } finally {
      await run.app
        .evaluate(() => (globalThis as unknown as { __releaseRecovery?: () => void }).__releaseRecovery?.())
        .catch(() => undefined)
      await run.close()
    }
  })
}

test('repair2: пустой clipboard сохраняется и восстанавливается без ClipboardItem({})', async () => {
  const run = await launchApp()
  try {
    // Не изменяем системный clipboard: воспроизводим native empty-item representation на boundary.
    await run.app.evaluate(({ clipboard }) => {
      clipboard.read = async () => [{ types: [] } as unknown as Electron.ClipboardItem]
      clipboard.write = async () => {
        throw new Error('Empty snapshot требует clear, не write([])')
      }
      clipboard.clear = () => {
        Object.assign(globalThis, { __restoredEmpty: true })
      }
    })
    await preserveClipboard(run.app)
    await restoreClipboard(run.app)
    expect(
      await run.app.evaluate(() => (globalThis as unknown as { __restoredEmpty: boolean }).__restoredEmpty)
    ).toBe(true)
  } finally {
    await run.close()
  }
})

test('batch IPC: длинный basename, invalid start и лимит jobs сохраняют контракт', async () => {
  const run = await launchApp()
  try {
    await run.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, run.workDir)
    await run.page.evaluate(async () => {
      const token = await window.api.export.batchStart({ name: 'a'.repeat(121) + '.mmd', overwrite: false })
      if (!token) throw new Error('Missing batch token')
      for (const index of [1, 2]) {
        const result = await window.api.export.batchWrite(token, index, {
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'
        })
        if (!result.ok) throw new Error('Export failed')
      }
      await window.api.export.batchEnd(token)
    })
    const exported = (await fs.readdir(run.workDir)).filter((file) => file.endsWith('.svg'))
    expect(exported).toHaveLength(2)
    expect(new Set(exported).size).toBe(2)
    for (const file of exported) {
      expect(Buffer.byteLength(file)).toBeLessThanOrEqual(120)
      expect(await fs.readFile(path.join(run.workDir, file), 'utf8')).toContain('<svg')
    }
    expect(
      await run.page.evaluate(async () => {
        try {
          await window.api.export.batchStart({ name: '../invalid', overwrite: false })
          return false
        } catch {
          return true
        }
      })
    ).toBe(true)
    const tokens = await run.page.evaluate(async () => {
      const tokens: string[] = []
      for (let i = 0; i < 4; i++)
        tokens.push((await window.api.export.batchStart({ name: 'valid.md', overwrite: false }))!)
      return tokens
    })
    await expect(
      run.page.evaluate(() => window.api.export.batchStart({ name: 'overflow.mmd', overwrite: false }))
    ).rejects.toThrow()
    await run.page.evaluate(async (tokens) => {
      for (const token of tokens) await window.api.export.batchEnd(token)
    }, tokens)
  } finally {
    await run.close()
  }
})
