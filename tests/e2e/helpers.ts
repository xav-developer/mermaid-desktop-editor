import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { test } from '@playwright/test'
import { execFileSync } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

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

export async function launchApp(options: LaunchOptions = {}): Promise<LaunchedApp> {
  const userData = options.userData ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'mde-e2e-user-')))
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-e2e-files-'))
  const env = launchEnvironment(userData, workDir, options.env)

  const app = await electron.launch({
    args: [path.resolve(process.cwd(), 'out/main/index.js'), ...(options.args ?? [])],
    env
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  await page.waitForFunction(() => Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__))

  const pid = app.process().pid
  if (pid) {
    let title = 'unknown'
    try {
      title = test.info().title
    } catch {
      /* вне теста */
    }
    liveLaunches.set(pid, title)
  }

  return {
    app,
    page,
    userData,
    workDir,
    close: async (closeOptions = {}) => {
      // Диалог несохранённых изменений блокирует штатный quit, из-за чего позже
      // приходится убивать процесс и остаётся полусокет. destroy() закрывает окна
      // без beforeunload.
      await Promise.race([
        app
          .evaluate(({ BrowserWindow }) => {
            for (const win of BrowserWindow.getAllWindows()) win.destroy()
          })
          .catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 3_000))
      ])
      const closed = app.close().catch(() => undefined)
      let timer: NodeJS.Timeout | undefined
      const settled = await Promise.race([
        closed.then(() => true),
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), 30_000)
        })
      ])
      clearTimeout(timer)
      if (settled) closeStats.graceful++
      else {
        closeStats.killed++
        closeStats.killedTitles.push((pid && liveLaunches.get(pid)) || 'unknown')
        // app.exit() завершает Electron сразу, минуя диалоги. В отличие от SIGKILL,
        // процесс выходит штатно, и Playwright успевает закрыть сокет инспектора.
        await Promise.race([
          app
            .evaluate(({ app }) => app.exit(0))
            .then(() => closed)
            .catch(() => undefined),
          new Promise((resolve) => setTimeout(resolve, 10_000))
        ])
      }
      try {
        app.process().kill('SIGKILL')
      } catch {
        /* уже завершён */
      }
      // Дать Playwright закрыть соединение с Electron: иначе на Windows остаются
      // открытые сокеты, и воркер не завершается (Worker teardown timeout).
      await Promise.race([closed, new Promise((resolve) => setTimeout(resolve, 5_000))])
      // Первый close мог зависнуть на уже убитом процессе; повторный вызов
      // освобождает соединение.
      await Promise.race([
        app.close().catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 10_000))
      ])
      if (pid) liveLaunches.delete(pid)
      if (!closeOptions.keepFiles) {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined)
      }
      if (!closeOptions.keepProfile) {
        await fs.rm(userData, { recursive: true, force: true }).catch(() => undefined)
      }
    }
  }
}

/** Штатный Quit с проверкой выхода процесса, без fallback на SIGKILL. */
export async function quitApp(launched: LaunchedApp): Promise<void> {
  const proc = launched.app.process()
  const exited = new Promise<void>((resolve, reject) => {
    proc.once('exit', (code, signal) => {
      if (code === 0 && signal === null) resolve()
      else reject(new Error(`Приложение завершилось: code=${code}, signal=${signal}`))
    })
  })
  await Promise.all([launched.app.close(), exited])
  const pid = proc.pid
  if (pid) liveLaunches.delete(pid)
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
  const killTree = (): void => {
    try {
      if (process.platform === 'win32' && pid) {
        execFileSync('taskkill', ['/PID', String(pid), '/T', '/F'], { stdio: 'ignore' })
      } else {
        proc.kill('SIGKILL')
      }
    } catch {
      /* процесс уже завершён */
    }
  }

  killTree()
  const started = Date.now()
  while (alive() && Date.now() - started < 8000) {
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  if (alive()) killTree()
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
