#!/usr/bin/env node
/**
 * Кросс-сборка Linux/Windows артефактов в Docker (см. README).
 *
 * Использование:
 *   node scripts/build-docker.mjs linux
 *   node scripts/build-docker.mjs win
 *
 * Требуется Docker. Сборка идёт в временной копии репозитория, поэтому
 * node_modules/out локальной машины не изменяются.
 */
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const EXCLUDED = new Set([
  'node_modules',
  'out',
  'release',
  '.git',
  'test-results',
  'playwright-report',
  'coverage'
])
const IMAGE = process.env['MDE_DOCKER_IMAGE'] ?? 'node:24.22.0-bookworm-slim'
const CACHE = process.env['MDE_DOCKER_CACHE'] ?? path.join(os.tmpdir(), 'mde-docker-cache')
const MIRROR = process.env['ELECTRON_MIRROR'] ?? 'https://npmmirror.com/mirrors/electron/'

const target = process.argv[2]

if (target !== 'linux' && target !== 'win') {
  console.error('Укажите цель: linux или win')
  process.exit(1)
}

const root = process.cwd()
const workDir = await fs.mkdtemp(path.join(os.tmpdir(), `mde-${target}-build-`))

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options })
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(' ')} завершился с кодом ${result.status ?? 'unknown'}`)
  }
}

async function copyRepository() {
  const entries = await fs.readdir(root, { withFileTypes: true })
  for (const entry of entries) {
    if (EXCLUDED.has(entry.name)) continue
    await fs.cp(path.join(root, entry.name), path.join(workDir, entry.name), { recursive: true })
  }
}

function dockerCommand() {
  const builderArgs =
    target === 'linux'
      ? ['--linux', 'AppImage', '--x64', '--publish', 'never']
      : ['--win', 'portable', '--x64', '--publish', 'never']

  const prelude =
    target === 'win' && process.arch === 'arm64'
      ? 'dpkg --add-architecture amd64 && apt-get update -qq && apt-get install -y -qq libc6:amd64 libstdc++6:amd64 zlib1g:amd64 >/dev/null 2>&1 && '
      : ''

  const script = [
    'set -e',
    `${prelude}npm ci --no-audit --no-fund`,
    'npm run build',
    `npx electron-builder ${builderArgs.map((arg) => (arg.includes(' ') ? `"${arg}"` : arg)).join(' ')}`
  ].join(' && ')

  return script
}

async function copyArtifacts() {
  const releaseDir = path.join(workDir, 'release')
  const names = await fs.readdir(releaseDir).catch(() => [])
  const extension = target === 'linux' ? '.AppImage' : '.exe'
  const artifacts = names.filter((name) => name.endsWith(extension))
  if (artifacts.length === 0) throw new Error(`В ${releaseDir} не найден артефакт ${extension}`)
  await fs.mkdir(path.join(root, 'release'), { recursive: true })
  for (const name of artifacts) {
    const destination = path.join(root, 'release', name)
    await fs.copyFile(path.join(releaseDir, name), destination)
    const hash = createHash('sha256')
      .update(await fs.readFile(destination))
      .digest('hex')
    console.log(`✓ ${name}\n  SHA-256 ${hash}`)
  }
  run('node', ['scripts/checksums.mjs'], { cwd: root })
}

try {
  console.log(`Кросс-сборка (${target}) в образе ${IMAGE}`)
  await fs.mkdir(CACHE, { recursive: true })
  await copyRepository()
  run('docker', [
    'run',
    '--rm',
    '-v',
    `${workDir}:/project`,
    '-v',
    `${CACHE}:/cache`,
    '-w',
    '/project',
    '-e',
    `ELECTRON_MIRROR=${MIRROR}`,
    '-e',
    'electron_config_cache=/cache/electron',
    '-e',
    'ELECTRON_BUILDER_CACHE=/cache/electron-builder',
    '-e',
    'CSC_IDENTITY_AUTO_DISCOVERY=false',
    IMAGE,
    'bash',
    '-lc',
    dockerCommand()
  ])
  await copyArtifacts()
} finally {
  await fs.rm(workDir, { recursive: true, force: true }).catch(() => undefined)
}
