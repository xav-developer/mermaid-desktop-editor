import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { validateTag } from './release-preflight.mjs'

const suffix = { linux: 'linux-x86_64.AppImage', mac: 'mac-arm64.dmg', win: 'win-x64.exe' }
const sumsName = 'SHA256SUMS.txt'
const positive = (value) => Number.isSafeInteger(value) && value > 0
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')
const sums = (files) => Buffer.from(files.map(({ name, sha256 }) => `${sha256}  ${name}\n`).join(''))
const gitCommand = (args) => execFileSync('git', args, { encoding: 'utf8', timeout: 30_000 }).trim()

function artifactName(tag, platform) {
  if (!Object.hasOwn(suffix, platform)) throw new Error('Неизвестная платформа')
  return `Mermaid-Desktop-Editor-${tag.slice(1)}-${suffix[platform]}`
}

function releaseApi(env, request, git) {
  const { RELEASE_TAG: tag, RELEASE_SHA: sha, GITHUB_REPOSITORY: repo, GH_TOKEN: token } = env
  validateTag(tag)
  if (!/^[a-f0-9]{40}$/.test(sha) || !/^[\w.-]+\/[\w.-]+$/.test(repo) || !token)
    throw new Error('Нет данных preflight или GitHub')

  async function api(path, method = 'GET', data, download = false) {
    const upload = Buffer.isBuffer(data)
    const host = upload ? 'uploads' : 'api'
    const response = await request(`https://${host}.github.com/repos/${repo}/releases${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${token}`,
        Accept: download ? 'application/octet-stream' : 'application/vnd.github+json',
        'Content-Type': upload ? 'application/octet-stream' : 'application/json'
      },
      body: upload ? data : JSON.stringify(data),
      redirect: download ? 'follow' : 'error'
    })
    if (!response.ok) throw new Error(`GitHub Releases: ${method} ${path}: HTTP ${response.status}`)
    if (download) return Buffer.from(await response.arrayBuffer())
    if (method !== 'DELETE') return response.json()
  }

  function checkTag() {
    const ref = `refs/tags/${tag}`
    git(['fetch', '--force', '--no-tags', 'origin', `${ref}:${ref}`])
    if (git(['rev-parse', '--verify', `${ref}^{commit}`]) !== sha)
      throw new Error('Тег релиза переместился после preflight')
  }

  function checkDraft(release, id) {
    if (!positive(id) || release.id !== id || release.tag_name !== tag || release.draft !== true)
      throw new Error(`Релиз ${tag} уже опубликован или draft изменился`)
  }

  // Повтор отдельного задания может получить старые outputs. Не ищем замену draft по тегу.
  async function guard(id) {
    if (!positive(id)) throw new Error('Некорректный ID draft')
    checkTag()
    checkDraft(await api(`/${id}`), id)
  }

  async function prepare() {
    const matches = []
    for (let page = 1; ; page++) {
      const releases = await api(`?per_page=100&page=${page}`)
      if (!Array.isArray(releases) || releases.some((r) => typeof r.tag_name !== 'string'))
        throw new Error('Некорректный список релизов')
      matches.push(...releases.filter((r) => r.tag_name === tag))
      if (releases.length < 100) break
    }
    if (matches.length > 1) throw new Error(`Несколько релизов для ${tag}`)
    const body = readFileSync('.github/release-notes.md', 'utf8')
    if (!body.trim()) throw new Error('Пустые release notes')
    if (matches.length) {
      const [release] = matches
      checkDraft(release, release.id)
      await guard(release.id)
      checkDraft(await api(`/${release.id}`, 'PATCH', { body }), release.id)
      return release.id
    }
    checkTag()
    const created = await api('', 'POST', {
      tag_name: tag,
      target_commitish: sha,
      draft: true,
      name: `Mermaid Desktop Editor ${tag}`,
      body
    })
    checkDraft(created, created.id)
    return created.id
  }

  async function assets(id, files = []) {
    if (!positive(id)) throw new Error('Некорректный ID draft')
    // Даже одна полная страница уже больше допустимого комплекта.
    const list = await api(`/${id}/assets?per_page=100`)
    const allowed = new Set([...Object.keys(suffix).map((os) => artifactName(tag, os)), sumsName])
    if (
      !Array.isArray(list) ||
      list.some((a) => !positive(a.id) || !allowed.delete(a.name)) ||
      new Set(list.map((item) => item.id)).size !== list.length
    )
      throw new Error('Лишнее или повторное вложение draft')
    const byName = new Map(list.map((item) => [item.name, item]))
    for (const file of files) {
      const item = byName.get(file.name)
      if (
        item?.id !== file.id ||
        item.state !== 'uploaded' ||
        item.size !== file.size ||
        (item.digest != null && item.digest !== `sha256:${file.sha256}`)
      )
        throw new Error(`Отсутствует или изменено вложение ${file.name}`)
    }
    // Последняя проверка перед DELETE, POST или PATCH — сам draft и актуальный SHA тега.
    await guard(id)
    return byName
  }

  async function replace(id, name, bytes, files) {
    const old = (await assets(id, files)).get(name)
    if (old) {
      await api(`/assets/${old.id}`, 'DELETE')
      // Удаление и загрузка не атомарны. Не продолжаем при смене draft или комплекта.
      if ((await assets(id, files)).has(name)) throw new Error(`Вложение ${name} уже заменено`)
    }
    const item = await api(`/${id}/assets?name=${encodeURIComponent(name)}`, 'POST', bytes)
    if (!positive(item.id) || item.name !== name || item.size !== bytes.length || item.state !== 'uploaded')
      throw new Error(`Не подтверждена загрузка ${name}`)
    return item.id
  }

  return {
    prepare,
    guard,
    assets,
    replace,
    download: (assetId) => api(`/assets/${assetId}`, 'GET', undefined, true),
    async publish(id, files) {
      await assets(id, files)
      const release = await api(`/${id}`, 'PATCH', { draft: false })
      if (release.id !== id || release.tag_name !== tag || release.draft !== false)
        throw new Error('Публикация не подтверждена')
    }
  }
}

