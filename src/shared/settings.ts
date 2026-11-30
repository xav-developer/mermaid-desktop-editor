import {
  MAX_PREVIEW_ZOOM,
  MAX_SPLIT_RATIO,
  MERMAID_VERSION,
  MIN_PREVIEW_ZOOM,
  MIN_SPLIT_RATIO,
  SUPPORTED_EXTENSIONS
} from './constants'
import type { DeepPartial, Settings } from './ipc'
import { isRecord, validateDocumentView } from './validators'
import { EXPLORER_MIN_WIDTH, EXPLORER_MAX_WIDTH } from './explorer'

export const DEFAULT_SETTINGS: Settings = {
  explorer: { rootPaths: [], visible: false, width: 240 },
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
  const win = (input.window ?? {}) as Partial<Settings['window']>
  const session = (input.session ?? {}) as Partial<Settings['session']>
  const supportedPath = (value: unknown): value is string =>
    typeof value === 'string' &&
    value.length <= 4096 &&
    !value.includes('\0') &&
    SUPPORTED_EXTENSIONS.some((extension) => value.toLowerCase().endsWith(extension))
  const openPaths = Array.isArray(session.openPaths)
    ? session.openPaths.filter(supportedPath).slice(0, 100)
    : []
  const views = Array.isArray(session.views)
    ? session.views
        .flatMap((entry) => {
          if (!isRecord(entry) || typeof entry.path !== 'string' || !openPaths.includes(entry.path)) return []
          const view = validateDocumentView(entry.view)
          return view ? [{ path: entry.path, view }] : []
        })
        .slice(0, 100)
    : undefined
  const explorer = (input.explorer ?? defaults.explorer) as Partial<Settings['explorer']> & {
    rootPath?: unknown
  }
  const validRoot = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\0')

  const theme = ui.theme === 'light' || ui.theme === 'dark' || ui.theme === 'system' ? ui.theme : 'system'

  return {
    explorer: {
      rootPaths: Array.isArray(explorer.rootPaths)
        ? explorer.rootPaths.filter(validRoot)
        : validRoot(explorer.rootPath)
          ? [explorer.rootPath]
          : [],
      visible: explorer.visible === true,
      width:
        typeof explorer.width === 'number' && Number.isFinite(explorer.width)
          ? Math.round(clamp(explorer.width, EXPLORER_MIN_WIDTH, EXPLORER_MAX_WIDTH))
          : defaults.explorer.width
    },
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
    window: {
      ...(typeof win.x === 'number' ? { x: Math.round(win.x) } : {}),
      ...(typeof win.y === 'number' ? { y: Math.round(win.y) } : {}),
      width:
        typeof win.width === 'number' && win.width >= 400 ? Math.round(win.width) : defaults.window.width,
      height:
        typeof win.height === 'number' && win.height >= 300 ? Math.round(win.height) : defaults.window.height,
      maximized: typeof win.maximized === 'boolean' ? win.maximized : false
    },
    session: {
      openPaths,
      activePath:
        typeof session.activePath === 'string' && openPaths.includes(session.activePath)
          ? session.activePath
          : null,
      ...(views ? { views } : {})
    },
    recentFiles: Array.isArray(input.recentFiles) ? input.recentFiles.filter(supportedPath).slice(0, 20) : [],
    lastMermaidVersion:
      typeof input.lastMermaidVersion === 'string' ? input.lastMermaidVersion : defaults.lastMermaidVersion
  }
}

/** Глубокое слияние частичного обновления в текущие настройки. */
export function mergeSettings(current: Settings, patch: DeepPartial<Settings>): Settings {
  const merged: Settings = {
    ...current,
    explorer: { ...current.explorer, ...(patch.explorer ?? {}) },
    editor: { ...current.editor, ...(patch.editor ?? {}) },
    ui: { ...current.ui, ...(patch.ui ?? {}) },
    window: { ...current.window, ...(patch.window ?? {}) },
    session: { ...current.session, ...(patch.session ?? {}) },
    recentFiles: patch.recentFiles ?? current.recentFiles,
    lastMermaidVersion: patch.lastMermaidVersion ?? current.lastMermaidVersion,
    version: patch.version ?? current.version
  }
  return normalizeSettings(merged)
}
