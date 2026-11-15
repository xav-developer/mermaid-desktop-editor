import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { parseArguments, peMachine, verifyAppImage } from '../../scripts/release-build.mjs'

const exec = promisify(execFile)
const runner = fileURLToPath(new URL('../../scripts/release-build.mjs', import.meta.url))
const hash = (bytes) => createHash('sha256').update(bytes).digest('hex')

async function fixture(t, { corrupt = false, fail = false } = {}) {
  const temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'release-test-'))
  t.after(() => fs.rm(temporary, { recursive: true, force: true }))
  const root = path.join(temporary, 'repo with spaces')
  const bin = path.join(temporary, 'bin')
  const tmp = path.join(temporary, 'tmp')
  await Promise.all([root, bin, tmp].map((dir) => fs.mkdir(dir)))
  await fs.mkdir(path.join(root, 'scripts'))
  await fs.writeFile(path.join(bin, 'docker'), '#!/bin/sh\nprintf "fixture docker\\n"\n', { mode: 0o755 })
  const env = {
    ...process.env,
    PATH: `${bin}${path.delimiter}${process.env.PATH}`,
    TMPDIR: tmp,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(temporary, 'no-global-config'),
    GIT_AUTHOR_NAME: 'Release test',
    GIT_AUTHOR_EMAIL: 'release-test@example.invalid',
    GIT_COMMITTER_NAME: 'Release test',
    GIT_COMMITTER_EMAIL: 'release-test@example.invalid'
  }
  const git = async (...args) => (await exec('git', args, { cwd: root, env })).stdout.trim()
  await git('init', '-q')
  await fs.writeFile(path.join(root, '.gitignore'), 'release/\n')
  await fs.writeFile(
    path.join(root, 'package.json'),
    JSON.stringify({
      name: 'release-fixture',
      productName: 'Release Fixture',
      version: '1.2.3',
      scripts: { 'dist:linux:docker': 'node scripts/build-docker.mjs' }
    })
  )
  await fs.writeFile(
    path.join(root, 'package-lock.json'),
    JSON.stringify({
      version: '1.2.3',
      lockfileVersion: 3,
      packages: {
        'node_modules/electron': { version: '45.2.1' },
        'node_modules/electron-builder': { version: '26.18.0' }
      }
    })
  )
  // Настоящие Git/archive/npm/filesystem; только backend упаковки заменён fixture.
  await fs.writeFile(
    path.join(root, 'scripts/build-docker.mjs'),
    `
import { promises as fs } from 'node:fs';
${fail ? 'throw new Error("controlled packaging failure")' : ''}
const pkg = JSON.parse(await fs.readFile('package.json', 'utf8'));
await fs.mkdir('release', { recursive: true });
const header = Buffer.alloc(64);
header.write('\\x7fELF', 0, 'binary'); header[4] = 2; header[5] = 1;
header.writeUInt16LE(${corrupt ? '183' : '62'}, 18); header.write('AI\\x02', 8, 'binary');
await fs.writeFile('release/fixture.AppImage', Buffer.concat([header, Buffer.from(pkg.version)]));
`
  )
  await git('add', '.')
  await git('commit', '-qm', 'fixture')
  const commit = await git('rev-parse', 'HEAD')
  const short = await git('rev-parse', '--short=7', commit)
  const invoke = async (...args) => {
    try {
      const result = await exec(process.execPath, [runner, ...args], { cwd: root, env })
      return { code: 0, ...result }
    } catch (error) {
      return { code: error.code, stdout: error.stdout, stderr: error.stderr }
    }
  }
  return { root, tmp, env, git, commit, short, invoke }
}

test('аргументы: HEAD, все платформы, выбор и дедупликация, недопустимые опции', () => {
  assert.deepEqual(parseArguments([]), {
    ref: 'HEAD',
    platforms: ['macos', 'linux', 'windows'],
    dryRun: false
  })
  assert.deepEqual(parseArguments(['linux', 'linux', 'macos']), {
    ref: 'HEAD',
    platforms: ['macos', 'linux'],
    dryRun: false
  })
  assert.deepEqual(parseArguments(['tag', 'windows', '--dry-run']), {
    ref: 'tag',
    platforms: ['windows'],
    dryRun: true
  })
  assert.throws(() => parseArguments(['HEAD', 'invalid']))
  assert.throws(() => parseArguments(['--unknown']))
})

