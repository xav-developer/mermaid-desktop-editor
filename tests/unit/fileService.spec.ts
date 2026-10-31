import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { FileService, detectEol, encodeContent, normalizeToLf } from '../../src/main/services/FileService'

let dir: string
const service = new FileService()

beforeEach(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-fs-'))
})

afterEach(async () => {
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

  it('does not corrupt the target on write errors', async () => {
    const file = path.join(dir, 'readonly.mmd')
    await fs.writeFile(file, 'original')
    await fs.chmod(file, 0o444)
    if (process.platform !== 'win32') {
      await expect(service.writeAtomic(file, 'changed', 'lf', false)).rejects.toBeTruthy()
      expect(await fs.readFile(file, 'utf8')).toBe('original')
    }
    await fs.chmod(file, 0o644)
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
  })
})
