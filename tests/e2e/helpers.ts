import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { expect, test } from '@playwright/test'
import { execFileSync, type ChildProcess } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const quitCompleted = new WeakSet<ElectronApplication>()

// Диагностика утечки соединений: приложения, для которых close ещё не вызывался,
// и статистика: штатное завершение против SIGKILL.
const liveLaunches = new Map<number, string>()
const closeStats: { graceful: number; killed: number; killedTitles: string[] } = {
  graceful: 0,
  killed: 0,
  killedTitles: []
}

export function pendingLaunches(): string[] {
  return [...liveLaunches.values()]
}

export function closeCounters(): { graceful: number; killed: number; killedTitles: string[] } {
  return { ...closeStats }
}

export interface LaunchOptions {
  args?: string[]
  env?: Record<string, string>
  userData?: string
}

export interface LaunchedApp {
  app: ElectronApplication
  page: Page
  userData: string
  workDir: string
  close: (options?: { keepProfile?: boolean; keepFiles?: boolean }) => Promise<void>
}

export function launchEnvironment(
  userData: string,
  workDir: string,
  overrides: Record<string, string> = {}
): Record<string, string> {
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined) env[key] = value
  }
  Object.assign(env, {
    MDE_USER_DATA: userData,
    MDE_E2E: '1',
    MDE_E2E_SAVE_DIR: workDir,
    // Chromium sandbox недоступен в ряде контейнеров/CI; в релизе sandbox включён всегда.
    MDE_E2E_NO_SANDBOX: '1',
    // Без этого native-диалог «несохранённые изменения» заблокирует app.close().
    MDE_E2E_CONFIRM: 'discard',
    ...overrides
  })
  // Playwright удаляет NODE_OPTIONS; настоящий второй процесс должен иметь те же условия.
  delete env['NODE_OPTIONS']
  return env
}

function killAppTree(proc: ChildProcess): void {
  if (proc.exitCode !== null || proc.signalCode !== null) return
  try {
    // На Windows Playwright запускает Electron через cmd.exe. Завершаем и дочерние процессы.
    if (process.platform === 'win32' && proc.pid) {
      execFileSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { stdio: 'ignore' })
    } else {
      proc.kill('SIGKILL')
    }
  } catch {
    /* процесс уже завершён */
  }
}

async function withTimeout<T>(operation: Promise<T>, ms: number): Promise<T> {
  let timer: NodeJS.Timeout | undefined
  try {
    return await Promise.race([
      operation,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`Приложение не завершилось за ${ms} мс`)), ms)
      })
    ])
  } finally {
    clearTimeout(timer)
  }
}

function forceClose(proc: ChildProcess): void {
  closeStats.killed++
  closeStats.killedTitles.push((proc.pid && liveLaunches.get(proc.pid)) || 'unknown')
  killAppTree(proc)
}

export async function waitForMainWindow(app: ElectronApplication): Promise<Page> {
  await app.firstWindow()
  const mainPages = () => app.windows().filter((page) => page.url().endsWith('/index.html'))
  await expect.poll(() => mainPages().length, { intervals: [20, 50, 100] }).toBe(1)
  const page = mainPages()[0]!
  await page.waitForSelector('.app')
  // DOM доступен ещё до ready-to-show, когда нативное окно скрыто.
  const win = await app.browserWindow(page)
  try {
    await expect.poll(() => win.evaluate((window: Electron.BrowserWindow) => window.isVisible())).toBe(true)
  } finally {
    await win.dispose()
  }
  return page
}