test('dry-run читает версию старого commit и не создаёт release или snapshot', async (t) => {
  const f = await fixture(t)
  const pkg = JSON.parse(await fs.readFile(path.join(f.root, 'package.json'), 'utf8'))
  pkg.version = '9.0.0'
  await fs.writeFile(path.join(f.root, 'package.json'), JSON.stringify(pkg))
  await f.git('add', 'package.json')
  await f.git('commit', '-qm', 'newer version')
  const result = await f.invoke(f.commit, 'linux', '--dry-run')
  assert.equal(result.code, 0, result.stderr)
  const plan = JSON.parse(result.stdout)
  assert.equal(plan.version, '1.2.3')
  assert.equal(plan.commit, f.commit)
  assert.deepEqual(plan.platforms, ['linux'])
  assert.equal(plan.dryRun, true)
  assert.equal(
    await fs.access(path.join(f.root, 'release')).then(
      () => true,
      () => false
    ),
    false
  )
  assert.deepEqual(await fs.readdir(f.tmp), [])
})

test('неверный ref не подменяется HEAD и не создаёт артефактов', async (t) => {
  const f = await fixture(t)
  const result = await f.invoke('not-a-ref', 'linux')
  assert.equal(result.code, 1)
  assert.equal(
    await fs.access(path.join(f.root, 'release')).then(
      () => true,
      () => false
    ),
    false
  )
  assert.deepEqual(await fs.readdir(f.tmp), [])
})

test('snapshot исключает dirty changes; повторная сборка не перезаписывает предыдущую', async (t) => {
  const f = await fixture(t)
  await fs.writeFile(path.join(f.root, 'package.json'), '{"version":"dirty"}\n')
  await fs.writeFile(path.join(f.root, 'personal.txt'), 'user work')
  const before = await f.git('status', '--porcelain=v1', '-uall')
  const result = await f.invoke(f.commit, 'linux')
  assert.equal(result.code, 0, result.stdout + result.stderr)
  const folder = path.join(f.root, 'release', '1.2.3', f.short)
  const manifest = JSON.parse(await fs.readFile(path.join(folder, 'build.json'), 'utf8'))
  assert.equal(manifest.status, 'success')
  assert.equal(manifest.commit, f.commit)
  assert.equal(manifest.platforms.linux.status, 'success')
  assert.equal(manifest.platforms.linux.checks.runtime, 'not-run')
  assert.equal(manifest.workingTreeUnchanged, true)
  assert.equal(manifest.temporaryDirectoryRemoved, true)
  const artifact = await fs.readFile(path.join(folder, 'linux-x86_64/fixture.AppImage'))
  assert.equal(artifact.subarray(64).toString(), '1.2.3')
  const checksums = await fs.readFile(path.join(folder, 'SHA256SUMS.txt'), 'utf8')
  assert.equal(checksums, `${hash(artifact)}  linux-x86_64/fixture.AppImage\n`)
  const manifestBefore = await fs.readFile(path.join(folder, 'build.json'), 'utf8')
  const second = await f.invoke(f.commit, 'linux')
  assert.equal(second.code, 0, second.stdout + second.stderr)
  const folders = await fs.readdir(path.dirname(folder))
  assert.equal(folders.length, 2)
  assert(folders.some((name) => name.startsWith(f.short + '-rebuild-')))
  assert.equal(await fs.readFile(path.join(folder, 'build.json'), 'utf8'), manifestBefore)
  assert.equal(await f.git('status', '--porcelain=v1', '-uall'), before)
  assert.equal(await fs.readFile(path.join(f.root, 'personal.txt'), 'utf8'), 'user work')
  assert.deepEqual(await fs.readdir(f.tmp), [])
})

