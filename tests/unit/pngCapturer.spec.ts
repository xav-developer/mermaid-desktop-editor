import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Logger } from '../../src/main/services/Logger'

const h = vi.hoisted(() => ({
  folder: '',
  display: 1,
  viewport: { width: 100, height: 80, svgWidth: 100, svgHeight: 80, svgX: 0, svgY: 0, dpr: 1 },
  source: { width: 100, height: 80 },
  empty: false,
  resize: vi.fn(),
  crop: vi.fn(),
  toPNG: vi.fn(),
  capturePage: vi.fn(),
  attach: vi.fn(),
  sendCommand: vi.fn(),
  createFromBuffer: vi.fn(),
  construct: vi.fn(),
  loadFile: vi.fn(),
  executeJavaScript: vi.fn(),
  destroy: vi.fn(),
  setMenu: vi.fn(),
  setContentSize: vi.fn(),
  error: vi.fn(),
  options: {} as Electron.BrowserWindowConstructorOptions
}))
vi.mock('electron', () => ({
  app: { getPath: () => h.folder },
  screen: { getPrimaryDisplay: () => ({ scaleFactor: h.display }) },
  nativeImage: { createFromBuffer: h.createFromBuffer },
  session: {
    fromPartition: () => ({
      setPermissionRequestHandler: vi.fn(),
      setPermissionCheckHandler: vi.fn(),
      webRequest: { onBeforeRequest: vi.fn() }
    })
  },
  BrowserWindow: class {
    constructor(options: Electron.BrowserWindowConstructorOptions) {
      h.construct()
      h.options = options
    }
    setMenu = h.setMenu
    setContentSize = h.setContentSize
    loadFile = h.loadFile
    isDestroyed = () => false
    destroy = h.destroy
    webContents = {
      setAudioMuted: vi.fn(),
      executeJavaScript: h.executeJavaScript,
      capturePage: h.capturePage,
      debugger: { attach: h.attach, sendCommand: h.sendCommand }
    }
  }
}))
import { capturePng } from '../../src/main/services/PngCapturer'

const sourcePng = Buffer.from('исходные bytes CDP PNG')
beforeEach(async () => {
  vi.resetAllMocks()
  h.folder = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-png-unit-'))
  h.display = 1
  h.viewport = { width: 100, height: 80, svgWidth: 100, svgHeight: 80, svgX: 0, svgY: 0, dpr: 1 }
  h.source = { width: 100, height: 80 }
  h.empty = false
  h.executeJavaScript.mockImplementation(async () => h.viewport)
  h.sendCommand.mockResolvedValue({ data: sourcePng.toString('base64') })
  h.createFromBuffer.mockImplementation(() => ({
    isEmpty: () => h.empty,
    getSize: () => h.source,
    resize: h.resize,
    crop: h.crop,
    toPNG: h.toPNG
  }))
})
afterEach(async () => {
  expect(h.resize).not.toHaveBeenCalled()
  expect(h.crop).not.toHaveBeenCalled()
  expect(h.toPNG).not.toHaveBeenCalled()
  expect(h.capturePage).not.toHaveBeenCalled()
  expect(await fs.readdir(path.join(h.folder, 'mde-capture'))).toEqual([])
  await fs.rm(h.folder, { recursive: true, force: true })
})

const capture = (width = 100, height = 80, background: string | null = null) =>
  capturePng({
    svg: `<svg width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"></svg>`,
    width,
    height,
    scale: 1,
    background,
    logger: { error: h.error } as unknown as Logger
  })

