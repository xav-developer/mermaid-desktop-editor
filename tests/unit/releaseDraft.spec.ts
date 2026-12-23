import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { runDraft } from '../../scripts/release-draft.mjs'

const sha = 'a'.repeat(40)
const tag = 'v0.5.0'
const sumsName = 'SHA256SUMS.txt'
const prefix = 'Mermaid-Desktop-Editor-0.5.0-'
const binaries = [
  { id: 11, name: `${prefix}linux-x86_64.AppImage`, bytes: Buffer.from('\x7fELF...') },
  { id: 12, name: `${prefix}mac-arm64.dmg`, bytes: Buffer.concat([Buffer.from('.koly'), Buffer.alloc(508)]) },
  { id: 13, name: `${prefix}win-x64.exe`, bytes: Buffer.from('MZ...') }
]
const files = binaries.map(({ id, name, bytes }) => ({
  id,
  name,
  size: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex')
}))
const sumLine = (file: (typeof files)[number]) => `${file.sha256}  ${file.name}\n`
const checksum = { id: 14, name: sumsName, bytes: Buffer.from(files.map(sumLine).join('')) }
const candidate = { tag, sha, draftId: 7, files, sumsId: checksum.id }
const builds = {
  linux: JSON.stringify(files[0]),
  mac: JSON.stringify(files[1]),
  win: JSON.stringify(files[2])
}
const approval = {
  GITHUB_EVENT_NAME: 'workflow_dispatch',
  RELEASE_PUBLISH: 'true',
  RELEASE_ACCEPTED: JSON.stringify(candidate)
}
const dirs: string[] = []
afterEach(() => {
  vi.restoreAllMocks()
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), 'mde-release-test-'))
  dirs.push(dir)
  const output = join(dir, 'outputs')
  const summary = join(dir, 'summary')
  const env = {
    GH_TOKEN: 'test',
    GITHUB_REPOSITORY: 'owner/project',
    GITHUB_EVENT_NAME: 'push',
    GITHUB_OUTPUT: output,
    GITHUB_STEP_SUMMARY: summary,
    RELEASE_TAG: tag,
    RELEASE_SHA: sha,
    RELEASE_DRAFT_ID: '7',
    RELEASE_PLATFORM: 'win',
    RELEASE_BUILDS: JSON.stringify(builds)
  }
  writeFileSync(join(dir, files[2]!.name), binaries[2]!.bytes)
  writeFileSync(join(dir, sumsName), sumLine(files[2]!))
  const state = {
    release: { id: 7, draft: true, tag_name: tag },
    exists: true,
    status: 200,
    sha,
    failGit: '',
    assets: [...binaries, checksum].map(({ id, name, bytes }) => ({
      id,
      name,
      size: bytes.length,
      digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
      state: 'uploaded',
      bytes
    })),
    writes: [] as string[],
    onDelete: () => {},
    onDownload: () => {}
  }
  const git = (args: string[]) => {
    if (args[0] === state.failGit) throw new Error('git failed')
    if (args[0] === 'fetch') {
      expect(args).toEqual(['fetch', '--force', '--no-tags', 'origin', `refs/tags/${tag}:refs/tags/${tag}`])
      return ''
    }
    expect(args).toEqual(['rev-parse', '--verify', `refs/tags/${tag}^{commit}`])
    return state.sha
  }
  const request = async (url: string, options: RequestInit) => {
    const { pathname, hostname, searchParams } = new URL(url)
    const path = pathname.replace('/repos/owner/project/releases', '')
    const method = options.method!
    if (method !== 'GET') state.writes.push(`${method} ${path}`)
    if (state.status !== 200) return new Response(null, { status: state.status })
    if (!path && method === 'GET') return Response.json(state.exists ? [state.release] : [])
    if (!path && method === 'POST') {
      expect(JSON.parse(String(options.body))).toMatchObject({
        tag_name: tag,
        target_commitish: sha,
        draft: true,
        body: readFileSync('.github/release-notes.md', 'utf8')
      })
      state.exists = true
      return Response.json(state.release)
    }
    if (!state.exists) return new Response(null, { status: 404 })
    if (path === '/7' && method === 'GET') return Response.json(state.release)
    if (path === '/7' && method === 'PATCH') {
      const changes = JSON.parse(String(options.body))
      if ('draft' in changes) expect(changes).toEqual({ draft: false })
      else expect(changes).toEqual({ body: readFileSync('.github/release-notes.md', 'utf8') })
      Object.assign(state.release, changes)
      return Response.json(state.release)
    }
    if (path === '/7/assets' && method === 'GET') {
      expect(searchParams.get('per_page')).toBe('100')
      return Response.json(state.assets.map(({ bytes: _, ...asset }) => asset))
    }
    if (path === '/7/assets' && method === 'POST') {
      expect(hostname).toBe('uploads.github.com')
      const bytes = Buffer.from(options.body as Uint8Array)
      const name = searchParams.get('name')!
      const asset = {
        name,
        bytes,
        id: 20 + state.writes.length,
        size: bytes.length,
        digest: `sha256:${createHash('sha256').update(bytes).digest('hex')}`,
        state: 'uploaded'
      }
      state.assets.push(asset)
      return Response.json(asset)
    }
    const index = state.assets.findIndex(({ id }) => path === `/assets/${id}`)
    if (index >= 0 && method === 'DELETE') {
      state.assets.splice(index, 1)
      state.onDelete()
      return new Response(null, { status: 204 })
    }
    if (index >= 0 && method === 'GET') {
      expect(options.headers).toMatchObject({ Accept: 'application/octet-stream' })
      const bytes = state.assets[index]!.bytes
      state.onDownload()
      return new Response(new Uint8Array(bytes))
    }
    throw new Error(`Неожиданный запрос ${method} ${url}`)
  }
  const run = (action: Parameters<typeof runDraft>[0], extra = {}) =>
    runDraft(action, { ...env, ...extra }, request, git, dir)
  return { state, run, output, summary }
}