test('ошибка macOS не препятствует Linux; partial имеет ненулевой exit code', async (t) => {
  const f = await fixture(t)
  const result = await f.invoke(f.commit, 'macos', 'linux')
  assert.equal(result.code, 1)
  const folder = path.join(f.root, 'release', '1.2.3', f.short)
  const manifest = JSON.parse(await fs.readFile(path.join(folder, 'build.json'), 'utf8'))
  assert.equal(manifest.status, 'partial')
  assert.equal(manifest.platforms.macos.status, 'failed')
  assert.equal(manifest.platforms.linux.status, 'success')
  assert(manifest.platforms.macos.error)
  assert.deepEqual(await fs.readdir(f.tmp), [])
})

test('failure упаковки сохраняет логи и failed manifest, cleanup выполняется', async (t) => {
  const f = await fixture(t, { fail: true })
  const result = await f.invoke(f.commit, 'linux')
  assert.equal(result.code, 1)
  const folder = path.join(f.root, 'release', '1.2.3', f.short)
  const manifest = JSON.parse(await fs.readFile(path.join(folder, 'build.json'), 'utf8'))
  assert.equal(manifest.status, 'failed')
  assert.equal(manifest.platforms.linux.status, 'failed')
  assert.match(
    await fs.readFile(path.join(folder, 'logs/linux-build.log'), 'utf8'),
    /controlled packaging failure/
  )
  assert(manifest.finishedAt)
  assert.deepEqual(await fs.readdir(f.tmp), [])
})

test('успешный build с неверной архитектурой не получает success', async (t) => {
  const f = await fixture(t, { corrupt: true })
  const result = await f.invoke(f.commit, 'linux')
  assert.equal(result.code, 1)
  const folder = path.join(f.root, 'release', '1.2.3', f.short)
  const manifest = JSON.parse(await fs.readFile(path.join(folder, 'build.json'), 'utf8'))
  assert.equal(manifest.platforms.linux.status, 'failed')
  assert.match(manifest.platforms.linux.error, /ELF64 x86_64/)
  assert.deepEqual(await fs.readdir(f.tmp), [])
})

test('SIGTERM после создания manifest оставляет failed status и удаляет snapshot', async (t) => {
  const f = await fixture(t)
  const child = spawn(process.execPath, [runner, f.commit, 'linux'], {
    cwd: f.root,
    env: f.env,
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let interrupted = false
  let output = ''
  let errors = ''
  child.stdout.on('data', (data) => {
    output += data
    if (!interrupted && output.includes('Сборка ')) {
      interrupted = true
      child.kill('SIGTERM')
    }
  })
  child.stderr.on('data', (data) => (errors += data))
  const code = await new Promise((resolve, reject) => {
    child.on('error', reject)
    child.on('close', resolve)
  })
  assert(interrupted)
  assert.equal(code, 1, output + errors)
  const folder = path.join(f.root, 'release', '1.2.3', f.short)
  const manifest = JSON.parse(await fs.readFile(path.join(folder, 'build.json'), 'utf8'))
  assert.equal(manifest.status, 'failed')
  assert.match(manifest.error, /SIGTERM/)
  assert.equal(manifest.temporaryDirectoryRemoved, true)
  assert.deepEqual(await fs.readdir(f.tmp), [])
})

test('проверки бинарных заголовков отвергают ложные ELF/PE; x86 launcher отличается от x64 payload', async (t) => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'binary-test-'))
  t.after(() => fs.rm(dir, { recursive: true, force: true }))
  const file = path.join(dir, 'binary')
  await fs.writeFile(file, 'not executable')
  await assert.rejects(verifyAppImage(file))
  await assert.rejects(peMachine(file))
  const header = Buffer.alloc(80)
  header.write('MZ')
  header.writeUInt32LE(64, 60)
  header.write('PE\0\0', 64, 'binary')
  header.writeUInt16LE(0x14c, 68)
  await fs.writeFile(file, header)
  assert.equal(await peMachine(file), 0x14c)
  header.writeUInt16LE(0x8664, 68)
  await fs.writeFile(file, header)
  assert.equal(await peMachine(file), 0x8664)
})
