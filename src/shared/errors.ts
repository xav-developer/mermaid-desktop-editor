/**
 * Коды ошибок и сообщения для пользователя (ru).
 * Сообщения не содержат содержимого документов (см. спецификацию §12.7).
 */

export const ERROR_MESSAGES = {
  OPEN_NOT_FOUND: 'Файл не найден.',
  OPEN_IS_DIRECTORY: 'Это каталог, а не файл.',
  OPEN_UNSUPPORTED_EXT: 'Поддерживаются файлы .mmd и .mermaid.',
  OPEN_TOO_LARGE: 'Файл больше 10 МБ — редактирование таких файлов не поддерживается.',
  OPEN_BINARY: 'Файл выглядит бинарным и не может быть открыт как Mermaid-код.',
  OPEN_NOT_UTF8: 'Файл не в кодировке UTF-8. Пересохраните его в UTF-8 и попробуйте снова.',
  OPEN_UTF16: 'Файл в кодировке UTF-16. Пересохраните его в UTF-8 и попробуйте снова.',
  OPEN_READ_FAILED: 'Не удалось прочитать файл.',
  SAVE_EACCES: 'Нет прав на запись в этот файл. Используйте «Сохранить как…».',
  SAVE_ENOSPC: 'На диске недостаточно места. Изменения сохранены в буфере и в резервной копии.',
  SAVE_EROFS: 'Файловая система доступна только для чтения.',
  SAVE_ENOENT: 'Каталог для сохранения больше не существует.',
  SAVE_EISDIR: 'По этому пути находится каталог.',
  SAVE_CONFLICT: 'Файл был изменён на диске после открытия.',
  SAVE_TOO_LARGE: 'Содержимое слишком велико для сохранения.',
  SAVE_UNKNOWN: 'Не удалось сохранить файл.',
  DIALOG_UNKNOWN: 'Не удалось выполнить операцию.',
  EXPORT_NO_RENDER: 'Экспорт недоступен: в диаграмме ошибка.',
  EXPORT_TOO_LARGE: 'Изображение слишком большое для экспорта. Уменьшите масштаб.',
  EXPORT_EXTERNAL: 'Диаграмма содержит внешний ресурс; экспорт без сети невозможен.',
  EXPORT_BAD_SVG: 'Не удалось подготовить SVG к экспорту.',
  EXPORT_BAD_PNG: 'Не удалось подготовить PNG к сохранению.',
  EXPORT_WRITE_FAILED: 'Не удалось записать файл экспорта.',
  RECOVERY_FAILED: 'Не удалось сохранить резервную копию.',
  INVALID_REQUEST: 'Некорректный запрос.',
  UNKNOWN: 'Неизвестная ошибка.'
} as const

export type ErrorCode = keyof typeof ERROR_MESSAGES

export class AppError extends Error {
  readonly code: ErrorCode
  constructor(code: ErrorCode, message?: string) {
    super(message ?? ERROR_MESSAGES[code])
    this.code = code
    this.name = 'AppError'
  }
}

export function toAppError(error: unknown, fallback: ErrorCode = 'UNKNOWN'): AppError {
  if (error instanceof AppError) return error
  if (error && typeof error === 'object' && 'code' in error) {
    const code = String((error as { code: unknown }).code)
    const mapped = mapNodeErrorCode(code)
    if (mapped) return new AppError(mapped)
  }
  return new AppError(fallback)
}

export function mapNodeErrorCode(code: string): ErrorCode | null {
  switch (code) {
    case 'EACCES':
    case 'EPERM':
      return 'SAVE_EACCES'
    case 'ENOSPC':
      return 'SAVE_ENOSPC'
    case 'EROFS':
      return 'SAVE_EROFS'
    case 'ENOENT':
      return 'SAVE_ENOENT'
    case 'EISDIR':
      return 'SAVE_EISDIR'
    default:
      return null
  }
}