describe('prepare', () => {
  it.each([true, false])('создаёт или обновляет только draft с release notes: exists=%s', async (exists) => {
    const { state, run, output } = fixture()
    state.exists = exists
    await run('prepare')
    expect(state.writes).toEqual([exists ? 'PATCH /7' : 'POST '])
    expect(readFileSync(output, 'utf8')).toBe('draft_id=7\n')
    expect(state.release.draft).toBe(true)
  })
  it('не создаёт draft для отсутствующего тега', async () => {
    const { state, run } = fixture()
    state.exists = false
    state.failGit = 'fetch'
    await expect(run('prepare')).rejects.toThrow('git failed')
    expect(state.writes).toEqual([])
  })
  it('отличает публикацию и отказ API от отсутствия релиза', async () => {
    const { state, run } = fixture()
    state.release.draft = false
    await expect(run('prepare')).rejects.toThrow('опубликован')
    state.status = 403
    await expect(run('prepare')).rejects.toThrow('403')
    expect(state.writes).toEqual([])
  })
  it('для публикации только подтверждает исходный ID, не обновляя notes', async () => {
    const { state, run, output } = fixture()
    await run('prepare', approval)
    expect(readFileSync(output, 'utf8')).toBe('draft_id=7\n')
    state.exists = false
    await expect(run('prepare', approval)).rejects.toThrow('404')
    expect(state.writes).toEqual([])
  })
})

describe.each(['build', 'finalize', 'publish'] as const)('повтор %s', (action) => {
  it.each([
    ['релиз опубликован', { release: { id: 7, draft: false, tag_name: tag } }],
    ['draft пересоздан', { release: { id: 8, draft: true, tag_name: tag } }],
    ['тег draft изменён', { release: { id: 7, draft: true, tag_name: 'v0.5.1' } }],
    ['draft отсутствует', { exists: false }],
    ['тег перемещён', { sha: 'b'.repeat(40) }],
    ['ошибка чтения', { status: 403 }],
    ['ошибка fetch', { failGit: 'fetch' }],
    ['ошибка разрешения SHA', { failGit: 'rev-parse' }]
  ])('ноль изменений: %s', async (_, change) => {
    const { state, run } = fixture()
    Object.assign(state, change)
    await expect(run(action, action === 'publish' ? approval : {})).rejects.toThrow()
    expect(state.writes).toEqual([])
  })
})

