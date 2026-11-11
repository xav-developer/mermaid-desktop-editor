/**
 * Общие константы приложения. Модуль не имеет побочных эффектов
 * и не зависит от Node.js API, чтобы использоваться в Main, Preload и Renderer.
 */

export const APP_NAME = 'Mermaid Desktop Editor'
export const APP_ID = 'app.mermaideditor.desktop'

/** Версия движка Mermaid, закреплённая в package.json и lockfile. */
export const MERMAID_VERSION = '12.2.0'

export const SUPPORTED_EXTENSIONS = ['.mmd', '.mermaid', '.md'] as const
export type SupportedExtension = (typeof SUPPORTED_EXTENSIONS)[number]

/** Жёсткие лимиты (см. спецификацию §6.4, §13.2). */
export const MAX_FILE_BYTES = 10 * 1024 * 1024
export const MAX_CONTENT_CHARS = 10_000_000
export const MAX_SVG_BYTES = 20 * 1024 * 1024
export const MAX_PNG_BYTES = 50 * 1024 * 1024
export const MAX_PNG_SIDE = 16_384
export const MAX_RECOVERY_BYTES = 5 * 1024 * 1024
export const MAX_RECENT_FILES = 20
export const MAX_SUGGESTED_NAME_LENGTH = 120

/** Временные параметры (см. спецификацию §9.2, §8.3, §20.1). */
export const RENDER_DEBOUNCE_MS = 300
export const RENDER_TIMEOUT_MS = 15_000
export const RENDER_SPINNER_DELAY_MS = 150
export const RECOVERY_DEBOUNCE_MS = 1_500
export const RECOVERY_THROTTLE_MS = 10_000
export const SETTINGS_DEBOUNCE_MS = 300
export const SESSION_DEBOUNCE_MS = 500
export const CLOSE_TIMEOUT_MS = 10_000

/** Лимиты Mermaid, задаваемые при initialize (см. спецификацию §9.1). */
export const MERMAID_MAX_TEXT_SIZE = 500_000
export const MERMAID_MAX_EDGES = 5_000

/** Ограничения раскладки. */
export const MIN_SPLIT_RATIO = 0.15
export const MAX_SPLIT_RATIO = 0.85
export const MIN_PREVIEW_ZOOM = 0.1
export const MAX_PREVIEW_ZOOM = 8

/** Локальный стек шрифтов: никаких сетевых шрифтов (см. спецификацию §9.1). */
export const FONT_STACK = 'system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif'

/** Лимиты логирования. */
export const LOG_MAX_FILE_BYTES = 2 * 1024 * 1024
export const LOG_MAX_FILES = 5

export const RECOVERY_DIR = 'recovery'
export const SETTINGS_FILE = 'settings.json'
export const LOG_DIR = 'logs'

/** Кастомная схема для загрузки Renderer в production (см. спецификацию §12.4). */
export const APP_SCHEME = 'app'
export const APP_HOST = 'bundle'
export const APP_ORIGIN = `${APP_SCHEME}://${APP_HOST}`
