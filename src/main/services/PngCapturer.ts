import { app, BrowserWindow, screen, session } from 'electron'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { t } from '@shared/i18n'
import { pngPlan } from '@shared/export'
import type { Logger } from './Logger'

/**
 * Растеризация SVG в PNG через скрытое окно Chromium и capturePage.
 *
 * Причина: canvas + <img> с SVG, содержащим foreignObject (journey/swimlane/eventmodeling),
 * «загрязняет» canvas в Chromium, и toBlob бросает SecurityError. Скрытое окно рендерит
 * HTML-подписи нативно и не зависит от ограничений canvas.
 *
 * Безопасность: отдельная сессия (разрешены только file:/data:/blob:/about:), sandbox,
 * без preload, CSP `default-src 'none'` внутри страницы. SVG уже санитизирован Renderer.
 */
export interface PngCaptureOptions {
  svg: string
  width: number
  height: number
  scale: number
  background: string | null
  logger: Logger
}

export interface PngCaptureResult {
  png: Buffer
  width: number
  height: number
  limited: boolean
}

async function captureSession(): Promise<Electron.Session> {
  const capture = session.fromPartition('mde-capture', { cache: false })
  capture.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  capture.setPermissionCheckHandler(() => false)
  capture.webRequest.onBeforeRequest((details, callback) => {
    let protocol: string
    try {
      protocol = new URL(details.url).protocol
    } catch {
      protocol = ''
    }
    callback({ cancel: !['file:', 'data:', 'blob:', 'about:'].includes(protocol) })
  })
  return capture
}

export async function capturePng(options: PngCaptureOptions): Promise<PngCaptureResult> {
  const { svg, scale, background, logger } = options
  const plan = pngPlan(options.width, options.height, scale, screen.getPrimaryDisplay().scaleFactor || 1)
  const { width: targetWidth, height: targetHeight, dipWidth, dipHeight } = plan

  const scaledSvg = svg
    .replace(/<svg([^>]*?)\swidth="[^"]*"/, `<svg$1 width="${dipWidth}"`)
    .replace(/<svg([^>]*?)\sheight="[^"]*"/, `<svg$1 height="${dipHeight}"`)

  const backgroundCss = background ?? 'transparent'
  const html = `<!doctype html>
<html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:" />
<style>
  html, body { margin: 0; padding: 0; width: ${dipWidth}px; height: ${dipHeight}px; background: ${backgroundCss}; }
  body > svg { display: block; width: ${dipWidth}px !important; height: ${dipHeight}px !important; max-width: none !important; }
</style></head>
<body>${scaledSvg}</body></html>`

  const tempDir = path.join(app.getPath('temp'), 'mde-capture')
  await fs.mkdir(tempDir, { recursive: true })
  const htmlFile = path.join(tempDir, `${randomUUID()}.html`)
  await fs.writeFile(htmlFile, html, 'utf8')

  const capture = await captureSession()
  const win = new BrowserWindow({
    show: false,
    width: dipWidth,
    height: dipHeight,
    useContentSize: true,
    transparent: background === null,
    backgroundColor: background ?? '#00000000',
    webPreferences: {
      session: capture,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      devTools: false,
      spellcheck: false,
      backgroundThrottling: false
    }
  })

  try {
    win.webContents.setAudioMuted(true)
    await win.loadFile(htmlFile)
    await win.webContents.executeJavaScript(
      `new Promise((resolve) => {
         const done = () => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
         if (document.fonts && document.fonts.ready) document.fonts.ready.then(done, done);
         else done();
       })`,
      true
    )
    const image = await win.webContents.capturePage(undefined, { stayHidden: true })
    if (image.isEmpty()) throw new Error(t('captureFailed'))
    const size = image.getSize()
    const finalImage =
      size.width === targetWidth && size.height === targetHeight
        ? image
        : image.resize({ width: targetWidth, height: targetHeight, quality: 'best' })
    return {
      png: finalImage.toPNG(),
      width: targetWidth,
      height: targetHeight,
      limited: plan.limited
    }
  } catch (error) {
    logger.error('export.capture_failed', {
      message: error instanceof Error ? error.message.slice(0, 200) : 'unknown'
    })
    throw error
  } finally {
    if (!win.isDestroyed()) win.destroy()
    await fs.rm(htmlFile, { force: true }).catch(() => undefined)
  }
}
