import { BrowserWindow, ipcMain, session } from 'electron'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { APP_ORIGIN, RENDER_TIMEOUT_MS, MAX_SVG_BYTES } from '@shared/constants'
import { RENDER_IPC, type RenderRequest, type RenderOutcome } from '@shared/render'
import { validateContent } from '@shared/validators'
import { t } from '@shared/i18n'
import { trustedIpc } from '../ipc/trusted'
import type { AppContext } from '../ipc/context'
import { devServerUrl, installSessionSecurity, registerAppProtocol } from '../security'

interface Job {
  request: RenderRequest
  resolve: (outcome: RenderOutcome) => void
}

/** Один DOM host, latest-preview и ограниченная очередь export; таймер принадлежит Main. */
export class RenderHost {
  private win: BrowserWindow | null = null
  private current: Job | null = null
  private preview: Job | null = null
  private exports: Job[] = []
  private timer: NodeJS.Timeout | null = null
  private sequence = 0
  private lastKind: 'preview' | 'export' = 'export'
  private ready: Promise<void> | null = null
  private hostSession: Electron.Session | null = null

  constructor(private readonly ctx: AppContext) {
    const ipc = trustedIpc(ctx)
    ipc.handle(RENDER_IPC.run, (_event, raw: unknown) => {
      if (!ctx.canMutate(_event.sender)) return { kind: 'empty' }
      if (!raw || typeof raw !== 'object') throw new Error('Invalid render request')
      const request = raw as Partial<RenderRequest>
      if (
        !validateContent(request.code).ok ||
        (request.theme !== 'light' && request.theme !== 'dark') ||
        (request.language !== 'ru' && request.language !== 'en') ||
        (request.kind !== 'preview' && request.kind !== 'export')
      )
        throw new Error('Invalid render request')
      return this.enqueue({ ...request, id: ++this.sequence } as RenderRequest)
    })
    ipc.handle(RENDER_IPC.cancel, (_event, kind: unknown) => {
      if (kind !== 'preview' && kind !== 'export') return
      this.cancel(kind)
    })
    ipcMain.on(RENDER_IPC.result, (event, raw: unknown) => {
      const contents = this.win?.webContents
      if (
        !contents ||
        event.sender !== contents ||
        event.senderFrame !== contents.mainFrame ||
        !this.current ||
        !raw ||
        typeof raw !== 'object'
      )
        return
      const result = raw as { id?: unknown; outcome?: RenderOutcome }
      if (result.id !== this.current.request.id) return
      const outcome = result.outcome
      if (!outcome || (outcome.kind !== 'ok' && outcome.kind !== 'error')) return
      if (
        outcome.kind === 'ok' &&
        (typeof outcome.svg !== 'string' ||
          Buffer.byteLength(outcome.svg) > MAX_SVG_BYTES ||
          ![outcome.width, outcome.height, outcome.ms].every((n) => Number.isFinite(n) && n >= 0))
      ) {
        this.finish({ kind: 'error', message: t('renderResultTooLarge') }, true)
        return
      }
      if (outcome.kind === 'error' && (typeof outcome.message !== 'string' || outcome.message.length > 800))
        return
      this.finish(outcome)
    })
  }

  private enqueue(request: RenderRequest): Promise<RenderOutcome> {
    return new Promise((resolve) => {
      const job = { request, resolve }
      if (request.kind === 'preview') {
        this.cancel('preview')
        this.preview = job
      } else {
        if (this.exports.length >= 32) {
          resolve({ kind: 'error', message: t('renderQueueFull') })
          return
        }
        this.exports.push(job)
      }
      this.pump()
    })
  }

  cancel(kind: 'preview' | 'export'): void {
    if (kind === 'preview') {
      this.preview?.resolve({ kind: 'empty' })
      this.preview = null
    } else {
      for (const job of this.exports) job.resolve({ kind: 'empty' })
      this.exports = []
    }
    if (this.current?.request.kind === kind) this.finish({ kind: 'empty' }, true)
  }

  dispose(): void {
    // Не вызываем finish/cancel: их pump мог бы запустить следующую задачу.
    const jobs = [this.current, this.preview, ...this.exports]
    this.current = null
    this.preview = null
    this.exports = []
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    this.destroy()
    for (const job of jobs) job?.resolve({ kind: 'empty' })
  }

  private destroy(): void {
    const win = this.win
    this.win = null
    this.ready = null
    if (!win || win.isDestroyed()) return
    const pid = win.webContents.getOSProcessId()
    const uiPid = this.ctx.getWindow()?.webContents.getOSProcessId()
    // Не завершаем процесс физически без доказанного отделения от UI.
    if (pid > 0 && uiPid && pid !== uiPid) {
      try {
        process.kill(pid, 'SIGKILL')
      } catch {
        /* Процесс уже завершился. */
      }
    }
    win.destroy()
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready
    const dev = devServerUrl()
    if (!this.hostSession) {
      this.hostSession = session.fromPartition(`mde-render-${randomUUID()}`, { cache: false })
      registerAppProtocol(path.join(__dirname, '../renderer'), this.ctx.isDev, this.hostSession.protocol)
      installSessionSecurity(this.hostSession, {
        isDev: this.ctx.isDev,
        devServerUrl: dev,
        logger: this.ctx.logger
      })
    }
    const ses = this.hostSession
    const win = new BrowserWindow({
      show: false,
      webPreferences: {
        session: ses,
        preload: path.join(__dirname, '../preload/render.js'),
        sandbox: true,
        contextIsolation: true,
        nodeIntegration: false,
        backgroundThrottling: false,
        devTools: false
      }
    })
    win.setMenu(null)
    win.webContents.on('will-navigate', (event) => event.preventDefault())
    win.webContents.on('will-redirect', (event) => event.preventDefault())
    win.webContents.on('render-process-gone', () => {
      if (this.win === win) this.finish({ kind: 'error', message: t('renderHostUnavailable') }, true)
    })
    this.win = win
    this.ready = win.loadURL(
      this.ctx.isDev && dev ? `${dev.replace(/\/$/, '')}/render.html` : `${APP_ORIGIN}/render.html`
    )
    return this.ready
  }

  private pump(): void {
    if (this.current) return
    const usePreview = this.preview && (!this.exports.length || this.lastKind === 'export')
    const job = usePreview ? this.preview : this.exports.shift()
    if (!job) return
    if (usePreview) this.preview = null
    this.current = job
    this.lastKind = job.request.kind
    this.timer = setTimeout(() => this.finish({ kind: 'timeout' }, true), RENDER_TIMEOUT_MS + 10_000)
    void this.start()
      .then(() => {
        if (this.current !== job) return
        if (this.timer) clearTimeout(this.timer)
        this.timer = setTimeout(() => this.finish({ kind: 'timeout' }, true), RENDER_TIMEOUT_MS)
        this.win?.webContents.send(RENDER_IPC.work, job.request)
      })
      .catch(() => {
        if (this.current === job) this.finish({ kind: 'error', message: t('renderHostUnavailable') }, true)
      })
  }

  private finish(outcome: RenderOutcome, reset = false): void {
    const job = this.current
    this.current = null
    if (this.timer) clearTimeout(this.timer)
    this.timer = null
    if (reset) this.destroy()
    job?.resolve(outcome)
    this.pump()
  }
}
