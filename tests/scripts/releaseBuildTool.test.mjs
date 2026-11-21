import assert from 'node:assert/strict'
import path from 'node:path'
import { test } from 'node:test'
import {
  PLATFORMS,
  buildArguments,
  summarizeBuild,
  tailOutput
} from '../../.opencode/plugins/release-build/result.ts'

test('buildArguments по умолчанию собирает все платформы', () => {
  assert.deepEqual(buildArguments({}), [...PLATFORMS])
  assert.deepEqual(buildArguments({ platforms: [] }), [...PLATFORMS])
})

test('buildArguments ставит ref первым, а платформы — в каноническом порядке', () => {
  assert.deepEqual(buildArguments({ ref: '812e18e', platforms: ['linux', 'macos', 'linux'] }), [
    '812e18e',
    'macos',
    'linux'
  ])
  assert.deepEqual(buildArguments({ platforms: ['windows'] }), ['windows'])
})

test('buildArguments добавляет --dry-run последним', () => {
  assert.deepEqual(buildArguments({ ref: 'HEAD', platforms: ['macos'], dryRun: true }), [
    'HEAD',
    'macos',
    '--dry-run'
  ])
})

test('buildArguments отклоняет неизвестную платформу', () => {
  assert.throws(() => buildArguments({ platforms: ['freebsd'] }), /Неизвестная платформа/)
})

test('summarizeBuild помечает успешную сборку и делает пути артефактов абсолютными', () => {
  const output = path.join(path.sep, 'repo', 'release', '0.3.0', '34e82f9')
  const summary = summarizeBuild(
    {
      status: 'success',
      commit: '34e82f98ced21ee16758fd78ba8b6d9c2a5bb2e7',
      shortCommit: '34e82f9',
      version: '0.3.0',
      platforms: {
        macos: {
          status: 'success',
          artifacts: ['macos-arm64/Mermaid Desktop Editor.app'],
          checks: { architecture: 'arm64' }
        }
      }
    },
    { output, exitCode: 0 }
  )

  assert.equal(summary.ok, true)
  assert.equal(summary.version, '0.3.0')
  assert.deepEqual(summary.platforms.macos.artifacts, [
    path.join(output, 'macos-arm64', 'Mermaid Desktop Editor.app')
  ])
  assert.deepEqual(summary.platforms.macos.checks, { architecture: 'arm64' })
})

test('summarizeBuild не считает partial или ненулевой exit code успехом', () => {
  const metadata = {
    status: 'partial',
    platforms: {
      macos: { status: 'success', artifacts: [] },
      linux: { status: 'failed', artifacts: [], error: 'docker: exit 1' }
    }
  }

  assert.equal(summarizeBuild(metadata, { exitCode: 1 }).ok, false)
  assert.equal(summarizeBuild({ status: 'success' }, { exitCode: 1 }).ok, false)
  assert.equal(summarizeBuild(metadata, { exitCode: 1 }).platforms.linux.error, 'docker: exit 1')
})

test('summarizeBuild переживает отсутствующий build.json', () => {
  const summary = summarizeBuild(undefined, { exitCode: 1, outputTail: 'fatal: bad revision' })

  assert.equal(summary.ok, false)
  assert.equal(summary.status, 'unknown')
  assert.deepEqual(summary.platforms, {})
  assert.equal(summary.outputTail, 'fatal: bad revision')
})

test('tailOutput оставляет последние строки', () => {
  assert.equal(tailOutput('a\nb\n', 10), 'a\nb')
  assert.match(tailOutput('x'.repeat(20), 5), /^…\nxxxxx$/)
})
