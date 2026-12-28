import { expect, test } from '@playwright/test'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, setContent, state, waitForMainWindow, waitForRender } from './helpers'

const exec = promisify(execFile)
const windows = process.platform === 'win32'
type Run = Awaited<ReturnType<typeof launchApp>>
type ProcessIdentity = { pid: number; parent: number; start: string }

async function windowsProcesses(): Promise<ProcessIdentity[]> {
  // Только числовые поля. У защищённых процессов CreationDate может отсутствовать.
  const command = `
    $ErrorActionPreference = 'Stop'
    $rows = Get-CimInstance -ClassName Win32_Process -Property ProcessId,ParentProcessId,CreationDate
    foreach ($row in $rows) {
      $start = if ($null -eq $row.CreationDate) { '?' } else { $row.CreationDate.ToUniversalTime().Ticks }
      '{0} {1} {2}' -f $row.ProcessId, $row.ParentProcessId, $start
    }
  `
  const { stdout } = await exec(
    path.join(process.env['SystemRoot']!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', command],
    { windowsHide: true, timeout: 10000 }
  )
  const rows = stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => {
      const match = line.match(/^(\d+) (\d+) ([1-9]\d*|\?)$/)
      if (!match) throw new Error(`Не удалось разобрать Win32_Process: ${line}`)
      return { pid: Number(match[1]), parent: Number(match[2]), start: match[3]! }
    })
  if (!rows.some((item) => item.pid === process.pid && item.start !== '?'))
    throw new Error('Неполный снимок Win32_Process: не найден процесс теста')
  return rows
}

async function processes(): Promise<ProcessIdentity[]> {
  if (windows) return windowsProcesses()
  const { stdout } = await exec('ps', ['-axo', 'pid=,ppid=,lstart='])
  return stdout
    .trim()
    .split('\n')
    .map((line) => {
      const match = line.trim().match(/^(\d+)\s+(\d+)\s+(.+)$/)
      if (!match) throw new Error(`Не удалось разобрать ps: ${line}`)
      return { pid: Number(match[1]), parent: Number(match[2]), start: match[3]! }
    })
}

/** Snapshot до действия + новые descendants до выхода; harness cleanup не участвует в oracle. */
async function observeExit(run: Run, action: () => Promise<unknown>): Promise<void> {
  const proc = run.app.process()
  const identities = new Map<number, string>()
  let previous = new Map<number, string>()
  const collect = async (): Promise<ProcessIdentity[]> => {
    const current = await processes()
    if (!identities.size) {
      const root = current.find((item) => item.pid === proc.pid)
      if (!root) throw new Error(`В снимке нет корневого процесса PID ${proc.pid}`)
      identities.set(root.pid, root.start)
    }
    const owned = new Map<number, string>()
    for (const { pid, start } of current) {
      if (!identities.has(pid)) continue
      if (start === '?') throw new Error(`Недоступно время создания PID ${pid}`)
      if (identities.get(pid) === start) owned.set(pid, start)
      previous.delete(pid)
    }
    for (let changed = true; changed;) {
      changed = false
      for (const item of current) {
        // Windows сохраняет PPID после выхода родителя между снимками. Не следуем за переиспользованным PID.
        const parent = owned.get(item.parent) ?? previous.get(item.parent)
        if (!parent || owned.has(item.pid)) continue
        if (item.start === '?') throw new Error(`Недоступно время создания потомка PID ${item.pid}`)
        if (windows && BigInt(item.start) < BigInt(parent)) continue
        owned.set(item.pid, item.start)
        changed = true
      }
    }
    if (windows) previous = owned
    for (const [pid, start] of owned) identities.set(pid, start)
    return current.filter((item) => owned.get(item.pid) === item.start)
  }
  const initial = await collect()
  expect(identities.size).toBeGreaterThan(1)
  if (windows) {
    // Корнем Playwright может быть cmd.exe: проверяем именно main Electron и его потомков.
    const mainPid = await run.app.evaluate(() => process.pid)
    expect(identities.has(mainPid)).toBe(true)
    expect(initial.some((item) => item.parent === mainPid)).toBe(true)
  }
  let sampling = Promise.resolve()
  // Запуск PowerShell дороже интервала ps: на Windows опрашиваем последовательно, без очереди таймеров.
  const timer = windows
    ? undefined
    : setInterval(() => {
        sampling = sampling.then(async () => {
          await collect()
        })
      }, 50)
  try {
    await action()
    await expect
      .poll(
        async () => {
          if (windows && proc.exitCode === null) await collect()
          return proc.exitCode
        },
        { timeout: 20000 }
      )
      .toBe(0)
    expect(proc.signalCode).toBeNull()
    await expect.poll(collect, { timeout: 15000 }).toEqual([])
  } finally {
    clearInterval(timer)
    await sampling
  }
}

async function requestQuit(run: Run, closeWindow = false): Promise<void> {
  // Ответ evaluate приходит до выхода; app.close()/SIGKILL не вызываются.
  await run.app.evaluate(({ app, BrowserWindow }, closeWindow) => {
    setTimeout(() => {
      if (closeWindow)
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().endsWith('/index.html'))!
          .close()
      else app.quit()
    }, 20)
  }, closeWindow)
}