function candidate(env, publishing) {
  const { RELEASE_TAG: tag, RELEASE_SHA: sha } = env
  const accepted = publishing ? JSON.parse(env.RELEASE_ACCEPTED) : null
  const draftId = publishing ? accepted.draftId : Number(env.RELEASE_DRAFT_ID)
  const builds = publishing ? null : JSON.parse(env.RELEASE_BUILDS)
  const files = Object.keys(suffix).map((platform, index) => {
    const { id, name, size, sha256 } = publishing ? accepted.files[index] : JSON.parse(builds[platform])
    if (
      name !== artifactName(tag, platform) ||
      !positive(id) ||
      !positive(size) ||
      typeof sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/.test(sha256)
    )
      throw new Error(`Нет корректных данных сборки ${platform}`)
    return { id, name, size, sha256 }
  })
  const result = { tag, sha, draftId, files, sumsId: accepted?.sumsId }
  if (publishing && (!positive(result.sumsId) || JSON.stringify(result) !== env.RELEASE_ACCEPTED))
    throw new Error('Не подтверждены тег, SHA или точный комплект из finalize')
  return result
}

async function verifyFiles(api, files) {
  const directory = mkdtempSync(join(tmpdir(), 'mde-release-'))
  try {
    for (const file of files) {
      const bytes = await api.download(file.id)
      if (bytes.length !== file.size || hash(bytes) !== file.sha256)
        throw new Error(`Размер или SHA-256 не совпадает: ${file.name}`)
      writeFileSync(join(directory, file.name), bytes)
    }
    writeFileSync(join(directory, sumsName), sums(files))
    const verify = fileURLToPath(new URL('./verify-artifacts.mjs', import.meta.url))
    execFileSync(process.execPath, [verify, directory], { stdio: 'inherit' })
  } finally {
    rmSync(directory, { recursive: true, force: true })
  }
}

export async function runDraft(action, env, request = fetch, git = gitCommand, directory = 'release') {
  const api = releaseApi(env, request, git)
  const publishing = env.RELEASE_PUBLISH === 'true'
  if (publishing && (env.GITHUB_EVENT_NAME !== 'workflow_dispatch' || !env.RELEASE_ACCEPTED))
    throw new Error('Публикация требует ручной приёмки комплекта из finalize')
  if (!publishing && env.RELEASE_ACCEPTED) throw new Error('Приёмка передана без подтверждения публикации')

  if (action === 'prepare') {
    const id = publishing ? candidate(env, true).draftId : await api.prepare()
    if (publishing) await api.guard(id)
    appendFileSync(env.GITHUB_OUTPUT, `draft_id=${id}\n`)
    return
  }
  const id = Number(env.RELEASE_DRAFT_ID)
  if (action === 'build' && !publishing) {
    const platform = env.RELEASE_PLATFORM
    const name = artifactName(env.RELEASE_TAG, platform)
    const bytes = readFileSync(join(directory, name))
    const file = { name, size: bytes.length, sha256: hash(bytes) }
    if (!bytes.length || !readFileSync(join(directory, sumsName)).equals(sums([file])))
      throw new Error(`Файл ${name} не соответствует проверенной сборке`)
    const assetId = await api.replace(id, name, bytes)
    appendFileSync(env.GITHUB_OUTPUT, `${platform}=${JSON.stringify({ id: assetId, ...file })}\n`)
    return
  }
  if (action !== (publishing ? 'publish' : 'finalize')) throw new Error('Недопустимый этап релиза')
  const result = candidate(env, publishing)
  if (id !== result.draftId) throw new Error('ID draft не соответствует приёмке')
  const { files } = result
  const checksums = sums(files)
  await api.assets(id, files)
  await verifyFiles(api, files)
  if (!publishing) result.sumsId = await api.replace(id, sumsName, checksums, files)
  const complete = [
    ...files,
    { id: result.sumsId, name: sumsName, size: checksums.length, sha256: hash(checksums) }
  ]
  await api.assets(id, complete)
  if (!(await api.download(result.sumsId)).equals(checksums)) throw new Error('SHA256SUMS.txt не совпадает')
  if (publishing) {
    await api.publish(id, complete)
  } else {
    const manifest = JSON.stringify(result)
    appendFileSync(
      env.GITHUB_STEP_SUMMARY,
      `После ручной приёмки передайте эту строку в \`accepted_candidate\`:\n\n\`\`\`json\n${manifest}\n\`\`\`\n`
    )
    // При проверке через gh доступны логи задания, но не его Markdown-сводка.
    console.log(`RELEASE_CANDIDATE=${manifest}`)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  runDraft(process.argv[2], process.env).catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
