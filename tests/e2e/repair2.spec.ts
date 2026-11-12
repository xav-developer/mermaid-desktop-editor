import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { launchApp, activeTab, state } from './helpers'
import { defaultBlockView } from '../../src/shared/documentView'
import { preserveClipboard, restoreClipboard } from './nativeClipboard'

type Run = Awaited<ReturnType<typeof launchApp>>
const raw = '```mermaid\nflowchart TD\n A-->B\n```\n'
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
async function holdHashes(run: Run, reload = false) {
  const setup = () => {
    const digest = crypto.subtle.digest.bind(crypto.subtle)
    const pending: Array<() => Promise<void>> = []
    crypto.subtle.digest = (algorithm, data) =>
      new Promise((resolve) => {
        pending.push(async () => resolve(await digest(algorithm, data)))
      })
    Object.assign(window, { __hashes: pending, __digest: digest })
  }
  if (reload) await run.page.addInitScript(setup)
  else await run.page.evaluate(setup)
}
async function releaseHash(run: Run) {
  await run.page.evaluate(async () => {
    const saved = window as unknown as {
      __hashes: Array<() => Promise<void>>
      __digest: typeof crypto.subtle.digest
    }
    const pending = saved.__hashes
    crypto.subtle.digest = saved.__digest
    for (const release of pending.splice(0)) await release()
  })
}
const hashes = (run: Run) =>
  run.page.evaluate(() => (window as unknown as { __hashes: unknown[] }).__hashes.length)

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
  test(`repair2: canceled native Redo через ${redo}, затем Undo отменяет именно Z без новой structure`, async () => {
    const run = await launchApp()
    try {
      const file = path.join(run.workDir, 'branch.md')
      await fs.writeFile(file, raw)
      await open(run, file)
      await run.page.getByRole('button', { name: 'Дублировать блок', exact: true }).click()
      await run.page.locator('.cm-content').fill('flowchart TD\n A-->Y')
      await menu(run, 'CmdOrCtrl+Z', 'edit.undo')
      await expect.poll(async () => (await activeTab(run.page)).content).toBe(raw + raw)
      await run.page.locator('.pane--editor select').selectOption('0')
      await run.page.locator('.cm-content').fill('flowchart TD\n A-->Z')
      const z = (await activeTab(run.page)).content
      await run.page.locator('.pane--editor select').selectOption('1')
      await expect(run.page.locator('.cm-content')).toContainText('A-->B')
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
      await expect.poll(async () => (await activeTab(run.page)).content).toBe(raw + raw)
      await menu(run, 'CmdOrCtrl+Shift+Z', 'edit.redo')
      await expect.poll(async () => (await activeTab(run.page)).content).toBe(z)
    } finally {
      await run.close()
    }
  })
}

test('repair2: session hash + OpenRecent/OpenDialog/OS request создают одну вкладку с живым Main record', async () => {
  const run = await launchApp()
  try {
    const file = path.join(run.workDir, 'admission.md')
    await fs.writeFile(file, raw)
    await open(run, file)
    await expect
      .poll(async () =>
        (await run.page.evaluate(() => window.api.app.getSession())).views?.some(
          (entry) => entry.path === file
        )
      )
      .toBe(true)
    await holdHashes(run, true)
    await run.page.reload()
    await expect.poll(() => hashes(run)).toBe(1)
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
    await releaseHash(run)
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
    await releaseHash(run).catch(() => undefined)
    await run.close()
  }
})