async function openExplorer(run: Run): Promise<string> {
  const folder = path.join(run.workDir, 'explorer')
  await fs.mkdir(folder)
  await fs.writeFile(path.join(folder, 'before.mmd'), '')
  await run.app.evaluate(({ BrowserWindow }, folder) => {
    process.env['MDE_E2E_OPEN_FOLDER'] = folder
    BrowserWindow.getAllWindows()
      .find((win) => win.webContents.getURL().endsWith('/index.html'))!
      .webContents.send('menu:command', { command: 'file.openFolder' })
  }, folder)
  await expect(run.page.locator('[data-path="before.mmd"]')).toBeVisible()
  return folder
}

test.describe('штатный выход main + descendants (PID + start time)', () => {
  for (const decision of ['save', 'discard'] as const) {
    test(`${decision}: Quit/крестик со служебным окном завершается без forced cleanup`, async () => {
      const run = await launchApp({ env: { MDE_E2E_CONFIRM: decision } })
      try {
        await openExplorer(run)
        await setContent(run.page, 'flowchart TD\n A-->B')
        expect(await waitForRender(run.page)).toBe('ok')
        await run.app.evaluate(({ BrowserWindow }) => {
          const service = new BrowserWindow({ show: false, webPreferences: { sandbox: true } })
          void service.loadURL('about:blank')
        })
        await observeExit(run, () => requestQuit(run, process.platform !== 'darwin'))
        const files = await fs.readdir(run.workDir)
        if (decision === 'save') {
          const saved = files.find((name) => name.endsWith('.mmd'))!
          expect(await fs.readFile(path.join(run.workDir, saved), 'utf8')).toContain('A-->B')
        } else expect(files.filter((name) => name.endsWith('.mmd'))).toEqual([])
        const settings = JSON.parse(await fs.readFile(path.join(run.userData, 'settings.json'), 'utf8'))
        expect(settings).not.toHaveProperty('export')
      } finally {
        await run.close()
      }
    })
  }

  test('Cancel и repeated Quit не обходят confirmation; следующий Quit завершает процесс', async () => {
    const run = await launchApp({ env: { MDE_E2E_CONFIRM: 'cancel' } })
    try {
      const folder = await openExplorer(run)
      await setContent(run.page, 'flowchart TD\n A-->B')
      expect(await waitForRender(run.page)).toBe('ok')
      await run.app.evaluate(({ app }) => {
        app.quit()
        app.quit()
      })
      await expect(run.page.locator('.cm-content')).toContainText('A-->B')
      expect(run.app.process().exitCode).toBeNull()
      await fs.writeFile(path.join(folder, 'after-cancel.mmd'), '')
      await expect(run.page.locator('[data-path="after-cancel.mmd"]')).toBeVisible()
      await run.app.evaluate(() => {
        process.env['MDE_E2E_CONFIRM'] = 'discard'
      })
      await observeExit(run, () => requestQuit(run))
    } finally {
      await run.close()
    }
  })

  test('Quit во время render и batch сохраняет готовый файл и следующую цель', async () => {
    const run = await launchApp()
    try {
      await setContent(run.page, 'flowchart TD\n A-->B')
      expect(await waitForRender(run.page)).toBe('ok')
      await run.app.evaluate(({ dialog }, folder) => {
        dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
      }, run.workDir)
      const token = await run.page.evaluate(() =>
        window.api.export.batchStart({ name: 'closing', overwrite: true })
      )
      expect(
        await run.page.evaluate((token) => window.api.export.batchWrite(token!, 1, { svg: '<svg/>' }), token)
      ).toMatchObject({ ok: true })
      const second = path.join(run.workDir, 'closing-block-002.svg')
      await fs.writeFile(second, 'old target')
      await run.app.evaluate(({ dialog }) => {
        process.env['MDE_E2E'] = '0'
        dialog.showMessageBox = (...args: unknown[]) => {
          const options = args.at(-1) as { message: string }
          if (options.message.endsWith('closing-block-002.svg')) {
            ;(globalThis as unknown as { __exportWaiting: boolean }).__exportWaiting = true
            return new Promise(() => {})
          }
          return Promise.resolve({ response: 1, checkboxChecked: false })
        }
      })
      await run.page.evaluate((token) => {
        void window.api.export.batchWrite(token!, 2, { svg: '<svg/>' })
        void window.api.render.run({
          code: 'flowchart TD\n' + Array.from({ length: 400 }, (_, i) => `A${i}-->A${i + 1}`).join('\n'),
          theme: 'light',
          language: 'ru',
          kind: 'export'
        })
      }, token)
      await expect
        .poll(() =>
          run.app.evaluate(() => (globalThis as unknown as { __exportWaiting?: boolean }).__exportWaiting)
        )
        .toBe(true)
      await observeExit(run, () => requestQuit(run, process.platform !== 'darwin'))
      expect(await fs.readFile(path.join(run.workDir, 'closing-block-001.svg'), 'utf8')).toBe('<svg/>')
      expect(await fs.readFile(second, 'utf8')).toBe('old target')
    } finally {
      await run.close()
    }
  })

  test('macOS: настоящий fallback → session restore сохраняет recovery и watcher change/unlink', async () => {
    test.skip(process.platform !== 'darwin', 'Специфично для macOS')
    const run = await launchApp()
    try {
      const dirty = 'flowchart TD\n Recovery-->Survives'
      await setContent(run.page, dirty)
      const dirtyId = (await state(run.page)).activeId!
      await expect
        .poll(() => run.page.evaluate((id) => window.api.recovery.read(id), dirtyId))
        .toMatchObject({ content: dirty })
      const file = path.join(run.workDir, 'fallback.mmd')
      await fs.writeFile(file, 'flowchart TD\n Before-->Close')
      await run.page.evaluate(
        (file) =>
          (
            window as unknown as { __MDE_TEST__: { openPath: (file: string) => Promise<unknown> } }
          ).__MDE_TEST__.openPath(file),
        file
      )
      const fileTab = async (page = run.page) => (await state(page)).tabs.find((tab) => tab.path === file)
      await fs.writeFile(file, 'flowchart TD\n BeforeFallback-->Watched')
      await expect.poll(async () => (await fileTab())?.content).toContain('BeforeFallback-->Watched')
      await expect
        .poll(() => run.page.evaluate(() => window.api.app.getSession()))
        .toMatchObject({
          openPaths: [file]
        })
      await run.app.evaluate(({ BrowserWindow, dialog }) => {
        const probe = globalThis as unknown as { fallbackCalls: number }
        probe.fallbackCalls = 0
        dialog.showMessageBoxSync = () => {
          probe.fallbackCalls++
          return 1
        }
        const win = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )!
        const send = win.webContents.send.bind(win.webContents)
        // Не меняем timer/destroy: только имитируем отсутствие ответа renderer.
        win.webContents.send = (channel, ...args) => {
          if (channel !== 'app:requestClose') send(channel, ...args)
        }
        win.close()
      })
      await expect.poll(() => run.page.isClosed(), { timeout: 15000 }).toBe(true)
      expect(
        await run.app.evaluate(() => (globalThis as unknown as { fallbackCalls: number }).fallbackCalls)
      ).toBe(1)
      expect(run.app.process().exitCode).toBeNull()
      await run.app.evaluate(({ app }) => app.emit('activate'))
      const page = await waitForMainWindow(run.app)
      await page.waitForFunction(() =>
        Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__)
      )
      await expect(page.getByRole('dialog')).toContainText('Восстановление')
      await page.locator('.dialog__close').click()
      await expect.poll(async () => (await fileTab(page))?.content).toContain('BeforeFallback-->Watched')
      expect(await page.evaluate((id) => window.api.recovery.read(id), dirtyId)).toMatchObject({
        content: dirty
      })
      await fs.writeFile(file, 'flowchart TD\n AfterReopen-->Watched')
      await expect.poll(async () => (await fileTab(page))?.content).toContain('AfterReopen-->Watched')
      await fs.unlink(file)
      await expect.poll(async () => (await fileTab(page))?.diskState).toBe('deleted')
      expect(await page.evaluate((id) => window.api.recovery.read(id), dirtyId)).toMatchObject({
        content: dirty
      })
      await observeExit(run, () => requestQuit(run))
    } finally {
      await run.close()
    }
  })

  test('macOS: close не завершает приложение, activate открывает окно, Quit завершает', async () => {
    test.skip(process.platform !== 'darwin', 'Специфично для macOS')
    const run = await launchApp()
    try {
      const folder = await openExplorer(run)
      await setContent(run.page, 'flowchart TD\n A-->B')
      expect(await waitForRender(run.page)).toBe('ok')
      await requestQuit(run, true)
      await expect.poll(() => run.page.isClosed()).toBe(true)
      expect(run.app.process().exitCode).toBeNull()
      await run.app.evaluate(({ app }) => app.emit('activate'))
      const page = await waitForMainWindow(run.app)
      await expect(page.locator('[data-path="before.mmd"]')).toBeVisible()
      await fs.writeFile(path.join(folder, 'after-reopen.mmd'), '')
      await expect(page.locator('[data-path="after-reopen.mmd"]')).toBeVisible()
      await observeExit(run, () => requestQuit(run))
    } finally {
      await run.close()
    }
  })

  test('Quit при активном lazy обходе закрывает watchers и все процессы до cleanup', async () => {
    const run = await launchApp()
    try {
      const folder = await openExplorer(run)
      for (let index = 0; index < 100; index++)
        await fs.mkdir(path.join(folder, `branch-${index}`, 'child'), { recursive: true })
      await expect(run.page.locator('[data-path="branch-99"]')).toBeVisible()
      await run.page.locator('.explorer__header').getByRole('button', { name: 'Развернуть ветку' }).click()
      await expect(
        run.page.locator('.explorer__header').getByRole('button', { name: 'Развернуть ветку' })
      ).toBeDisabled()
      await observeExit(run, () => requestQuit(run))
    } finally {
      await run.close()
    }
  })
})
