import { app, BrowserWindow, nativeImage, screen, session } from 'electron'
import { promises as fs } from 'node:fs'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { t } from '@shared/i18n'
import { pngPlan } from '@shared/export'
import type { Logger } from './Logger'

/**
 * Растеризация SVG в PNG через surface screenshot скрытого окна Chromium.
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
  const displayScale = screen.getPrimaryDisplay().scaleFactor || 1
  const plan = pngPlan(options.width, options.height, scale, displayScale)
  const { width: targetWidth, height: targetHeight } = plan
  const dipWidth = Math.ceil(targetWidth / displayScale),
    dipHeight = Math.ceil(targetHeight / displayScale)
  // CDP захватывает и за пределами viewport. Не округляем само окно вверх:
  // лишний physical pixel у границы surface может превысить лимит compositor.
  const windowWidth = Math.max(1, Math.floor(targetWidth / displayScale)),
    windowHeight = Math.max(1, Math.floor(targetHeight / displayScale))

  const scaledSvg = svg
    .replace(/<svg([^>]*?)\swidth="[^"]*"/, `<svg$1 width="${targetWidth}"`)
    .replace(/<svg([^>]*?)\sheight="[^"]*"/, `<svg$1 height="${targetHeight}"`)

  const backgroundCss = background ?? 'transparent'
  const html = `<!doctype html>
<html><head><meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:" />
<style>
  html, body { margin: 0; padding: 0; width: ${dipWidth}px; height: ${dipHeight}px; overflow: hidden; background: ${backgroundCss}; }
  body > svg { display: block; width: ${targetWidth}px !important; height: ${targetHeight}px !important; max-width: none !important; }
</style></head>
<body>${scaledSvg}</body></html>`

  const tempDir = path.join(app.getPath('temp'), 'mde-capture')
  await fs.mkdir(tempDir, { recursive: true })
  const htmlFile = path.join(tempDir, `${randomUUID()}.html`)
  await fs.writeFile(htmlFile, html, 'utf8')

  let win: BrowserWindow | undefined
  try {
    const capture = await captureSession()
    win = new BrowserWindow({
      show: false,
      frame: false,
      width: windowWidth,
      height: windowHeight,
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
    win.setMenu(null)
    win.setContentSize(windowWidth, windowHeight)
    win.webContents.setAudioMuted(true)
    await win.loadFile(htmlFile)
    await win.webContents.executeJavaScript(
      `new Promise((resolve) => {
         document.querySelector('body > svg').style.zoom = String(1 / devicePixelRatio);
         const done = () => requestAnimationFrame(() => requestAnimationFrame(() => resolve(true)));
         if (document.fonts && document.fonts.ready) document.fonts.ready.then(done, done);
         else done();
       })`,
      true
    )
    const viewport: {
      width: number
      height: number
      svgWidth: number
      svgHeight: number
      svgX: number
      svgY: number
      dpr: number
    } = await win.webContents.executeJavaScript(`({
      width: innerWidth, height: innerHeight, dpr: devicePixelRatio,
      svgWidth: document.querySelector('svg').getBoundingClientRect().width,
      svgHeight: document.querySelector('svg').getBoundingClientRect().height,
      svgX: document.querySelector('svg').getBoundingClientRect().x,
      svgY: document.querySelector('svg').getBoundingClientRect().y
    })`)
    // zoom применяется до layout: целые размеры SVG не теряют 1/64 px на tiny SVG.
    // OS content size может отличаться от viewport при fractional DPR и не задаёт clip.
    if (
      !Number.isFinite(viewport.dpr) ||
      viewport.dpr <= 0 ||
      viewport.svgX !== 0 ||
      viewport.svgY !== 0 ||
      Math.round(viewport.svgWidth * viewport.dpr) !== targetWidth ||
      Math.round(viewport.svgHeight * viewport.dpr) !== targetHeight
    )
      throw new Error(`Геометрия SVG не соответствует PNG: ${JSON.stringify(viewport)}`)

    // capturePage принимает целый DIP rectangle и может незаметно выполнить resampling.
    // CDP surface clip сохраняет дробные DIP; debugger принадлежит только этому окну.
    const debuggerApi = win.webContents.debugger
    debuggerApi.attach('1.3')
    if (background === null) {
      await debuggerApi.sendCommand('Emulation.setDefaultBackgroundColorOverride', {
        color: { r: 0, g: 0, b: 0, a: 0 }
      })
    }
    const screenshot: { data: string } = await debuggerApi.sendCommand('Page.captureScreenshot', {
      format: 'png',
      fromSurface: true,
      captureBeyondViewport: true,
      clip: { x: 0, y: 0, width: targetWidth / viewport.dpr, height: targetHeight / viewport.dpr, scale: 1 }
    })
    const png = Buffer.from(screenshot.data, 'base64')
    const image = nativeImage.createFromBuffer(png)
    if (image.isEmpty()) throw new Error(t('captureFailed'))
    const size = image.getSize()
    if (size.width !== targetWidth || size.height !== targetHeight)
      throw new Error(
        `Размер исходного PNG ${size.width}×${size.height}, ожидается ${targetWidth}×${targetHeight}`
      )
    return {
      png,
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
    try {
      // Уничтожение webContents закрывает и принадлежащую ему debugger-сессию.
      if (win && !win.isDestroyed()) win.destroy()
    } finally {
      await fs.rm(htmlFile, { force: true }).catch(() => undefined)
    }
  }
}
