import { promises as fs } from 'node:fs'
import path from 'node:path'
import { app, protocol, type Session, type WebContents } from 'electron'
import { APP_HOST, APP_ORIGIN, APP_SCHEME } from '@shared/constants'
import { DEV_CSP, PROD_CSP } from '@shared/csp'
import { NetworkAudit, type AuditedSession } from './networkAudit'
import type { Logger } from './services/Logger'

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ttf': 'font/ttf'
}

/** Должно вызываться до app.whenReady(). */
export function registerAppScheme(): void {
  protocol.registerSchemesAsPrivileged([
    {
      scheme: APP_SCHEME,
      privileges: {
        standard: true,
        secure: true,
        supportFetchAPI: true,
        corsEnabled: true,
        codeCache: true
      }
    }
  ])
}

/**
 * Отдаёт статические файлы Renderer по схеме app://bundle/…
 * Преимущества перед file://: стандартный origin, корректные ES-модули,
 * возможность отдавать CSP-заголовок (спецификация §12.3–12.4).
 */
export function registerAppProtocol(rendererDir: string, isDev: boolean, target = protocol): void {
  const rootDir = path.resolve(rendererDir)
  const csp = isDev ? DEV_CSP : PROD_CSP

  target.handle(APP_SCHEME, async (request) => {
    try {
      const url = new URL(request.url)
      if (url.host !== APP_HOST) return new Response('Not found', { status: 404 })
      let pathname = decodeURIComponent(url.pathname)
      if (pathname === '' || pathname === '/') pathname = '/index.html'
      const resolved = path.resolve(path.join(rootDir, pathname))
      if (resolved !== rootDir && !resolved.startsWith(rootDir + path.sep)) {
        return new Response('Forbidden', { status: 403 })
      }
      const data = await fs.readFile(resolved)
      const mime = MIME_TYPES[path.extname(resolved).toLowerCase()] ?? 'application/octet-stream'
      return new Response(new Uint8Array(data), {
        status: 200,
        headers: {
          'content-type': mime,
          'content-security-policy': csp,
          'x-content-type-options': 'nosniff',
          'cache-control': isDev ? 'no-store' : 'no-cache'
        }
      })
    } catch {
      return new Response('Not found', { status: 404 })
    }
  })
}

function isAllowedUrl(rawUrl: string, isDev: boolean, devServerUrl: string | undefined): boolean {
  try {
    const url = new URL(rawUrl)
    if (url.protocol === `${APP_SCHEME}:`) return url.host === APP_HOST
    if (url.protocol === 'devtools:') return true
    if (url.protocol === 'about:') return true
    if (url.protocol === 'data:') return true
    if (url.protocol === 'blob:') return true
    if (isDev && devServerUrl) {
      const dev = new URL(devServerUrl)
      if (url.origin === dev.origin) return true
      if (url.hostname === 'localhost' || url.hostname === '127.0.0.1') return true
    }
    return false
  } catch {
    return false
  }
}

export interface SecurityOptions {
  isDev: boolean
  devServerUrl: string | undefined
  logger: Logger
}

/**
 * Фильтр сетевых запросов и политики сессии.
 * В рантайме разрешены только локальные схемы; любая попытка сетевого запроса
 * отменяется и логируется без URL (спецификация §12.4, требование R-7.9).
 */
export function installSessionSecurity(ses: Session, options: SecurityOptions): void {
  const { isDev, devServerUrl, logger } = options

  ses.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  ses.setPermissionCheckHandler(() => false)
  ses.setSpellCheckerEnabled(false)

  const session: AuditedSession = ses
  if (!app.isPackaged && process.env['MDE_E2E'] === '1' && process.env['MDE_E2E_NETWORK_AUDIT'] === '1') {
    session.__mdeNetworkAudit ??= new NetworkAudit()
  }
  ses.webRequest.onBeforeRequest((details, callback) => {
    const allowed = isAllowedUrl(details.url, isDev, devServerUrl)
    session.__mdeNetworkAudit?.beforeRequest(details.url, allowed)
    if (!allowed) {
      try {
        logger.warn('network.blocked', { scheme: new URL(details.url).protocol })
      } catch {
        logger.warn('network.blocked', { scheme: 'unknown' })
      }
      callback({ cancel: true })
      return
    }
    callback({})
  })
}

export function hardenWebContents(contents: WebContents, options: SecurityOptions): void {
  const { isDev, devServerUrl } = options

  contents.setWindowOpenHandler(() => ({ action: 'deny' }))

  contents.on('will-navigate', (event, url) => {
    if (!isAllowedUrl(url, isDev, devServerUrl)) event.preventDefault()
  })

  contents.on('will-redirect', (event, url) => {
    if (!isAllowedUrl(url, isDev, devServerUrl)) event.preventDefault()
  })

  contents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })
}

/** Регистрирует глобальные guard'ы для всех webContents. */
export function installGlobalGuards(options: SecurityOptions): void {
  app.on('web-contents-created', (_event, contents) => {
    hardenWebContents(contents, options)
    // До первого loadURL, включая ленивый запуск RenderHost.
    const session: AuditedSession = contents.session
    session.__mdeNetworkAudit?.observe(contents)
  })
}

export function devServerUrl(): string | undefined {
  return process.env['ELECTRON_RENDERER_URL']
}

export { APP_ORIGIN }
