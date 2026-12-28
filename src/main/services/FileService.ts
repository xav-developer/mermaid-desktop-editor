import { constants as fsConstants, promises as fs, type Stats } from 'node:fs'
import type { FileHandle } from 'node:fs/promises'
import { createHash, randomBytes } from 'node:crypto'
import path from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { AppError } from '@shared/errors'
import { MAX_FILE_BYTES } from '@shared/constants'
import type { Eol, DocumentFormat } from '@shared/ipc'
import type { Logger } from './Logger'

const RENAME_DELAYS_MS = [25, 50, 100, 200, 400]

export interface ReplacementGuard {
  expected: { hash: string | null; mtimeMs: number | null } | null
  trackTemporary: (file: string) => void
  exclusive: (replace: () => Promise<void>) => Promise<void>
}

export interface TextFileData {
  identity: { dev: number; ino: number; nlink: number }
  format: DocumentFormat
  realPath: string
  content: string
  eol: Eol
  bom: boolean
  hash: string
  mtimeMs: number
  size: number
  readOnly: boolean
}

export interface WriteResult {
  path: string
  mtimeMs: number
  size: number
  hash: string
  eol: Eol
  bom: boolean
}

export function sha256(data: Uint8Array): string {
  return createHash('sha256').update(data).digest('hex')
}

/** Определение доминирующего переноса строк. */
export function detectEol(text: string): Eol {
  let crlf = 0
  let lf = 0
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) {
      if (i > 0 && text.charCodeAt(i - 1) === 13) crlf++
      else lf++
    }
  }
  return crlf > lf ? 'crlf' : 'lf'
}

/** Нормализация к LF для внутреннего представления. */
export function normalizeToLf(text: string): string {
  return text.replace(/\r\n/g, '\n')
}

/** Кодирование для записи на диск. */
export function encodeContent(
  content: string,
  eol: Eol,
  bom: boolean,
  format: DocumentFormat = 'mermaid'
): Buffer {
  if (format !== 'mermaid') throw new AppError('OPEN_UNSUPPORTED_EXT')
  const text = eol === 'crlf' ? content.replace(/\n/g, '\r\n') : content
  const body = Buffer.from(text, 'utf8')
  if (!bom) return body
  return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), body])
}

function decodeUtf8OrThrow(buffer: Buffer): string {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(buffer)
  } catch {
    throw new AppError('OPEN_NOT_UTF8')
  }
}

function sameIdentity(a: Stats, b: Stats): boolean {
  if (a.ino && b.ino && a.dev && b.dev) return a.ino === b.ino && a.dev === b.dev
  return true
}

function sameMetadata(a: Stats, b: Stats): boolean {
  return (
    sameIdentity(a, b) &&
    a.nlink === b.nlink &&
    a.size === b.size &&
    a.mtimeMs === b.mtimeMs &&
    a.ctimeMs === b.ctimeMs
  )
}

export class FileService {
  constructor(private readonly logger?: Logger) {}

  async assertDocumentTarget(target: string): Promise<string> {
    if (/\.md$/i.test(target)) throw new AppError('OPEN_UNSUPPORTED_EXT')
    const canonical = await this.realpathOrSelf(target)
    if (/\.md$/i.test(canonical)) throw new AppError('OPEN_UNSUPPORTED_EXT')
    return canonical
  }

  async readTextFile(inputPath: string, format: DocumentFormat = 'mermaid'): Promise<TextFileData> {
    if (format !== 'mermaid') throw new AppError('OPEN_UNSUPPORTED_EXT')
    const { realPath, stat, buffer } = await this.readStable(inputPath)

    // UTF-16 BOM — не поддерживается, не пытаемся «угадать».
    if (buffer.length >= 2) {
      const b0 = buffer[0]
      const b1 = buffer[1]
      if ((b0 === 0xff && b1 === 0xfe) || (b0 === 0xfe && b1 === 0xff)) {
        throw new AppError('OPEN_UTF16')
      }
    }
    if (buffer.subarray(0, 8192).includes(0)) throw new AppError('OPEN_BINARY')

    const bom = buffer.length >= 3 && buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf
    const body = bom ? buffer.subarray(3) : buffer
    const decoded = decodeUtf8OrThrow(Buffer.from(body))
    const eol = detectEol(decoded)
    const content = normalizeToLf(decoded)

    return {
      realPath,
      identity: { dev: stat.dev, ino: stat.ino, nlink: stat.nlink },
      format,
      content,
      eol,
      bom,
      hash: sha256(buffer),
      mtimeMs: stat.mtimeMs,
      size: stat.size,
      readOnly: await isReadOnly(realPath)
    }
  }