describe('сборка и приёмка draft', () => {
  it('разрешает первую загрузку одной платформы и не дополняет неполный комплект суммами', async () => {
    const { state, run } = fixture()
    state.assets = []
    await run('build')
    expect(state.assets.map((item) => item.name)).toEqual([files[2]!.name])
    await expect(run('finalize')).rejects.toThrow('Отсутствует')
    expect(state.writes).toEqual(['POST /7/assets'])
  })
  it('создаёт суммы при первом finalize и сверяет их при повторе', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {})
    const { state, run } = fixture()
    state.assets.pop()
    await run('finalize')
    await run('finalize')
    expect(state.writes).toEqual(['POST /7/assets', 'DELETE /assets/21', 'POST /7/assets'])
    expect(state.assets.at(-1)?.bytes).toEqual(checksum.bytes)
    expect(state.release.draft).toBe(true)
  })
  it('повтор одной платформы сохраняет другие outputs; finalize ждёт отдельной приёмки', async () => {
    const { state, run, output, summary } = fixture()
    const log = vi.spyOn(console, 'log').mockImplementation(() => {})
    await run('build')
    expect(state.writes).toEqual(['DELETE /assets/13', 'POST /7/assets'])
    const win = readFileSync(output, 'utf8').trim().slice('win='.length)
    expect(JSON.parse(win)).toEqual({ ...files[2], id: 22 })
    await expect(run('finalize')).rejects.toThrow('изменено')
    expect(log).not.toHaveBeenCalled()
    await run('finalize', { RELEASE_BUILDS: JSON.stringify({ ...builds, win }) })
    expect(state.writes.slice(2)).toEqual(['DELETE /assets/14', 'POST /7/assets'])
    expect(state.assets.at(-1)?.bytes).toEqual(checksum.bytes)
    expect(state.release.draft).toBe(true)
    const accepted = readFileSync(summary, 'utf8')
      .split('\n')
      .find((line) => line.startsWith('{'))!
    expect(log).toHaveBeenCalledWith(`RELEASE_CANDIDATE=${accepted}`)
    expect(JSON.parse(accepted)).toEqual({
      ...candidate,
      files: [...files.slice(0, 2), JSON.parse(win)],
      sumsId: 24
    })
    await expect(run('publish', approval)).rejects.toThrow()
    await run('publish', { ...approval, RELEASE_ACCEPTED: accepted })
    expect(state.writes.slice(4)).toEqual(['PATCH /7'])
    expect(state.release.draft).toBe(false)
  })
  it('не загружает файл после смены SHA между DELETE и POST', async () => {
    const { state, run } = fixture()
    state.onDelete = () => {
      state.sha = 'b'.repeat(40)
    }
    await expect(run('build')).rejects.toThrow('переместился')
    expect(state.writes).toEqual(['DELETE /assets/13'])
  })
  it('не создаёт sums при изменении draft во время скачивания', async () => {
    const { state, run } = fixture()
    state.assets.pop()
    state.onDownload = () => {
      state.release.draft = false
    }
    await expect(run('finalize')).rejects.toThrow('опубликован')
    expect(state.writes).toEqual([])
  })
  it.each(['пропуск', 'повтор', 'три exe', 'версия', 'лишний', 'размер', 'байты', 'статус'])(
    'не принимает неверный комплект: %s',
    async (reason) => {
      const { state, run } = fixture()
      const first = state.assets[0]!
      if (reason === 'пропуск') state.assets.shift()
      if (reason === 'повтор') first.name = files[1]!.name
      if (reason === 'три exe') {
        first.name = `${prefix}win-x86.exe`
        state.assets[1]!.name = `${prefix}win-arm64.exe`
      }
      if (reason === 'версия') first.name = first.name.replace('0.5.0', '0.4.0')
      if (reason === 'лишний') state.assets.push({ ...first, id: 20, name: 'extra.txt' })
      if (reason === 'размер') first.size++
      if (reason === 'байты') first.bytes = Buffer.from('\x7fELF..!')
      if (reason === 'статус') first.state = 'open'
      await expect(run('finalize')).rejects.toThrow()
      await expect(run('publish', approval)).rejects.toThrow()
      expect(state.writes).toEqual([])
    }
  )
  it.each([
    { win: '' },
    { linux: builds.win },
    { mac: JSON.stringify({ ...files[1], size: 1 }) },
    { win: JSON.stringify({ ...files[2], sha256: '0'.repeat(64) }) }
  ])('не заменяет исходные результаты повторным вычислением: %j', async (changes) => {
    const { state, run } = fixture()
    await expect(
      run('finalize', { RELEASE_BUILDS: JSON.stringify({ ...builds, ...changes }) })
    ).rejects.toThrow()
    expect(state.writes).toEqual([])
  })
  it.each([
    { RELEASE_PUBLISH: 'false' },
    { GITHUB_EVENT_NAME: 'push' },
    { RELEASE_ACCEPTED: '' },
    { RELEASE_ACCEPTED: JSON.stringify({ ...candidate, sha: 'b'.repeat(40) }) },
    { RELEASE_ACCEPTED: JSON.stringify({ ...candidate, draftId: 8 }) },
    { RELEASE_ACCEPTED: JSON.stringify(candidate).replace(files[0]!.sha256, '0'.repeat(64)) }
  ])('отклоняет неполную или неверную приёмку: %j', async (changes) => {
    const { state, run } = fixture()
    await expect(run('publish', { ...approval, ...changes })).rejects.toThrow()
    expect(state.writes).toEqual([])
  })
  it('не публикует подменённый SHA256SUMS.txt и не исправляет его при публикации', async () => {
    const { state, run } = fixture()
    state.assets[3]!.bytes = Buffer.alloc(checksum.bytes.length)
    await expect(run('publish', approval)).rejects.toThrow('SHA256SUMS.txt')
    expect(state.writes).toEqual([])
  })
  it('повторно сверяет весь список перед публикацией', async () => {
    const { state, run } = fixture()
    state.onDownload = () => {
      state.assets[0]!.id = 99
    }
    await expect(run('publish', approval)).rejects.toThrow('изменено')
    expect(state.writes).toEqual([])
  })
})
