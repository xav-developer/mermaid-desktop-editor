import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { spawnSync } from 'node:child_process'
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
  it('prepare gate предшествует сборкам; build/checksums/publish закреплены на SHA', () => {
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
    expect(jobs.build!.needs).toBe('prepare')
    expect(jobs.checksums!.needs).toEqual(['prepare', 'build'])
    expect(jobs.publish!.needs).toEqual(['prepare', 'checksums'])
    for (const name of ['build', 'checksums', 'publish'])
      expect(jobs[name]!.steps.find((step) => step.uses === 'actions/checkout@v4')!.with!.ref).toBe(
        '${{ needs.prepare.outputs.sha }}'
      )
    const publish = jobs.publish!.steps
    const action = publish.findIndex((step) => step.uses === 'softprops/action-gh-release@v2')
    expect(publish[action - 1]!.run).toContain(
      'git fetch --force --no-tags origin "refs/tags/$RELEASE_TAG:refs/tags/$RELEASE_TAG"'
    )
    expect(publish[action - 1]!.run).toContain('git rev-parse --verify "refs/tags/$RELEASE_TAG^{commit}"')
    expect(publish[action - 1]!.env).toMatchObject({
      RELEASE_TAG: '${{ needs.prepare.outputs.tag }}',
      RELEASE_SHA: '${{ needs.prepare.outputs.sha }}'
    })
    expect(publish[action]!.with!.tag_name).toBe('${{ needs.prepare.outputs.tag }}')
  })
  it.each([
    { resolved: sha, fetchStatus: 0, parseStatus: 0, expected: 0 },
    { resolved: otherSha, fetchStatus: 0, parseStatus: 0, expected: 1 },
    { resolved: '', fetchStatus: 1, parseStatus: 0, expected: 1 },
    { resolved: '', fetchStatus: 0, parseStatus: 1, expected: 1 },
    { resolved: sha, fetchStatus: 0, parseStatus: 1, expected: 1 }
  ])('повторная проверка тега не зависит от наличия нового script в старом теге: %j', (fixture) => {
    const steps = release.jobs.publish!.steps
    const index = steps.findIndex((step) => step.uses === 'softprops/action-gh-release@v2')
    // Подмена команды только в дочернем shell: реальные git/fetch не запускаются.
    const stub = `git() {
      if [ "$1" = fetch ]; then return "$FETCH_STATUS"; fi
      if [ "$1" = rev-parse ]; then printf '%s' "$RESOLVED_SHA"; return "$PARSE_STATUS"; fi
      return 99
    }\n`
    const result = spawnSync('bash', ['-e', '-c', stub + steps[index - 1]!.run], {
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
  it('uploads ограничены файлами сборок и checksums с retention 7', () => {
    for (const workflow of [ci, release]) {
      expect(
        Object.values(workflow.jobs)
          .flatMap((job) => job.steps)
          .filter((step) => step.uses === 'actions/upload-artifact@v4')
      ).toHaveLength(2)
      for (const job of Object.values(workflow.jobs)) {
        for (const step of job.steps.filter((step) => step.uses === 'actions/upload-artifact@v4')) {
          expect(step.with!['retention-days']).toBe(7)
          if (step.with!.name === 'playwright-${{ matrix.os }}') continue
          expect(step.with!['if-no-files-found']).toBe('error')
          const paths = String(step.with!.path).trim().split('\n')
          expect(paths).toEqual(
            step.with!.name === 'checksums'
              ? ['release/SHA256SUMS.txt']
              : [
                  'release/*.dmg',
                  'release/*.AppImage',
                  'release/*.exe',
                  ...(workflow === ci ? ['release/SHA256SUMS.txt'] : [])
                ]
          )
        }
      }
    }
  })
})
