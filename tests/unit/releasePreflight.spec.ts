import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
import os from 'node:os'
import path from 'node:path'
import { describe, expect, it, vi } from 'vitest'
import { resolveRelease, requireSuccessfulCi } from '../../scripts/release-preflight.mjs'

const sha = 'a'.repeat(40),
  otherSha = 'b'.repeat(40)
const repository = 'owner/project'
const success = {
  head_sha: sha,
  head_repository: { full_name: repository },
  event: 'push',
  status: 'completed',
  conclusion: 'success',
  run_number: 12,
  run_attempt: 1
}

describe('release preflight без git mutations и сетевых запросов', () => {
  it.each(['lightweight', 'annotated'])('разрешает существующий %s tag в commit и проверяет версию', () => {
    const run = vi.fn((file: string, args: string[]) => {
      expect(file).toBe('git')
      if (args[0] === 'rev-parse') {
        expect(args).toEqual(['rev-parse', '--verify', 'refs/tags/v0.2.0^{commit}'])
        return sha
      }
      expect(args).toEqual(['show', `${sha}:package.json`])
      return JSON.stringify({ version: '0.2.0' })
    })
    expect(resolveRelease('v0.2.0', run)).toEqual({ tag: 'v0.2.0', sha })
    expect(run).toHaveBeenCalledTimes(2)
  })
  it.each(['', 'main', 'v1;echo x', 'v1.0.0\nsha=evil', '--help'])('отклоняет input %j до git', (tag) => {
    const run = vi.fn()
    expect(() => resolveRelease(tag, run)).toThrow()
    expect(run).not.toHaveBeenCalled()
  })
  it('отсутствующий тег и ошибка git останавливают release', () => {
    expect(() =>
      resolveRelease('v0.2.0', () => {
        throw new Error('нет тега')
      })
    ).toThrow('нет тега')
  })
  it('несовпадение версии останавливает release', () => {
    const run = vi.fn().mockReturnValueOnce(sha).mockReturnValueOnce('{"version":"0.1.0"}')
    expect(() => resolveRelease('v0.2.0', run)).toThrow('Версия')
  })
  it('принимает только успешный CI нужного SHA и repository', async () => {
    const run = vi.fn().mockReturnValue(JSON.stringify({ workflow_runs: [success] }))
    await requireSuccessfulCi(repository, sha, run)
    expect(run).toHaveBeenCalledWith('gh', [
      'api',
      `repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`
    ])
  })
  it.each([
    { runs: [] },
    { runs: [{ ...success, head_sha: otherSha }] },
    { runs: [{ ...success, head_repository: { full_name: 'foreign/project' } }] },
    { runs: [{ ...success, event: 'pull_request' }] }
  ])('отклоняет отсутствие подходящего CI: %j', async ({ runs }) => {
    await expect(
      requireSuccessfulCi(repository, sha, () => JSON.stringify({ workflow_runs: runs }))
    ).rejects.toThrow('нет прогона')
  })
  it.each(['failure', 'cancelled', 'skipped', 'timed_out', null])(
    'отклоняет conclusion=%s',
    async (conclusion) => {
      await expect(
        requireSuccessfulCi(repository, sha, () =>
          JSON.stringify({
            workflow_runs: [
              { ...success, conclusion },
              { ...success, run_number: 11 }
            ]
          })
        )
      ).rejects.toThrow('без успеха')
    }
  )
  it('ждёт running CI до success, но ограничивает ожидание', async () => {
    const running = JSON.stringify({
      workflow_runs: [{ ...success, status: 'in_progress', conclusion: null }]
    })
    const run = vi
      .fn()
      .mockReturnValueOnce(running)
      .mockReturnValue(JSON.stringify({ workflow_runs: [success] }))
    const wait = vi.fn().mockResolvedValue(undefined)
    await requireSuccessfulCi(repository, sha, run, wait)
    expect(wait).toHaveBeenCalledTimes(1)
    run.mockReset().mockReturnValue(running)
    await expect(requireSuccessfulCi(repository, sha, run, wait)).rejects.toThrow('время ожидания')
    expect(run).toHaveBeenCalledTimes(60)
  })
  it('API/JSON error не обходят gate', async () => {
    await expect(
      requireSuccessfulCi(repository, sha, () => {
        throw new Error('API 403')
      })
    ).rejects.toThrow('API 403')
    await expect(requireSuccessfulCi(repository, sha, () => '{}')).rejects.toThrow()
  })
})

