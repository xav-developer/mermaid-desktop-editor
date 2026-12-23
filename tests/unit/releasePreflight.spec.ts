import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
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
      on: { workflow_dispatch: { inputs: Record<string, unknown> } }
      jobs: Record<
        string,
        {
          if?: string
          needs?: string | string[]
          outputs?: Record<string, string>
          'timeout-minutes'?: number
          env?: Record<string, string>
          strategy?: {
            matrix?: {
              include?: Array<{ os: string; platform: string; script: string; packaged: string }>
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
  it('все workflow используют согласованные SHA Actions и актуальную сборку Node.js 26', () => {
    const refs = new Map<string, string>()
    for (const workflow of [ci, release, sign]) {
      for (const job of Object.values(workflow.jobs)) {
        const setup = job.steps.find((step) => step.uses?.startsWith('actions/setup-node@'))
        expect(setup?.with).toMatchObject({ 'node-version': 26, 'check-latest': true })
        for (const { uses } of job.steps) {
          if (!uses) continue
          expect(uses).toMatch(/^actions\/[\w-]+@[a-f0-9]{40}$/)
          const name = uses.split('@')[0]!
          if (!refs.has(name)) refs.set(name, uses)
          expect(uses).toBe(refs.get(name))
        }
      }
    }
  })
  it('prepare проверяет CI и передаёт ID draft, тег и SHA во все последующие задания', () => {
    const jobs = release.jobs
    expect(jobs.prepare!['timeout-minutes']).toBe(15)
    expect(jobs.prepare!.outputs).toEqual({
      tag: '${{ steps.preflight.outputs.tag }}',
      sha: '${{ steps.preflight.outputs.sha }}',
      draft_id: '${{ steps.draft.outputs.draft_id }}'
    })
    expect(
      jobs.prepare!.steps.find((step) => step.uses?.startsWith('actions/checkout@'))!.with!['fetch-depth']
    ).toBe(0)
    expect(jobs.prepare!.steps.find((step) => step.id === 'preflight')).toMatchObject({
      run: 'node scripts/release-preflight.mjs',
      env: { RELEASE_TAG: '${{ github.event.inputs.tag || github.ref_name }}' }
    })
    expect(jobs.prepare!.steps.find((step) => step.id === 'draft')).toMatchObject({
      run: 'node scripts/release-draft.mjs prepare',
      env: {
        RELEASE_TAG: '${{ steps.preflight.outputs.tag }}',
        RELEASE_SHA: '${{ steps.preflight.outputs.sha }}',
        RELEASE_PUBLISH: '${{ inputs.publish }}',
        RELEASE_ACCEPTED: '${{ inputs.accepted_candidate }}'
      }
    })
    expect(jobs.build!.needs).toBe('prepare')
    expect(jobs.finalize!.needs).toEqual(['prepare', 'build'])
    expect(jobs.publish!.needs).toBe('prepare')
    for (const name of ['build', 'finalize', 'publish']) {
      const step = jobs[name]!.steps.find((step) => step.run?.endsWith(`release-draft.mjs ${name}`))
      expect(step?.env).toMatchObject({
        GH_TOKEN: '${{ github.token }}',
        RELEASE_TAG: '${{ needs.prepare.outputs.tag }}',
        RELEASE_SHA: '${{ needs.prepare.outputs.sha }}',
        RELEASE_DRAFT_ID: '${{ needs.prepare.outputs.draft_id }}'
      })
    }
  })
  it('собирает SHA тега; защитные проверки берутся из workflow даже для старого тега', () => {
    const { build, finalize, publish } = release.jobs
    expect(build!.steps[0]!.with?.ref).toBe('${{ needs.prepare.outputs.sha }}')
    const packaged = build!.steps.findIndex((step) => step.run === '${{ matrix.packaged }}')
    expect(packaged).toBeGreaterThanOrEqual(0)
    expect(build!.steps.slice(packaged + 1)).toMatchObject([
      {
        uses: expect.stringMatching(/^actions\/checkout@/),
        with: { ref: '${{ github.sha }}', path: '.release-tools' }
      },
      {
        id: 'upload',
        run: 'node .release-tools/scripts/release-draft.mjs build',
        env: { RELEASE_PLATFORM: '${{ matrix.platform }}' }
      }
    ])
    for (const job of [finalize, publish]) expect(job!.steps[0]!.with?.ref).toBe('${{ github.sha }}')
    expect(build!.strategy!.matrix!.include!.map(({ script, platform }) => [script, platform])).toEqual([
      ['dist:mac', 'mac'],
      ['dist:linux', 'linux'],
      ['dist:win', 'win']
    ])
    expect(build!.outputs).toEqual({
      mac: '${{ steps.upload.outputs.mac }}',
      linux: '${{ steps.upload.outputs.linux }}',
      win: '${{ steps.upload.outputs.win }}'
    })
    expect(finalize!.steps.at(-1)?.env?.RELEASE_BUILDS).toBe('${{ toJSON(needs.build.outputs) }}')
  })
  it('только отдельный workflow_dispatch с подтверждением публикует без пересборки', () => {
    expect(release.on.workflow_dispatch.inputs).toMatchObject({
      publish: { type: 'boolean', default: false },
      accepted_candidate: { type: 'string' }
    })
    expect(release.jobs.build!.if).toBe('${{ !inputs.publish }}')
    expect(release.jobs.publish!.if).toBe("github.event_name == 'workflow_dispatch' && inputs.publish")
    expect(release.jobs.publish!.steps.at(-1)).toMatchObject({
      run: 'node scripts/release-draft.mjs publish',
      env: {
        RELEASE_PUBLISH: '${{ inputs.publish }}',
        RELEASE_ACCEPTED: '${{ inputs.accepted_candidate }}'
      }
    })
    for (const name of ['prepare', 'build', 'finalize']) {
      for (const { run } of release.jobs[name]!.steps)
        expect(run ?? '').not.toMatch(/gh release|--clobber|release-draft\.mjs publish/)
    }
  })
  it('бинарники не проходят через artifacts; остаются только отчёты Playwright на падении', () => {
    const releaseSteps = Object.values(release.jobs).flatMap((job) => job.steps)
    expect(releaseSteps.filter((step) => step.uses?.startsWith('actions/upload-artifact@'))).toHaveLength(0)
    expect(releaseSteps.filter((step) => step.uses?.startsWith('actions/download-artifact@'))).toHaveLength(0)

    const ciSteps = Object.values(ci.jobs).flatMap((job) => job.steps)
    const uploads = ciSteps.filter((step) => step.uses?.startsWith('actions/upload-artifact@'))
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
      .filter((step) => step.uses?.startsWith('actions/upload-artifact@'))
    expect(uploads).toHaveLength(2)
    for (const upload of uploads) expect(upload.with?.['retention-days']).toBe(1)
  })
})
