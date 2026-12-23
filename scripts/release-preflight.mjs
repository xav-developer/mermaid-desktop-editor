import { execFileSync } from 'node:child_process'
import { appendFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { setTimeout } from 'node:timers/promises'

const command = (file, args) => execFileSync(file, args, { encoding: 'utf8', timeout: 30_000 }).trim()

export function validateTag(tag) {
  if (!/^v\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/.test(tag)) throw new Error('Некорректный тег релиза')
}

export function resolveRelease(tag, run = command) {
  validateTag(tag)
  const sha = run('git', ['rev-parse', '--verify', `refs/tags/${tag}^{commit}`])
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Тег не разрешён в commit SHA')
  const pkg = JSON.parse(run('git', ['show', `${sha}:package.json`]))
  if (pkg.version !== tag.slice(1)) throw new Error('Версия package.json не соответствует тегу')
  return { tag, sha }
}

export async function requireSuccessfulCi(repository, sha, run = command, wait = setTimeout) {
  if (!/^[\w.-]+\/[\w.-]+$/.test(repository)) throw new Error('Некорректный repository')
  for (let attempt = 0; attempt < 60; attempt++) {
    const response = JSON.parse(
      run('gh', ['api', `repos/${repository}/actions/workflows/ci.yml/runs?head_sha=${sha}&per_page=100`])
    )
    const ci = response.workflow_runs
      .filter(
        (item) =>
          item.head_sha === sha &&
          item.head_repository?.full_name === repository &&
          ['push', 'workflow_dispatch'].includes(item.event)
      )
      .sort((a, b) => b.run_number - a.run_number || b.run_attempt - a.run_attempt)[0]
    if (!ci) throw new Error('Для релизного commit нет прогона CI')
    if (ci.status === 'completed') {
      if (ci.conclusion !== 'success') throw new Error(`CI завершился без успеха: ${ci.conclusion}`)
      return
    }
    if (!['queued', 'in_progress', 'waiting', 'pending', 'requested'].includes(ci.status))
      throw new Error(`Неизвестный статус CI: ${ci.status}`)
    if (attempt < 59) await wait(10_000)
  }
  throw new Error('Истекло время ожидания CI')
}

async function main() {
  const release = resolveRelease(process.env.RELEASE_TAG ?? '')
  await requireSuccessfulCi(process.env.GITHUB_REPOSITORY ?? '', release.sha)
  appendFileSync(process.env.GITHUB_OUTPUT, `tag=${release.tag}\nsha=${release.sha}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((error) => {
    console.error(error.message)
    process.exitCode = 1
  })
}