describe('wiring настоящих workflow файлов', () => {
  // Используем уже установленный YAML parser из toolchain проекта.
  const { load } = createRequire(import.meta.url)('js-yaml') as {
    load: (source: string) => {
      jobs: Record<
        string,
        {
          needs?: string | string[]
          outputs?: Record<string, string>
          'timeout-minutes'?: number
          env?: Record<string, string>
          strategy?: {
            matrix?: {
              include?: Array<{ os: string; script: string; packaged: string }>
            }
          }
          steps: Array<{
            id?: string
            uses?: string
            run?: string
            env?: Record<string, string>
            with?: Record<string, unknown>
          }>
        }
      >
    }
  }
  const release = load(readFileSync('.github/workflows/release.yml', 'utf8'))
  const ci = load(readFileSync('.github/workflows/ci.yml', 'utf8'))
  const sign = load(readFileSync('.github/workflows/sign.yml', 'utf8'))
  it('prepare создаёт draft; build/finalize закреплены на SHA и публикуют после проверки тега', () => {
    const jobs = release.jobs
    expect(jobs.prepare!['timeout-minutes']).toBe(15)
    expect(jobs.prepare!.outputs).toEqual({
      tag: '${{ steps.preflight.outputs.tag }}',
      sha: '${{ steps.preflight.outputs.sha }}'
    })
    expect(
      jobs.prepare!.steps.find((step) => step.uses === 'actions/checkout@v4')!.with!['fetch-depth']
    ).toBe(0)
    expect(jobs.prepare!.steps.find((step) => step.id === 'preflight')).toMatchObject({
      run: 'node scripts/release-preflight.mjs',
      env: { RELEASE_TAG: '${{ github.event.inputs.tag || github.ref_name }}' }
    })
    const draft = jobs.prepare!.steps.find((step) => step.run?.includes('gh release create'))
    expect(draft?.run).toContain('--draft')
    expect(draft?.run).toContain('gh release edit "$RELEASE_TAG" --notes-file .github/release-notes.md')
    expect(jobs.build!.needs).toBe('prepare')
    expect(jobs.finalize!.needs).toEqual(['prepare', 'build'])
    for (const name of ['build', 'finalize'])
      expect(jobs[name]!.steps.find((step) => step.uses === 'actions/checkout@v4')!.with!.ref).toBe(
        '${{ needs.prepare.outputs.sha }}'
      )
    const build = jobs.build!.steps
    const uploads = build.filter((step) => step.run?.includes('gh release upload'))
    expect(uploads).toHaveLength(1)
    expect(uploads[0]!.run).toContain('${{ matrix.artifact }}')
    expect(uploads[0]!.run).toContain('--clobber')
    expect(uploads[0]!.env).toMatchObject({ RELEASE_TAG: '${{ needs.prepare.outputs.tag }}' })
    const packaged = build.findIndex((step) => step.run === '${{ matrix.packaged }}')
    expect(packaged).toBeGreaterThanOrEqual(0)
    expect(build.indexOf(uploads[0]!)).toBeGreaterThan(packaged)
    const finalize = jobs.finalize!.steps
    const tagCheck = finalize.findIndex((step) =>
      step.run?.includes('git rev-parse --verify "refs/tags/$RELEASE_TAG^{commit}"')
    )
    const publish = finalize.findIndex((step) => step.run?.includes('gh release edit'))
    expect(tagCheck).toBeGreaterThanOrEqual(0)
    expect(publish).toBeGreaterThan(tagCheck)
    expect(finalize[tagCheck]!.env).toEqual({
      RELEASE_TAG: '${{ needs.prepare.outputs.tag }}',
      RELEASE_SHA: '${{ needs.prepare.outputs.sha }}'
    })
    const complete = finalize.findIndex((step) => step.run?.includes('test "$count" -eq 3'))
    expect(complete).toBeGreaterThanOrEqual(0)
    expect(complete).toBeLessThan(publish)
    const checksums = finalize.findIndex((step) => step.run === 'node scripts/checksums.mjs release')
    const verify = finalize.findIndex((step) => step.run === 'node scripts/verify-artifacts.mjs release')
    expect(checksums).toBeGreaterThanOrEqual(0)
    expect(verify).toBeGreaterThanOrEqual(0)
    expect(checksums).toBeLessThan(publish)
    expect(verify).toBeLessThan(publish)
    expect(
      finalize.some(
        (step) => step.run?.includes('gh release upload') && step.run.includes('release/SHA256SUMS.txt')
      )
    ).toBe(true)
  })
  it.each([
    { resolved: sha, fetchStatus: 0, parseStatus: 0, expected: 0 },
    { resolved: otherSha, fetchStatus: 0, parseStatus: 0, expected: 1 },
    { resolved: '', fetchStatus: 1, parseStatus: 0, expected: 1 },
    { resolved: '', fetchStatus: 0, parseStatus: 1, expected: 1 },
    { resolved: sha, fetchStatus: 0, parseStatus: 1, expected: 1 }
  ])('повторная проверка тега не зависит от наличия нового script в старом теге: %j', (fixture) => {
    const step = release.jobs.finalize!.steps.find((candidate) =>
      candidate.run?.includes('git rev-parse --verify "refs/tags/$RELEASE_TAG^{commit}"')
    )
    expect(step?.run).toBeDefined()
    // Подмена команды только в дочернем shell: реальные git/fetch не запускаются.
    const stub = `git() {
      if [ "$1" = fetch ]; then return "$FETCH_STATUS"; fi
      if [ "$1" = rev-parse ]; then printf '%s' "$RESOLVED_SHA"; return "$PARSE_STATUS"; fi
      return 99
    }\n`
    const result = spawnSync('bash', ['-e', '-c', stub + step!.run!], {
      encoding: 'utf8',
      timeout: 5000,
      env: {
        ...process.env,
        RELEASE_TAG: 'v0.2.0',
        RELEASE_SHA: sha,
        RESOLVED_SHA: fixture.resolved,
        FETCH_STATUS: String(fixture.fetchStatus),
        PARSE_STATUS: String(fixture.parseStatus)
      }
    })
    expect(result.error).toBeUndefined()
    expect(result.status).toBe(fixture.expected)
  })
  it('бинарники не проходят через artifacts; остаются только отчёты Playwright на падении', () => {
    const releaseSteps = Object.values(release.jobs).flatMap((job) => job.steps)
    expect(releaseSteps.filter((step) => step.uses === 'actions/upload-artifact@v4')).toHaveLength(0)
    expect(releaseSteps.filter((step) => step.uses === 'actions/download-artifact@v4')).toHaveLength(0)

    const ciSteps = Object.values(ci.jobs).flatMap((job) => job.steps)
    const uploads = ciSteps.filter((step) => step.uses === 'actions/upload-artifact@v4')
    expect(uploads).toHaveLength(1)
    expect(uploads[0]!.with).toMatchObject({
      name: 'playwright-${{ matrix.os }}',
      'retention-days': 1,
      'if-no-files-found': 'ignore'
    })
    expect(String(uploads[0]!.with!.path).trim().split('\n')).toEqual(['playwright-report', 'test-results'])
    expect(ciSteps.some((step) => String(step.with?.path ?? '').includes('release/'))).toBe(false)
    expect(ci.jobs.package!.strategy!.matrix!.include!.map((entry) => entry.os)).toEqual(['ubuntu-24.04'])
  })
  it('draft-релиз создаётся с --verify-tag, публикация выключает draft, notes берутся из репозитория', () => {
    const draft = release.jobs.prepare!.steps.find((step) => step.run?.includes('gh release create'))
    expect(draft?.run).toContain('--verify-tag')
    expect(draft?.run).toContain('::error::Релиз $RELEASE_TAG уже опубликован')
    expect(draft?.run).toContain('gh release edit "$RELEASE_TAG" --notes-file .github/release-notes.md')

    const publish = release.jobs.finalize!.steps.find((step) => step.run?.includes('gh release edit'))
    expect(publish?.run).toContain('--draft=false')

    const notes = '.github/release-notes.md'
    expect(existsSync(notes)).toBe(true)
    expect(readFileSync(notes, 'utf8').trim().length).toBeGreaterThan(0)
    expect(draft?.run).toContain(`--notes-file ${notes}`)
  })
  it('build в release.yml требует packaged smoke: MDE_PACKAGED_REQUIRED=1', () => {
    expect(release.jobs.build!.env?.MDE_PACKAGED_REQUIRED).toBe('1')
  })
  it('package в ci.yml проверяет сборку локально без загрузки artifacts', () => {
    const runs = ci.jobs.package!.steps.map((step) => step.run)
    expect(runs).toContain('npm run checksums')
    expect(runs).toContain('npm run verify:artifacts')
    expect(ci.jobs.package!.env?.MDE_PACKAGED_REQUIRED).toBe('1')
  })
  it('sign.yml хранит artifacts не более суток', () => {
    const uploads = Object.values(sign.jobs)
      .flatMap((job) => job.steps)
      .filter((step) => step.uses === 'actions/upload-artifact@v4')
    expect(uploads).toHaveLength(2)
    for (const upload of uploads) expect(upload.with?.['retention-days']).toBe(1)
  })
  it.each([
    { scenario: 'релиза нет', viewStatus: 1, viewOutput: '', expected: 0, action: 'create' },
    { scenario: 'draft есть', viewStatus: 0, viewOutput: 'true', expected: 0, action: 'edit' },
    { scenario: 'релиз опубликован', viewStatus: 0, viewOutput: 'false', expected: 1, action: 'error' },
    { scenario: 'view падает с кодом 4', viewStatus: 4, viewOutput: '', expected: 4, action: 'auth' }
  ])('шаг draft release ведёт себя по статусу gh: $scenario', (fixture) => {
    const step = release.jobs.prepare!.steps.find((candidate) => candidate.run?.includes('gh release create'))
    expect(step?.run).toBeDefined()
    const dir = mkdtempSync(path.join(os.tmpdir(), 'mde-gh-'))
    try {
      const calls = path.join(dir, 'calls.log')
      const stub = path.join(dir, 'gh')
      writeFileSync(
        stub,
        [
          '#!/usr/bin/env bash',
          'echo "$@" >> "$GH_CALLS"',
          'case "$1 $2" in',
          '  "release view") printf \'%s\\n\' "$GH_VIEW_OUTPUT"; exit "$GH_VIEW_STATUS" ;;',
          '  "release create" | "release edit") exit 0 ;;',
          'esac',
          'exit 99',
          ''
        ].join('\n')
      )
      chmodSync(stub, 0o755)
      const result = spawnSync('bash', ['-e', '-c', step!.run!], {
        encoding: 'utf8',
        timeout: 5000,
        env: {
          ...process.env,
          PATH: `${dir}:${process.env['PATH'] ?? ''}`,
          GH_CALLS: calls,
          GH_VIEW_OUTPUT: fixture.viewOutput,
          GH_VIEW_STATUS: String(fixture.viewStatus),
          RELEASE_TAG: 'v0.2.0'
        }
      })
      expect(result.error).toBeUndefined()
      expect(result.status).toBe(fixture.expected)
      const recorded = existsSync(calls) ? readFileSync(calls, 'utf8') : ''
      if (fixture.action === 'create') {
        expect(recorded).toContain('release create v0.2.0 --draft --verify-tag')
        expect(recorded).not.toContain('release edit')
      }
      if (fixture.action === 'edit') {
        expect(recorded).toContain('release edit v0.2.0 --notes-file .github/release-notes.md')
        expect(recorded).not.toContain('release create')
      }
      if (fixture.action === 'error') {
        expect(result.stdout).toContain('::error::Релиз v0.2.0 уже опубликован')
        expect(recorded).not.toContain('release create')
        expect(recorded).not.toContain('release edit')
      }
      if (fixture.action === 'auth') {
        expect(result.stdout).toContain('gh exit 4')
        expect(recorded).not.toContain('release create')
        expect(recorded).not.toContain('release edit')
      }
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })
})