  private async readStable(inputPath: string): Promise<{ realPath: string; stat: Stats; buffer: Buffer }> {
    if (/\.md$/i.test(inputPath)) throw new AppError('OPEN_UNSUPPORTED_EXT')
    for (let attempt = 0; attempt < 3; attempt++) {
      let handle: FileHandle | undefined
      let resolved = false
      try {
        const realPath = await fs.realpath(inputPath)
        resolved = true
        if (/\.md$/i.test(realPath)) throw new AppError('OPEN_UNSUPPORTED_EXT')
        const beforeOpen = await fs.stat(realPath)
        if (!beforeOpen.isFile()) throw new AppError('OPEN_IS_DIRECTORY')
        const flags = fsConstants.O_RDONLY | (process.platform === 'win32' ? 0 : fsConstants.O_NONBLOCK)
        handle = await fs.open(realPath, flags)
        const before = await handle.stat()
        if (!before.isFile()) throw new AppError('OPEN_IS_DIRECTORY')
        if (!sameIdentity(beforeOpen, before)) continue
        if (before.size > MAX_FILE_BYTES) throw new AppError('OPEN_TOO_LARGE')
        const buffer = await this.readBounded(handle, before.size)
        const length = buffer.length
        if (length > MAX_FILE_BYTES) throw new AppError('OPEN_TOO_LARGE')
        const after = await handle.stat()
        const target = await fs.realpath(inputPath)
        if (/\.md$/i.test(target)) throw new AppError('OPEN_UNSUPPORTED_EXT')
        const current = await fs.stat(target)
        if (
          target !== realPath ||
          !current.isFile() ||
          !sameMetadata(before, after) ||
          !sameMetadata(after, current) ||
          length !== after.size
        )
          continue
        return { realPath, stat: after, buffer }
      } catch (error) {
        if (error instanceof AppError) throw error
        if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
          if (attempt === 0 && !resolved) throw new AppError('OPEN_NOT_FOUND')
          continue
        }
        throw new AppError('OPEN_READ_FAILED')
      } finally {
        if (handle) await handle.close().catch(() => undefined)
      }
    }
    throw new AppError('OPEN_UNSTABLE')
  }

  /**
   * Читает не более MAX_FILE_BYTES + 1 bytes. Начинает с размера, полученного
   * из metadata, и удваивает буфер только при росте файла, чтобы обычное
   * открытие маленького документа не выделяло предельный буфер.
   */
  private async readBounded(handle: FileHandle, sizeHint: number): Promise<Buffer> {
    const limit = MAX_FILE_BYTES + 1
    let buffer = Buffer.allocUnsafe(Math.min(limit, Math.max(1, sizeHint + 1)))
    let length = 0
    while (length < limit) {
      if (length === buffer.length) {
        const grown = Buffer.allocUnsafe(Math.min(limit, buffer.length * 2))
        buffer.copy(grown, 0, 0, length)
        buffer = grown
      }
      const { bytesRead } = await handle.read(buffer, length, buffer.length - length, null)
      if (!bytesRead) break
      length += bytesRead
    }
    return buffer.subarray(0, length)
  }

  /** Безопасное чтение для watcher'а: ошибки не выбрасываются наружу. */
  async tryReadTextFile(target: string, format?: DocumentFormat): Promise<TextFileData | null> {
    try {
      return await this.readTextFile(target, format)
    } catch {
      return null
    }
  }

  /** realpath, если файл существует; иначе — realpath каталога + basename. */
  async realpathOrSelf(target: string): Promise<string> {
    try {
      return await fs.realpath(target)
    } catch {
      try {
        const dir = await fs.realpath(path.dirname(target))
        return path.join(dir, path.basename(target))
      } catch {
        return target
      }
    }
  }

  async exists(target: string): Promise<boolean> {
    try {
      await fs.access(target)
      return true
    } catch {
      return false
    }
  }

  async stat(target: string): Promise<{ exists: boolean; mtimeMs: number | null; size: number | null }> {
    try {
      const stat = await fs.stat(target)
      return { exists: true, mtimeMs: stat.mtimeMs, size: stat.size }
    } catch {
      return { exists: false, mtimeMs: null, size: null }
    }
  }

  async statStrict(
    target: string
  ): Promise<{ exists: boolean; mtimeMs: number | null; size: number | null }> {
    try {
      const stat = await fs.stat(target)
      return { exists: true, mtimeMs: stat.mtimeMs, size: stat.size }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT')
        return { exists: false, mtimeMs: null, size: null }
      throw error
    }
  }

  /** Строгая проверка hash: причина ошибки чтения сохраняется в AppError. */
  async hashFileStrict(target: string): Promise<string> {
    const { buffer } = await this.readStable(target)
    return sha256(buffer)
  }

  async hashFile(target: string): Promise<string | null> {
    try {
      return await this.hashFileStrict(target)
    } catch {
      return null
    }
  }

  /**
   * Атомарная запись: temp + fsync + rename (+ fsync каталога на POSIX).
   * Гарантирует, что при сбое исходный файл не будет частично перезаписан.
   */
  async writeAtomic(
    realPath: string,
    content: string,
    eol: Eol,
    bom: boolean,
    format: DocumentFormat = 'mermaid',
    guard?: ReplacementGuard
  ): Promise<WriteResult> {
    await this.assertDocumentTarget(realPath)
    const dir = path.dirname(realPath)
    const base = path.basename(realPath)
    const buffer = encodeContent(content, eol, bom, format)
    if (buffer.byteLength > MAX_FILE_BYTES) throw new AppError('SAVE_TOO_LARGE')

    await assertWritableIfExists(realPath)

    let mode: number | undefined
    try {
      mode = (await fs.stat(realPath)).mode
    } catch {
      mode = undefined
    }

    const tmp = path.join(dir, `.${base}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`)
    let handle: FileHandle | undefined
    let writtenStat: Stats | undefined
    const windows = process.platform === 'win32' ? guard : undefined
    windows?.trackTemporary(tmp)
    try {
      handle = await fs.open(tmp, 'wx', mode !== undefined ? mode & 0o777 : 0o666)
      await handle.writeFile(buffer)
      await handle.sync()
      writtenStat = await handle.stat()
      await handle.close()
      handle = undefined
      if (windows) await this.replaceWindows(tmp, realPath, writtenStat, buffer, windows)
      else await fs.rename(tmp, realPath)
    } catch (error) {
      if (handle) {
        await handle.close().catch(() => undefined)
        await fs.rm(tmp, { force: true }).catch(() => undefined)
      } else if (writtenStat) {
        const remaining = await fs.lstat(tmp).catch(() => null)
        if (remaining?.isFile() && sameIdentity(writtenStat, remaining))
          await fs.rm(tmp, { force: true }).catch(() => undefined)
      }
      if (error instanceof AppError) throw error
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EACCES' || code === 'EPERM') throw new AppError('SAVE_EACCES')
      if (code === 'ENOSPC') throw new AppError('SAVE_ENOSPC')
      if (code === 'EROFS') throw new AppError('SAVE_EROFS')
      if (code === 'ENOENT') throw new AppError('SAVE_ENOENT')
      if (code === 'EISDIR') throw new AppError('SAVE_EISDIR')
      throw new AppError('SAVE_UNKNOWN')
    }

    // fsync каталога — чтобы переименование пережило сбой питания (POSIX).
    if (process.platform !== 'win32') {
      try {
        const dirHandle = await fs.open(dir, 'r')
        await dirHandle.sync()
        await dirHandle.close()
      } catch {
        /* best effort */
      }
    }

    // Проверку доступности после rename сохраняем, но metadata принадлежит нашим bytes.
    await fs.stat(realPath)
    return {
      path: realPath,
      mtimeMs: writtenStat.mtimeMs,
      size: writtenStat.size,
      hash: sha256(buffer),
      eol,
      bom
    }
  }

  private async replaceWindows(
    tmp: string,
    target: string,
    written: Stats,
    buffer: Buffer,
    guard: ReplacementGuard
  ): Promise<void> {
    const started = performance.now()
    for (let attempt = 0; ; attempt++) {
      let failure: NodeJS.ErrnoException | undefined
      await guard.exclusive(async () => {
        // Даже первая попытка могла ждать чтения другого пути при Save As.
        await this.verifyReplacement(target, guard.expected)
        try {
          await fs.rename(tmp, target)
        } catch (error) {
          failure = error as NodeJS.ErrnoException
        }
      })
      if (!failure) return
      const { code } = failure
      this.logger?.warn('doc.rename_failed', {
        code,
        attempt: attempt + 1,
        elapsedMs: Math.round(performance.now() - started)
      })
      const wait = RENAME_DELAYS_MS[attempt]
      if (wait === undefined || (code !== 'EPERM' && code !== 'EACCES' && code !== 'EBUSY')) throw failure
      // При ошибке после фактической замены нельзя повторять уже выполненную запись.
      await delay(wait)
      const staged = await this.readStable(tmp).catch(() => null)
      if (
        !staged ||
        staged.realPath !== tmp ||
        !sameIdentity(written, staged.stat) ||
        !staged.buffer.equals(buffer)
      )
        throw failure
    }
  }

  private async verifyReplacement(target: string, expected: ReplacementGuard['expected']): Promise<void> {
    const current = await fs.lstat(target).catch((error: NodeJS.ErrnoException) => {
      if (error.code === 'ENOENT') return null
      throw error
    })
    if (!current && !expected) return
    if (!current?.isFile() || !expected) throw new AppError('SAVE_CONFLICT')
    const file = await this.readStable(target).catch((error) => {
      if (error instanceof AppError && error.code === 'OPEN_NOT_FOUND') throw new AppError('SAVE_CONFLICT')
      throw error
    })
    if (
      file.realPath !== target ||
      file.stat.mtimeMs !== expected.mtimeMs ||
      sha256(file.buffer) !== expected.hash
    )
      throw new AppError('SAVE_CONFLICT')
    try {
      await fs.access(target, fsConstants.W_OK)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') throw new AppError('SAVE_CONFLICT')
      throw error
    }
  }

  async writeBinaryAtomic(realPath: string, data: Uint8Array): Promise<{ path: string; size: number }> {
    await assertWritableIfExists(realPath)

    const dir = path.dirname(realPath)
    const base = path.basename(realPath)
    const tmp = path.join(dir, `.${base}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`)
    try {
      await fs.writeFile(tmp, data)
      await fs.rename(tmp, realPath)
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined)
      const code = (error as NodeJS.ErrnoException).code
      if (code === 'EACCES' || code === 'EPERM') throw new AppError('SAVE_EACCES')
      if (code === 'ENOSPC') throw new AppError('SAVE_ENOSPC')
      throw new AppError('SAVE_UNKNOWN')
    }
    const stat = await fs.stat(realPath)
    return { path: realPath, size: stat.size }
  }
}

/**
 * Проверяет, что существующий файл доступен для записи. Атомарная замена через rename
 * обошла бы режим «только чтение» (важно для ожиданий пользователя и спецификации §7.5).
 */
async function assertWritableIfExists(target: string): Promise<void> {
  try {
    await fs.access(target)
  } catch {
    return
  }
  try {
    await fs.access(target, fsConstants.W_OK)
  } catch {
    throw new AppError('SAVE_EACCES')
  }
}

async function isReadOnly(target: string): Promise<boolean> {
  try {
    await fs.access(target, fsConstants.W_OK)
    return false
  } catch {
    return true
  }
}