for (const choice of ['cancel', 'discard', 'save'] as const) {
  test(`repair2: delayed recovery hash не публикует clean tab; Close ${choice} сохраняет lifecycle`, async () => {
    const run = await launchApp({ env: { MDE_E2E_CONFIRM: choice } })
    try {
      const docId = randomUUID(),
        recovery = path.join(run.userData, 'recovery', `${docId}.json`)
      const view = {
        ...defaultBlockView(),
        blockIndex: 0,
        blocks: {
          version: 1,
          sourceHash: createHash('sha256').update(raw).digest('hex'),
          sourceBytes: Buffer.byteLength(raw),
          blockCount: 1,
          entries: []
        }
      }
      await fs.mkdir(path.dirname(recovery), { recursive: true })
      await fs.writeFile(
        recovery,
        JSON.stringify({
          docId,
          path: path.join(run.workDir, 'restore.md'),
          displayName: 'restore.md',
          content: raw,
          format: 'markdown',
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
      if (choice === 'cancel') {
        const original = await fs.readFile(recovery, 'utf8')
        await run.page.evaluate(() => {
          const digest = crypto.subtle.digest.bind(crypto.subtle)
          crypto.subtle.digest = async () => {
            crypto.subtle.digest = digest
            throw new Error('repair2: aborted recovery hash')
          }
        })
        await run.page.getByRole('button', { name: 'Восстановить', exact: true }).click()
        await expect(
          run.page.getByText(
            'Не удалось записать recovery. Сохраните файл вручную; последняя копия не удалена.',
            { exact: true }
          )
        ).toBeVisible()
        await expect(run.page.getByRole('button', { name: 'Восстановить', exact: true })).toBeVisible()
        expect(await fs.readFile(recovery, 'utf8')).toBe(original)
        expect((await state(run.page)).tabs.some((tab) => tab.displayName === 'restore.md')).toBe(false)
      }
      await holdHashes(run)
      await run.page.getByRole('button', { name: 'Восстановить', exact: true }).click()
      await expect.poll(() => hashes(run)).toBe(1)
      expect((await state(run.page)).tabs.some((tab) => tab.displayName === 'restore.md')).toBe(false)
      await menu(run, 'CmdOrCtrl+W', 'file.closeTab')
      expect(JSON.parse(await fs.readFile(recovery, 'utf8')).content).toBe(raw)
      await releaseHash(run)
      await expect
        .poll(async () =>
          (await state(run.page)).tabs.some(
            (tab) => tab.displayName === 'restore.md' && tab.saveState === 'dirty'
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
          expect(await fs.readFile(path.join(run.workDir, 'restore.md'), 'utf8')).toBe(raw)
        expect(await fs.readdir(path.dirname(recovery))).toEqual([])
      }
    } finally {
      await releaseHash(run).catch(() => undefined)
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

test('repair2: длинный basename экспортируется через UI; invalid start не выглядит отменой', async () => {
  const run = await launchApp()
  try {
    const file = path.join(run.workDir, 'a'.repeat(121) + '.md')
    await fs.writeFile(file, raw + raw)
    await open(run, file)
    await run.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, run.workDir)
    await run.page.getByRole('button', { name: 'Экспорт блоков', exact: true }).click()
    await run.page.getByRole('button', { name: 'Экспортировать', exact: true }).click()
    await expect(run.page.getByText(/2: Записано/)).toBeVisible()
    const exported = (await fs.readdir(run.workDir)).filter((file) => file.endsWith('.svg'))
    expect(exported).toHaveLength(2)
    expect(new Set(exported).size).toBe(2)
    for (const file of exported) {
      expect(Buffer.byteLength(file)).toBeLessThanOrEqual(120)
      expect(await fs.readFile(path.join(run.workDir, file), 'utf8')).toContain('<svg')
    }
    await run.page.getByRole('button', { name: 'Отмена', exact: true }).click()
    await run.page.getByRole('button', { name: 'Экспорт блоков', exact: true }).click()
    expect(
      await run.page.evaluate(async () => {
        try {
          await window.api.export.batchStart({ name: '../invalid', format: 'svg', overwrite: false })
          return false
        } catch {
          return true
        }
      })
    ).toBe(true)
    const tokens = await run.page.evaluate(async () => {
      const tokens: string[] = []
      for (let i = 0; i < 4; i++)
        tokens.push(
          (await window.api.export.batchStart({ name: 'valid.md', format: 'svg', overwrite: false }))!
        )
      return tokens
    })
    await run.page.getByRole('button', { name: 'Экспортировать', exact: true }).click()
    await expect(run.page.getByText('Не удалось записать файл экспорта.', { exact: true })).toBeVisible()
    await run.page.evaluate(async (tokens) => {
      for (const token of tokens) await window.api.export.batchEnd(token)
    }, tokens)
  } finally {
    await run.close()
  }
})
