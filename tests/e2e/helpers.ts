import { _electron as electron, type ElectronApplication, type Page } from 'playwright'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export interface LaunchOptions {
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

export async function launchApp(options: LaunchOptions = {}): Promise<LaunchedApp> {
  const userData = options.userData ?? (await fs.mkdtemp(path.join(os.tmpdir(), 'mde-e2e-user-')))
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-e2e-files-'))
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
    ...options.env
  })

  const app = await electron.launch({
    args: [path.resolve(process.cwd(), 'out/main/index.js')],
    env
  })
  const page = await app.firstWindow()
  await page.waitForSelector('.app')
  await page.waitForFunction(() => Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__))

  return {
    app,
    page,
    userData,
    workDir,
    close: async (closeOptions = {}) => {
      await Promise.race([
        app.close().catch(() => undefined),
        new Promise((resolve) => setTimeout(resolve, 10_000))
      ])
      try {
        app.process().kill('SIGKILL')
      } catch {
        /* уже завершён */
      }
      if (!closeOptions.keepFiles) {
        await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined)
      }
      if (!closeOptions.keepProfile) {
        await fs.rm(userData, { recursive: true, force: true }).catch(() => undefined)
      }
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
