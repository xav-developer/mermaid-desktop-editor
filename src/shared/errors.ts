/**
 * Коды ошибок и сообщения для пользователя (ru).
 * Сообщения не содержат содержимого документов (см. спецификацию §12.7).
 */

import { t } from './i18n'
export const ERROR_MESSAGES = {
  get OPEN_NOT_FOUND() {
    return t('OPEN_NOT_FOUND')
  },
  get OPEN_IS_DIRECTORY() {
    return t('OPEN_IS_DIRECTORY')
  },
  get OPEN_UNSUPPORTED_EXT() {
    return t('OPEN_UNSUPPORTED_EXT')
  },
  get OPEN_TOO_LARGE() {
    return t('OPEN_TOO_LARGE')
  },
  get OPEN_BINARY() {
    return t('OPEN_BINARY')
  },
  get OPEN_NOT_UTF8() {
    return t('OPEN_NOT_UTF8')
  },
  get OPEN_UTF16() {
    return t('OPEN_UTF16')
  },
  get OPEN_READ_FAILED() {
    return t('OPEN_READ_FAILED')
  },
  get SAVE_EACCES() {
    return t('SAVE_EACCES')
  },
  get SAVE_ENOSPC() {
    return t('SAVE_ENOSPC')
  },
  get SAVE_EROFS() {
    return t('SAVE_EROFS')
  },
  get SAVE_ENOENT() {
    return t('SAVE_ENOENT')
  },
  get SAVE_EISDIR() {
    return t('SAVE_EISDIR')
  },
  get SAVE_CONFLICT() {
    return t('SAVE_CONFLICT')
  },
  get SAVE_TOO_LARGE() {
    return t('SAVE_TOO_LARGE')
  },
  get SAVE_UNKNOWN() {
    return t('SAVE_UNKNOWN')
  },
  get DIALOG_UNKNOWN() {
    return t('DIALOG_UNKNOWN')
  },
  get EXPORT_NO_RENDER() {
    return t('EXPORT_NO_RENDER')
  },
  get EXPORT_TOO_LARGE() {
    return t('EXPORT_TOO_LARGE')
  },
  get EXPORT_EXTERNAL() {
    return t('EXPORT_EXTERNAL')
  },
  get EXPORT_BAD_SVG() {
    return t('EXPORT_BAD_SVG')
  },
  get EXPORT_BAD_PNG() {
    return t('EXPORT_BAD_PNG')
  },
  get EXPORT_WRITE_FAILED() {
    return t('EXPORT_WRITE_FAILED')
  },
  get RECOVERY_FAILED() {
    return t('RECOVERY_FAILED')
  },
  get INVALID_REQUEST() {
    return t('INVALID_REQUEST')
  },
  get UNKNOWN() {
    return t('UNKNOWN')
  }
}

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