describe('PNG: дробный CDP surface clip без resampling', () => {
  it.each([null, '#ffffff'])(
    'возвращает исходные bytes, фон %s, изолированное frameless окно',
    async (background) => {
      expect(await capture(100, 80, background)).toEqual({
        png: sourcePng,
        width: 100,
        height: 80,
        limited: false
      })
      expect(h.options).toMatchObject({
        show: false,
        frame: false,
        transparent: background === null,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, devTools: false }
      })
      expect(h.setMenu).toHaveBeenCalledWith(null)
      expect(h.setContentSize).toHaveBeenCalledWith(100, 80)
      expect(h.setMenu.mock.invocationCallOrder[0]).toBeLessThan(
        h.setContentSize.mock.invocationCallOrder[0]!
      )
      expect(h.attach).toHaveBeenCalledExactlyOnceWith('1.3')
      expect(h.sendCommand).toHaveBeenCalledTimes(background === null ? 2 : 1)
      if (background === null)
        expect(h.sendCommand).toHaveBeenNthCalledWith(1, 'Emulation.setDefaultBackgroundColorOverride', {
          color: { r: 0, g: 0, b: 0, a: 0 }
        })
      expect(h.sendCommand).toHaveBeenLastCalledWith('Page.captureScreenshot', {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width: 100, height: 80, scale: 1 }
      })
      expect(h.createFromBuffer).toHaveBeenCalledWith(sourcePng)
      expect(h.executeJavaScript.mock.calls[0]![0]).toContain('style.zoom = String(1 / devicePixelRatio)')
      expect(h.destroy).toHaveBeenCalledOnce()
    }
  )
  it.each([1.1, 1.2, 1.25, 1.3])(
    '103×83: fractional DPR %s, viewport не определяет clip',
    async (display) => {
      h.display = Math.fround(display)
      h.viewport = {
        width: 100,
        height: 84,
        svgWidth: 103 / h.display,
        svgHeight: 83 / h.display,
        svgX: 0,
        svgY: 0,
        dpr: h.display
      }
      h.source = { width: 103, height: 83 }
      expect(await capture(103, 83)).toMatchObject({ width: 103, height: 83, png: sourcePng })
      expect(h.setContentSize).toHaveBeenCalledWith(Math.floor(103 / h.display), Math.floor(83 / h.display))
      expect(h.sendCommand).toHaveBeenLastCalledWith(
        'Page.captureScreenshot',
        expect.objectContaining({
          clip: { x: 0, y: 0, width: 103 / h.display, height: 83 / h.display, scale: 1 }
        })
      )
    }
  )
  it.each(['svg', 'position', 'capture', 'oversized capture', 'dpr', 'zero dpr', 'empty'])(
    'не маскирует mismatch %s',
    async (kind) => {
      if (kind === 'svg') h.viewport.svgHeight = 60
      if (kind === 'position') h.viewport.svgX = 1
      if (kind === 'capture') h.source.height = 60
      if (kind === 'oversized capture') h.source.width = 104
      if (kind === 'dpr') h.viewport.dpr = NaN
      if (kind === 'zero dpr') h.viewport.dpr = 0
      if (kind === 'empty') h.empty = true
      await expect(capture()).rejects.toThrow()
      expect(h.error).toHaveBeenCalledOnce()
      expect(h.destroy).toHaveBeenCalledOnce()
    }
  )
  it.each(['construct', 'loadFile', 'attach', 'sendCommand', 'destroy'] as const)(
    'удаляет временный HTML при ошибке %s',
    async (operation) => {
      h[operation].mockImplementation(() => {
        throw new Error(operation)
      })
      await expect(capture()).rejects.toThrow(operation)
      if (operation !== 'construct') expect(h.destroy).toHaveBeenCalledOnce()
    }
  )
  it.each([13311, 13312, 13313, 13500, 15000, 15598, 15599, 20000])(
    'DSF float32 1.3: ширина %s не получает дополнительный limit',
    async (sourceWidth) => {
      h.display = Math.fround(1.3)
      const width = Math.min(sourceWidth, 15599),
        height = Math.round((7 * width) / sourceWidth)
      h.viewport = {
        width: Math.ceil(width / h.display),
        height: 10,
        svgWidth: width / h.display,
        svgHeight: height / h.display,
        svgX: 0,
        svgY: 0,
        dpr: h.display
      }
      h.source = { width, height }
      expect(await capture(sourceWidth, 7)).toMatchObject({ width, height, limited: sourceWidth > 15599 })
      expect(h.sendCommand).toHaveBeenLastCalledWith(
        'Page.captureScreenshot',
        expect.objectContaining({
          clip: { x: 0, y: 0, width: width / h.display, height: height / h.display, scale: 1 }
        })
      )
    }
  )
})