export async function launchApp(options: LaunchOptions = {}): Promise<LaunchedApp> {
  const userData = options.userData ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'mde-e2e-user-')))
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-e2e-files-'))
  const env = launchEnvironment(userData, workDir, options.env)

  const app = await electron.launch({
    args: [path.resolve(process.cwd(), 'out/main/index.js'), ...(options.args ?? [])],
    env
  })
  const page = await waitForMainWindow(app)
  await page.waitForFunction(() => Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__))

  const proc = app.process()
  const pid = proc.pid
  if (pid) {
    let title = 'unknown'
    try {
      title = test.info().title
    } catch {
      /* вне теста */
    }
    liveLaunches.set(pid, title)
  }

  async function closeForCleanup(): Promise<void> {
    // После проверки отмены следующий Quit должен закрыть тестовый профиль.
    if (env['MDE_E2E_CONFIRM'] === 'cancel' && !page.isClosed()) {
      await app
        .evaluate(() => {
          process.env['MDE_E2E_CONFIRM'] = 'discard'
        })
        .catch(() => undefined)
    }
    const closed = app.close()
    const settled = await withTimeout(closed, 30_000).then(
      () => true,
      () => false
    )
    if (settled || proc.exitCode !== null || proc.signalCode !== null) closeStats.graceful++
    else {
      forceClose(proc)
      await withTimeout(closed, 5_000).catch(() => undefined)
    }
    if (pid) liveLaunches.delete(pid)
  }

  return {
    app,
    page,
    userData,
    workDir,
    close: async (closeOptions = {}) => {
      // После строгого Quit остаётся только удалить файлы и профиль.
      if (!quitCompleted.has(app)) await closeForCleanup()
      if (!closeOptions.keepFiles) {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined)
      }
      if (!closeOptions.keepProfile) {
        await fs.rm(userData, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }
}

/** SIGKILL допустим только для очистки: продолжать сценарий после него нельзя. */
export async function quitApp(launched: LaunchedApp): Promise<void> {
  const { app } = launched
  const proc = app.process()
  if (proc.exitCode !== null || proc.signalCode !== null) {
    throw new Error(`Приложение завершилось до Quit: code=${proc.exitCode}, signal=${proc.signalCode}`)
  }
  let onExit: (code: number | null, signal: NodeJS.Signals | null) => void
  const exited = new Promise<void>((resolve, reject) => {
    onExit = (code, signal) => {
      if (code === 0 && signal === null) resolve()
      else reject(new Error(`Приложение завершилось: code=${code}, signal=${signal}`))
    }
    proc.once('exit', onExit)
  })
  let crashed = false
  const onCrash = () => {
    crashed = true
  }
  launched.page.once('crash', onCrash)
  const closed = app.close()
  try {
    await withTimeout(Promise.all([closed, exited]), 30_000)
    if (crashed) throw new Error('Сбой главного renderer во время Quit')
    closeStats.graceful++
  } catch (error) {
    if (proc.exitCode === null && proc.signalCode === null) forceClose(proc)
    await withTimeout(Promise.allSettled([closed, exited]), 5_000).catch(() => undefined)
    throw error
  } finally {
    launched.page.off('crash', onCrash)
    proc.off('exit', onExit!)
    if (proc.exitCode !== null || proc.signalCode !== null) {
      quitCompleted.add(app)
      if (proc.pid) liveLaunches.delete(proc.pid)
    }
  }
}

export interface TabState {
  docId: string
  path: string | null
  displayName: string
  content: string
  saveState: string
  diskState: string
  eol: string
  bom: boolean
  cursor: { line: number; column: number }
  render: {
    kind: string
    diagramType: string | null
    svgLength: number
    width: number
    height: number
    ms: number
    error: { message: string; line?: number } | null
  }
}

export interface AppState {
  activeId: string | null
  tabs: TabState[]
}

interface TestApi {
  getState: () => AppState
  getActiveId: () => string | null
  setContent: (docId: string, content: string) => void
  openPath: (path: string) => Promise<TabState | null>
  save: () => Promise<boolean>
  saveAs: () => Promise<boolean>
  closeAll: () => Promise<boolean>
  activate: (docId: string) => void
  waitForRender: (timeoutMs?: number) => Promise<string>
}

/** Жёстко завершает приложение (имитация аварийного завершения) и ждёт выхода процесса. */
export async function crashApp(launched: LaunchedApp): Promise<void> {
  const proc = launched.app.process()
  const pid = proc.pid
  const alive = (): boolean => {
    if (!pid) return false
    try {
      process.kill(pid, 0)
      return true
    } catch {
      return false
    }
  }
  killAppTree(proc)
  const started = Date.now()
  while (alive() && Date.now() - started < 8000) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (alive()) killAppTree(proc)
  await new Promise((resolve) => setTimeout(resolve, 300))
  if (alive()) throw new Error('Не удалось завершить процесс приложения')
  // Процесс убит принудительно, поэтому Playwright не получил штатного выхода.
  // Без явного close соединение инспектора остаётся открытым, и на Windows воркер
  // не завершается (Worker teardown timeout).
  await Promise.race([
    launched.app.close().catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 10_000))
  ])
  if (pid) liveLaunches.delete(pid)
}

export async function state(page: Page): Promise<AppState> {
  return page.evaluate(() => (window as unknown as { __MDE_TEST__: TestApi }).__MDE_TEST__.getState())
}

export async function activeTab(page: Page): Promise<TabState> {
  const current = await state(page)
  const tab = current.tabs.find((item) => item.docId === current.activeId)
  if (!tab) throw new Error('No active tab')
  return tab
}

export async function waitForRender(page: Page): Promise<string> {
  return page.evaluate(() => (window as unknown as { __MDE_TEST__: TestApi }).__MDE_TEST__.waitForRender())
}

export async function setContent(page: Page, content: string): Promise<void> {
  const current = await state(page)
  if (!current.activeId) throw new Error('No active doc')
  await page.evaluate(
    ({ docId, text }) =>
      (window as unknown as { __MDE_TEST__: TestApi }).__MDE_TEST__.setContent(docId, text),
    { docId: current.activeId, text: content }
  )
}
