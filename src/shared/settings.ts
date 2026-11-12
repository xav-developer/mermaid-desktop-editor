import {
  MAX_PREVIEW_ZOOM,
  MAX_SPLIT_RATIO,
  MERMAID_VERSION,
  MIN_PREVIEW_ZOOM,
  MIN_SPLIT_RATIO
} from './constants'
import type { DeepPartial, Settings } from './ipc'
import { validateSessionState } from './validators'

export const DEFAULT_SETTINGS: Settings = {
  version: 1,
  editor: { fontSize: 14, wrap: true, indent: 2 },
  ui: {
    language: 'ru',
    theme: 'system',
    splitRatio: 0.5,
    previewZoom: 1,
    showEditor: true,
    showPreview: true
  },
  export: {
    pngScale: 2,
    pngBackground: 'theme'
  },
  window: {
    width: 1280,
    height: 800,
    maximized: false
  },
  session: {
    openPaths: [],
    activePath: null
  },
  recentFiles: [],
  lastMermaidVersion: MERMAID_VERSION
}

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/** Приводит произвольный объект из settings.json к валидной модели. */
export function normalizeSettings(raw: unknown): Settings {
  const defaults = DEFAULT_SETTINGS
  if (!raw || typeof raw !== 'object') return structuredClone(defaults)
  const input = raw as Partial<Settings>

  const ui = (input.ui ?? {}) as Partial<Settings['ui']>
  const editor = input.editor ?? defaults.editor
  const exp = (input.export ?? {}) as Partial<Settings['export']>
  const win = (input.window ?? {}) as Partial<Settings['window']>
  const session = (input.session ?? {}) as Partial<Settings['session']>
  const parsedSession = validateSessionState(session)

  const theme = ui.theme === 'light' || ui.theme === 'dark' || ui.theme === 'system' ? ui.theme : 'system'
  const pngScale = exp.pngScale === 1 || exp.pngScale === 2 || exp.pngScale === 3 ? exp.pngScale : 2
  const pngBackground =
    exp.pngBackground === 'white' || exp.pngBackground === 'transparent' || exp.pngBackground === 'theme'
      ? exp.pngBackground
      : 'theme'

  return {
    version: typeof input.version === 'number' ? input.version : defaults.version,
    editor: {
      fontSize: typeof editor.fontSize === 'number' ? Math.round(clamp(editor.fontSize, 10, 32)) : 14,
      wrap: typeof editor.wrap === 'boolean' ? editor.wrap : true,
      indent: typeof editor.indent === 'number' ? Math.round(clamp(editor.indent, 1, 8)) : 2
    },
    ui: {
      language: ui.language === 'en' ? 'en' : 'ru',
      theme,
      splitRatio: clamp(
        typeof ui.splitRatio === 'number' ? ui.splitRatio : defaults.ui.splitRatio,
        MIN_SPLIT_RATIO,
        MAX_SPLIT_RATIO
      ),
      previewZoom: clamp(
        typeof ui.previewZoom === 'number' ? ui.previewZoom : defaults.ui.previewZoom,
        MIN_PREVIEW_ZOOM,
        MAX_PREVIEW_ZOOM
      ),
      showEditor: ui.showEditor === false && ui.showPreview !== false ? false : true,
      showPreview: typeof ui.showPreview === 'boolean' ? ui.showPreview : true
    },
    export: { pngScale, pngBackground },
    window: {
      ...(typeof win.x === 'number' ? { x: Math.round(win.x) } : {}),
      ...(typeof win.y === 'number' ? { y: Math.round(win.y) } : {}),
      width:
        typeof win.width === 'number' && win.width >= 400 ? Math.round(win.width) : defaults.window.width,
      height:
        typeof win.height === 'number' && win.height >= 300 ? Math.round(win.height) : defaults.window.height,
      maximized: typeof win.maximized === 'boolean' ? win.maximized : false
    },
    session: parsedSession.ok
      ? parsedSession.value
      : {
          openPaths: Array.isArray(session.openPaths)
            ? session.openPaths
                .filter((p): p is string => typeof p === 'string' && p.length > 0)
                .slice(0, 100)
            : [],
          activePath: typeof session.activePath === 'string' ? session.activePath : null
        },
    recentFiles: Array.isArray(input.recentFiles)
      ? input.recentFiles.filter((p): p is string => typeof p === 'string' && p.length > 0).slice(0, 20)
      : [],
    lastMermaidVersion:
      typeof input.lastMermaidVersion === 'string' ? input.lastMermaidVersion : defaults.lastMermaidVersion
  }
}

/** Глубокое слияние частичного обновления в текущие настройки. */
export function mergeSettings(current: Settings, patch: DeepPartial<Settings>): Settings {
  const merged: Settings = {
    ...current,
    editor: { ...current.editor, ...(patch.editor ?? {}) },
    ui: { ...current.ui, ...(patch.ui ?? {}) },
    export: { ...current.export, ...(patch.export ?? {}) },
    window: { ...current.window, ...(patch.window ?? {}) },
    session: { ...current.session, ...(patch.session ?? {}) },
    recentFiles: patch.recentFiles ?? current.recentFiles,
    lastMermaidVersion: patch.lastMermaidVersion ?? current.lastMermaidVersion,
    version: patch.version ?? current.version
  }
  return normalizeSettings(merged)
}
