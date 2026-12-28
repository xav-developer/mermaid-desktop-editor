import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { launchApp, activeTab } from './helpers'
import { withReadDenied } from '../helpers/withReadDenied'

interface RendererProbe {
  __MDE_TEST__: { openPath: (path: string) => Promise<unknown>; save: () => Promise<boolean> }
}

test('recovery IPC: unreadable/corrupt JSON не заменяется; очередь и ENOENT остаются рабочими', async () => {
  test.skip(process.getuid?.() === 0, 'root обходит запрет чтения POSIX')
  const run = await launchApp()
  const id = randomUUID()
  const file = path.join(run.userData, 'recovery', `${id}.json`)
  const request = {
    docId: id,
    path: null,
    format: 'mermaid' as const,
    content: 'replacement',
    eol: 'lf' as const,
    bom: false,
    baseHash: null,
    mtimeMs: null
  }
  const bytes = JSON.stringify({
    ...request,
    path: '/legacy.MD',
    format: 'markdown',
    content: '\uFEFF# prose\r\n```mermaid\nA-->B\n```\n```mermaid\nunclosed',
    sequence: 123,
    savedAt: 1,
    unknown: { preserve: true },
    view: { blocks: { source: 'legacy metadata', entries: [] } }
  })
  const write = () => run.page.evaluate((request) => window.api.recovery.write(request), request)
  try {
    await fs.mkdir(path.dirname(file), { recursive: true })
    await fs.writeFile(file, bytes)
    expect(await write()).toEqual({ ok: false, code: 'WRITE_FAILED' })
    await run.app.evaluate((_, target) => {
      const fs = process.getBuiltinModule('node:fs')!
      const read = fs.promises.readFile
      fs.promises.readFile = (async (...args: Parameters<typeof read>) => {
        if (String(args[0]) === target) {
          fs.promises.readFile = read
          throw Object.assign(new Error('fixture read EIO'), { code: 'EIO' })
        }
        return read(...args)
      }) as typeof read
    }, file)
    expect(await write()).toEqual({ ok: false, code: 'WRITE_FAILED' })
    expect(await fs.readFile(file, 'utf8')).toBe(bytes)
    await withReadDenied(file, async (code, mode) => {
      await expect(fs.readFile(file)).rejects.toMatchObject({ code })
      expect(await run.page.evaluate((id) => window.api.recovery.read(id), id)).toBeNull()
      expect(await write()).toEqual({ ok: false, code: 'WRITE_FAILED' })
      expect((await fs.stat(file)).mode & 0o777).toBe(mode)
    })
    expect(await fs.readFile(file, 'utf8')).toBe(bytes)
    for (const corrupt of ['{', 'null', JSON.stringify({ ...request, eol: 'invalid' })]) {
      await fs.writeFile(file, corrupt)
      if (process.platform !== 'win32') await fs.chmod(file, 0o640)
      const mode = process.platform === 'win32' ? (await fs.stat(file)).mode & 0o777 : 0o640
      expect(await write()).toEqual({ ok: false, code: 'WRITE_FAILED' })
      expect(await fs.readFile(file, 'utf8')).toBe(corrupt)
      expect((await fs.stat(file)).mode & 0o777).toBe(mode)
    }
    expect(await fs.readdir(path.dirname(file))).toEqual([`${id}.json`])
    await fs.writeFile(file, JSON.stringify({ ...request, format: undefined, content: 'old Mermaid' }))
    expect(await write()).toEqual({ ok: true })
    expect(await run.page.evaluate((id) => window.api.recovery.read(id), id)).toMatchObject({
      content: 'replacement',
      restorable: true
    })
    await run.page.evaluate((id) => window.api.recovery.drop(id), id)
    await expect(fs.access(file)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(await write()).toEqual({ ok: true })
  } finally {
    await run.close()
  }
})

test('обычный Save отвергает подменённый canonical target .MD, сохраняя buffer и bytes', async () => {
  const run = await launchApp()
  try {
    const source = path.join(await fs.realpath(run.workDir), 'source.mmd')
    const markdown = path.join(await fs.realpath(run.workDir), 'original.MD')
    const bytes = '\uFEFF# user\r\n```mermaid\nA-->B\n```\n'
    await fs.writeFile(source, 'flowchart LR\nA-->B')
    await fs.writeFile(markdown, bytes)
    await run.page.evaluate(
      (source) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(source),
      source
    )
    await run.page.locator('.cm-content').fill('flowchart LR\nA-->LOCAL')
    await fs.unlink(source)
    await fs.symlink(markdown, source)
    expect(await run.page.evaluate(() => (window as unknown as RendererProbe).__MDE_TEST__.save())).toBe(
      false
    )
    expect(await activeTab(run.page)).toMatchObject({
      content: 'flowchart LR\nA-->LOCAL',
      saveState: 'error'
    })
    expect(await fs.readFile(markdown, 'utf8')).toBe(bytes)
    expect(await fs.readlink(source)).toBe(markdown)
  } finally {
    await run.close()
  }
})
