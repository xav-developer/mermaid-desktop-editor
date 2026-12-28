import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import {
  FileService,
  detectEol,
  encodeContent,
  normalizeToLf,
  sha256
} from '../../src/main/services/FileService'
import { MAX_FILE_BYTES } from '../../src/shared/constants'

let dir: string
const service = new FileService()

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-fs-'))
})

afterEach(async () => {
  vi.restoreAllMocks()
  await fs.rm(dir, { recursive: true, force: true })
})

describe('FileService', () => {
  it('detects EOL', () => {
    expect(detectEol('a\nb\nc')).toBe('lf')
    expect(detectEol('a\r\nb\r\nc')).toBe('crlf')
    expect(detectEol('a\r\nb\nc\n')).toBe('lf')
    expect(normalizeToLf('a\r\nb')).toBe('a\nb')
  })

  it('encodes CRLF and BOM', () => {
    const lf = encodeContent('a\nb', 'lf', false)
    expect(lf.toString('utf8')).toBe('a\nb')
    const crlf = encodeContent('a\nb', 'crlf', false)
    expect(crlf.toString('utf8')).toBe('a\r\nb')
    const bom = encodeContent('a', 'lf', true)
    expect([...bom.subarray(0, 3)]).toEqual([0xef, 0xbb, 0xbf])
  })

  it('reads UTF-8 with BOM and keeps EOL', async () => {
    const file = path.join(dir, 'a.mmd')
    await fs.writeFile(
      file,
      Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from('flowchart TD\r\n A-->B')])
    )
    const data = await service.readTextFile(file)
    expect(data.bom).toBe(true)
    expect(data.eol).toBe('crlf')
    expect(data.content).toBe('flowchart TD\n A-->B')
    expect(data.size).toBeGreaterThan(0)
    expect(data.hash).toMatch(/^[0-9a-f]{64}$/)
  })

  it('rejects UTF-16 and binary files', async () => {
    const utf16 = path.join(dir, 'u16.mmd')
    await fs.writeFile(utf16, Buffer.from([0xff, 0xfe, 0x41, 0x00]))
    await expect(service.readTextFile(utf16)).rejects.toMatchObject({ code: 'OPEN_UTF16' })

    const binary = path.join(dir, 'bin.mmd')
    await fs.writeFile(binary, Buffer.from([0x41, 0x00, 0x42, 0x00]))
    await expect(service.readTextFile(binary)).rejects.toMatchObject({ code: 'OPEN_BINARY' })

    const big = path.join(dir, 'big.mmd')
    await fs.writeFile(big, Buffer.alloc(10 * 1024 * 1024 + 1, 0x41))
    await expect(service.readTextFile(big)).rejects.toMatchObject({ code: 'OPEN_TOO_LARGE' })
  })

  it('rejects invalid UTF-8', async () => {
    const file = path.join(dir, 'bad.mmd')
    await fs.writeFile(file, Buffer.from([0xc3, 0x28]))
    await expect(service.readTextFile(file)).rejects.toMatchObject({ code: 'OPEN_NOT_UTF8' })
  })

  it('принимает точный лимит и вычисляет hash сырых bytes без UTF-8 validation', async () => {
    const target = path.join(dir, 'limit.mmd')
    const bytes = Buffer.alloc(MAX_FILE_BYTES, 65)
    await fs.writeFile(target, bytes)
    const result = await service.readTextFile(target)
    expect(result.size).toBe(MAX_FILE_BYTES)
    expect(result.hash).toBe(sha256(bytes))
    expect(await service.hashFile(target)).toBe(sha256(bytes))
    expect(await service.hashFileStrict(target)).toBe(sha256(bytes))
    const binary = Buffer.from([0xff, 0xfe, 0])
    await fs.writeFile(target, binary)
    expect(await service.hashFile(target)).toBe(sha256(binary))
  })

  it('отклоняет рост до MAX_FILE_BYTES + 1, включая hashFile', async () => {
    const target = path.join(dir, 'grow-limit.mmd')
    await fs.writeFile(target, Buffer.alloc(MAX_FILE_BYTES, 65))
    const open = fs.open.bind(fs)
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...args)
      const read = handle.read.bind(handle)
      let appended = false
      vi.spyOn(handle, 'read').mockImplementation((async (
        buffer: Buffer,
        offset: number,
        length: number,
        position: number | null
      ) => {
        if (!appended) {
          appended = true
          await fs.appendFile(target, 'B')
        }
        return read(buffer, offset, length, position)
      }) as typeof handle.read)
      return handle
    })

    await expect(service.readTextFile(target)).rejects.toMatchObject({ code: 'OPEN_TOO_LARGE' })
    expect(await service.hashFile(target)).toBeNull()
    await expect(service.hashFileStrict(target)).rejects.toMatchObject({ code: 'OPEN_TOO_LARGE' })
  })

  it('writes atomically and preserves content', async () => {
    const file = path.join(dir, 'out.mmd')
    const result = await service.writeAtomic(file, 'flowchart TD\n A-->B', 'crlf', true)
    const raw = await fs.readFile(file)
    expect(raw.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]))
    expect(raw.subarray(3).toString('utf8')).toBe('flowchart TD\r\n A-->B')
    expect(result.size).toBe(raw.length)
    const leftovers = (await fs.readdir(dir)).filter((name) => name.endsWith('.tmp'))
    expect(leftovers).toEqual([])
  })

  it('не перезаписывает файл в режиме только для чтения', async () => {
    const file = path.join(dir, 'readonly.mmd')
    await fs.writeFile(file, 'original')
    await fs.chmod(file, 0o444)
    try {
      expect((await service.readTextFile(file)).readOnly).toBe(true)
      await expect(service.writeAtomic(file, 'changed', 'lf', false)).rejects.toMatchObject({
        code: 'SAVE_EACCES'
      })
      expect(await fs.readFile(file, 'utf8')).toBe('original')
    } finally {
      await fs.chmod(file, 0o644)
    }
  })

  it('resolves realpath for symlinks', async () => {
    const target = path.join(dir, 'target.mmd')
    const link = path.join(dir, 'link.mmd')
    await fs.writeFile(target, 'flowchart LR\n A-->B')
    await fs.symlink(target, link)
    const data = await service.readTextFile(link)
    expect(data.realPath).toBe(await fs.realpath(target))
  })

  it('reports non-existent files', async () => {
    const missing = path.join(dir, 'missing.mmd')
    await expect(service.readTextFile(missing)).rejects.toMatchObject({ code: 'OPEN_NOT_FOUND' })
    expect(await service.stat(missing)).toEqual({ exists: false, mtimeMs: null, size: null })
    expect(await service.statStrict(missing)).toEqual({ exists: false, mtimeMs: null, size: null })
  })

  it('propagates stat errors other than ENOENT in strict mode', async () => {
    const error = Object.assign(new Error('I/O error'), { code: 'EIO' })
    const stat = vi.spyOn(fs, 'stat').mockRejectedValueOnce(error)
    try {
      await expect(service.statStrict(path.join(dir, 'file.mmd'))).rejects.toBe(error)
    } finally {
      stat.mockRestore()
    }
  })

  it('при коротких чтениях продолжает до EOF и закрывает handle', async () => {
    const target = path.join(dir, 'short.mmd')
    await fs.writeFile(target, 'abcdef')
    const open = fs.open.bind(fs)
    let closed = 0
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...args)
      const read = handle.read.bind(handle)
      const close = handle.close.bind(handle)
      vi.spyOn(handle, 'read').mockImplementation((async (
        buffer: Buffer,
        offset: number,
        length: number,
        position: number | null
      ) => read(buffer, offset, Math.min(length, 2), position)) as typeof handle.read)
      vi.spyOn(handle, 'close').mockImplementation(async () => {
        closed++
        await close()
      })
      return handle
    })
    expect(await service.readTextFile(target)).toMatchObject({ content: 'abcdef', size: 6 })
    expect(closed).toBe(1)
  })

  it('не выделяет предельный буфер при чтении маленького файла', async () => {
    const target = path.join(dir, 'small.mmd')
    const content = 'flowchart TD\n A-->B'
    await fs.writeFile(target, content)
    const readTextFile = vi.spyOn(service, 'readTextFile')
    const allocUnsafe = Buffer.allocUnsafe.bind(Buffer)
    const allocUnsafeSlow = Buffer.allocUnsafeSlow.bind(Buffer)
    const allocations: number[] = []
    const allocUnsafeSpy = vi.spyOn(Buffer, 'allocUnsafe').mockImplementation((size: number) => {
      allocations.push(size)
      return allocUnsafe(size)
    })
    const allocUnsafeSlowSpy = vi.spyOn(Buffer, 'allocUnsafeSlow').mockImplementation((size: number) => {
      allocations.push(size)
      return allocUnsafeSlow(size)
    })

    const result = await service.readTextFile(target)
    const hash = await service.hashFile(target)
    allocUnsafeSpy.mockRestore()
    allocUnsafeSlowSpy.mockRestore()

    expect(readTextFile).toHaveBeenCalledTimes(1)
    expect(result.content).toBe('flowchart TD\n A-->B')
    expect(hash).toBe(sha256(Buffer.from(content)))
    // readBounded не должен выделять больше, чем нужно для хранения файла и
    // одного байта проверки превышения; служебных крупных аллокаций здесь нет.
    expect(allocations.length).toBeGreaterThan(0)
    expect(Math.max(...allocations)).toBeLessThanOrEqual(Buffer.byteLength(content) + 1)
    expect(Math.max(...allocations)).toBeLessThan(MAX_FILE_BYTES)
  })

  it('ограничивает чтение при росте файла, включая hashFile', async () => {
    const target = path.join(dir, 'growing.mmd')
    const open = fs.open.bind(fs)
    let bytes = 0
    let closed = 0
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...args)
      const read = handle.read.bind(handle)
      const close = handle.close.bind(handle)
      let first = true
      vi.spyOn(handle, 'read').mockImplementation((async (
        buffer: Buffer,
        offset: number,
        length: number,
        position: number | null
      ) => {
        if (first) {
          first = false
          await fs.writeFile(target, Buffer.alloc(MAX_FILE_BYTES + 10, 65))
        }
        const result = await read(buffer, offset, length, position)
        bytes += result.bytesRead
        return result
      }) as typeof handle.read)
      vi.spyOn(handle, 'close').mockImplementation(async () => {
        closed++
        await close()
      })
      return handle
    })
    await fs.writeFile(target, 'a')
    await expect(service.readTextFile(target)).rejects.toMatchObject({ code: 'OPEN_TOO_LARGE' })
    expect(bytes).toBe(MAX_FILE_BYTES + 1)
    await fs.writeFile(target, 'a')
    bytes = 0
    expect(await service.hashFile(target)).toBeNull()
    expect(bytes).toBe(MAX_FILE_BYTES + 1)
    expect(closed).toBe(2)
  })

  it('ограничивает нестабильное чтение тремя попытками и закрывает каждый handle', async () => {
    const target = path.join(dir, 'unstable.mmd')
    await fs.writeFile(target, 'abc')
    const open = fs.open.bind(fs)
    let attempts = 0
    let closed = 0
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      attempts++
      const handle = await open(...args)
      const stat = handle.stat.bind(handle)
      const close = handle.close.bind(handle)
      let calls = 0
      vi.spyOn(handle, 'stat').mockImplementation(async () => {
        const result = await stat()
        if (++calls === 2) result.mtimeMs++
        return result
      })
      vi.spyOn(handle, 'close').mockImplementation(async () => {
        closed++
        await close()
      })
      return handle
    })
    await expect(service.readTextFile(target)).rejects.toMatchObject({ code: 'OPEN_UNSTABLE' })
    expect(attempts).toBe(3)
    expect(closed).toBe(3)
  })

  // На Windows rename поверх открытой цели может вернуть EPERM.
  it.each(process.platform === 'win32' ? ['до'] : ['до', 'после'])(
    'повторяет чтение при замене пути через rename %s первого open',
    async (when) => {
      const target = path.join(dir, 'replace.mmd')
      const replacement = path.join(dir, 'replacement.mmd')
      await fs.writeFile(target, 'old')
      await fs.writeFile(replacement, 'new content')
      const originalIno = (await fs.stat(target)).ino
      const replacementIno = (await fs.stat(replacement)).ino
      const open = fs.open.bind(fs)
      const opening = vi.spyOn(fs, 'open').mockImplementationOnce(async (...args) => {
        if (when === 'до') {
          await fs.rename(replacement, target)
          return open(...args)
        }
        const handle = await open(...args)
        await fs.rename(replacement, target)
        return handle
      })
      const result = await service.readTextFile(target)
      expect(result.content).toBe('new content')
      expect(result.identity.ino).not.toBe(originalIno)
      expect(result.identity.ino).toBe(replacementIno)
      expect(result.identity.ino).toBe((await fs.stat(target)).ino)
      expect(opening).toHaveBeenCalledTimes(2)
    }
  )

  it('не принимает перенаправленный symlink на Markdown', async () => {
    const target = path.join(dir, 'original.mmd')
    const markdown = path.join(dir, 'other.md')
    const link = path.join(dir, 'link.mmd')
    await fs.writeFile(target, 'old')
    await fs.writeFile(markdown, 'new')
    await fs.symlink(target, link)
    const open = fs.open.bind(fs)
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...args)
      await fs.unlink(link)
      await fs.symlink(markdown, link)
      return handle
    })
    await expect(service.readTextFile(link)).rejects.toMatchObject({ code: 'OPEN_UNSUPPORTED_EXT' })
  })

  it('закрывает handle при ошибке чтения', async () => {
    const target = path.join(dir, 'error.mmd')
    await fs.writeFile(target, 'abc')
    const open = fs.open.bind(fs)
    let closed = false
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...args)
      const close = handle.close.bind(handle)
      vi.spyOn(handle, 'read').mockRejectedValue(new Error('EIO'))
      vi.spyOn(handle, 'close').mockImplementation(async () => {
        closed = true
        await close()
      })
      return handle
    })
    await expect(service.readTextFile(target)).rejects.toMatchObject({ code: 'OPEN_READ_FAILED' })
    expect(closed).toBe(true)
  })

  it('не теряет результат чтения, если close отклоняется', async () => {
    const target = path.join(dir, 'close-error.mmd')
    await fs.writeFile(target, 'abc')
    const open = fs.open.bind(fs)
    let opens = 0
    let closes = 0
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      opens++
      const handle = await open(...args)
      const close = handle.close.bind(handle)
      vi.spyOn(handle, 'close').mockImplementation(async () => {
        closes++
        await close()
        throw new Error('close failed')
      })
      return handle
    })

    expect(await service.readTextFile(target)).toMatchObject({ content: 'abc', size: 3 })
    await fs.writeFile(target, Buffer.alloc(MAX_FILE_BYTES + 1, 65))
    await expect(service.readTextFile(target)).rejects.toMatchObject({ code: 'OPEN_TOO_LARGE' })
    expect(opens).toBe(2)
    expect(closes).toBe(2)
  })

  it('повторяет чтение после изменения того же inode', async () => {
    const target = path.join(dir, 'modified.mmd')
    await fs.writeFile(target, 'old')
    const open = fs.open.bind(fs)
    let attempts = 0
    vi.spyOn(fs, 'open').mockImplementation(async (...args) => {
      const handle = await open(...args)
      if (++attempts === 1) {
        const read = handle.read.bind(handle)
        let first = true
        vi.spyOn(handle, 'read').mockImplementation((async (
          buffer: Buffer,
          offset: number,
          length: number,
          position: number | null
        ) => {
          if (first) {
            first = false
            await fs.writeFile(target, 'new')
            await fs.utimes(target, new Date(1000), new Date(1000))
          }
          return read(buffer, offset, length, position)
        }) as typeof handle.read)
      }
      return handle
    })
    expect(await service.readTextFile(target)).toMatchObject({ content: 'new', size: 3 })
    expect(attempts).toBe(2)
  })

  it.each(process.platform === 'win32' ? ['каталог'] : ['каталог', 'FIFO'])(
    'отклоняет %s до вызова open',
    async (kind) => {
      const target = path.join(dir, 'not-a-file.mmd')
      if (kind === 'FIFO') await promisify(execFile)('mkfifo', [target])
      else await fs.mkdir(target)
      const open = vi.spyOn(fs, 'open')
      await expect(service.readTextFile(target)).rejects.toMatchObject({ code: 'OPEN_IS_DIRECTORY' })
      expect(open).not.toHaveBeenCalled()
    }
  )
})
