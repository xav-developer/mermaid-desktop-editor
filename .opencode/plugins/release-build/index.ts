import { Plugin } from '@opencode/plugin'
import { spawn } from 'node:child_process'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { PLATFORMS, buildArguments, summarizeBuild, tailOutput } from './result'
import type { BuildMetadata, BuildRequest } from './result'

const SCRIPT = path.join('scripts', 'release-build.mjs')
const MAX_OUTPUT = 20_000

interface RunResult {
  exitCode: number | null
  stdout: string
  combined: string
  aborted: boolean
}

async function isFile(file: string): Promise<boolean> {
  try {
    return (await fs.stat(file)).isFile()
  } catch {
    return false
  }
}

// Tool запускается из активной Location, а script живёт в корне repository.
async function findScript(directory: string): Promise<string | undefined> {
  for (let current = path.resolve(directory); ; current = path.dirname(current)) {
    const candidate = path.join(current, SCRIPT)
    if (await isFile(candidate)) return candidate
    if (path.dirname(current) === current) return undefined
  }
}

function append(current: string, text: string): string {
  const next = current + text
  return next.length > MAX_OUTPUT ? next.slice(-MAX_OUTPUT) : next
}

function runScript(
  script: string,
  root: string,
  args: string[],
  onLine: (line: string) => void,
  signal: AbortSignal
): Promise<RunResult> {
  return new Promise((resolve, reject) => {
    let aborted = signal.aborted
    let stdout = ''
    let combined = ''
    let pending = ''
    let killTimer: ReturnType<typeof setTimeout> | undefined
    const child = spawn('node', [script, ...args], {
      cwd: root,
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      detached: process.platform !== 'win32',
      shell: false
    })

    const stop = (name: NodeJS.Signals) => {
      if (!child.pid) return
      try {
        // Script и его npm/docker-процессы живут в одной группе, поэтому сигнал получают все.
        if (process.platform === 'win32') child.kill(name)
        else process.kill(-child.pid, name)
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ESRCH') {
          console.warn(`release_build: не удалось остановить сборку: ${(error as Error).message}`)
        }
      }
    }
    const abort = () => {
      aborted = true
      stop('SIGTERM')
      killTimer = setTimeout(() => stop('SIGKILL'), 5000)
      killTimer.unref?.()
    }
    if (signal.aborted) abort()
    else signal.addEventListener('abort', abort, { once: true })

    const lines = (text: string) => {
      pending = append(pending, text)
      const parts = pending.split(/\r?\n/)
      pending = parts.pop() ?? ''
      for (const part of parts) {
        const line = part.trim()
        if (line) onLine(line)
      }
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      const text = chunk.toString()
      stdout = append(stdout, text)
      combined = append(combined, text)
      lines(text)
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      combined = append(combined, chunk.toString())
    })

    const finish = () => {
      signal.removeEventListener('abort', abort)
      if (killTimer) clearTimeout(killTimer)
    }
    child.on('error', (error) => {
      finish()
      reject(new Error(`Не удалось запустить node: ${error.message}`))
    })
    child.on('close', (code) => {
      finish()
      if (pending.trim()) onLine(pending.trim())
      resolve({ exitCode: code, stdout, combined, aborted })
    })
  })
}

// Script печатает "<этап>: <каталог>"; последний абсолютный путь — каталог сборки.
function locateOutput(stdout: string): string | undefined {
  let found: string | undefined
  for (const line of stdout.split(/\r?\n/)) {
    const match = /^[^:]+: (.+)$/.exec(line.trim())
    const value = match?.[1]?.trim()
    if (value && path.isAbsolute(value)) found = value
  }
  return found
}

async function readMetadata(output: string | undefined): Promise<BuildMetadata | undefined> {
  if (!output) return undefined
  try {
    return JSON.parse(await fs.readFile(path.join(output, 'build.json'), 'utf8')) as BuildMetadata
  } catch {
    return undefined
  }
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text.trim())
  } catch {
    return undefined
  }
}

export default Plugin.define({
  id: 'release-build',
  async setup(ctx) {
    let running = false
    let active: AbortController | undefined

    await ctx.tool.transform((editor) => {
      editor.namespace({ name: 'release', description: 'Сборка release-артефактов' })
      editor.add({
        name: 'build',
        options: { namespace: 'release', codemode: true },
        description:
          'Собирает release-артефакты выбранного Git commit через scripts/release-build.mjs: ' +
          'macOS .app, Linux .AppImage, Windows portable .exe. Вызов блокируется до конца сборки ' +
          '(обычно 2–10+ минут), прогресс по платформам идёт в статус tool. Возвращает JSON: ' +
          'status, version, commit, абсолютные пути артефактов, проверки и ошибки по платформам. ' +
          'status partial/failed или ненулевой exitCode означает неуспех.',
        input: {
          type: 'object',
          properties: {
            ref: {
              type: 'string',
              description: 'Git commit, tag или branch. По умолчанию HEAD.'
            },
            platforms: {
              type: 'array',
              items: { type: 'string', enum: [...PLATFORMS] },
              minItems: 1,
              uniqueItems: true,
              description: 'Платформы сборки. По умолчанию все три.'
            },
            dryRun: {
              type: 'boolean',
              description: 'Только разрешить commit и показать план, без сборки.'
            }
          },
          additionalProperties: false
        },
        execute: async (input, context) => {
          if (running) throw new Error('Сборка уже выполняется: дождитесь завершения текущего вызова.')

          const request = (input ?? {}) as BuildRequest
          const args = buildArguments(request)
          const script = await findScript(ctx.location.directory)
          if (!script) {
            throw new Error(`Не найден ${SCRIPT} в ${ctx.location.directory} или выше по дереву каталогов.`)
          }

          const controller = new AbortController()
          const forward = () => controller.abort()
          context.signal.addEventListener('abort', forward, { once: true })
          running = true
          active = controller
          try {
            const result = await runScript(
              script,
              path.dirname(path.dirname(script)),
              args,
              (line) => {
                void context.progress({ status: line }).catch(() => {})
              },
              controller.signal
            )

            if (request.dryRun && result.exitCode === 0) {
              const plan = parseJson(result.stdout)
              if (plan) {
                return {
                  content: `План сборки (--dry-run), артефакты не создавались:\n${JSON.stringify(plan, null, 2)}`,
                  metadata: { ok: true, status: 'dry-run' }
                }
              }
            }

            const output = locateOutput(result.stdout)
            const metadata = await readMetadata(output)
            if (!metadata) {
              const reason = result.aborted ? 'Сборка прервана' : `Сборка не создала build.json`
              return {
                content: `${reason} (exit ${result.exitCode}):\n${tailOutput(result.combined, 6000)}`,
                metadata: { ok: false, status: result.aborted ? 'aborted' : 'unknown' }
              }
            }

            const summary = summarizeBuild(metadata, { output, exitCode: result.exitCode })
            const label = result.aborted
              ? 'Сборка прервана'
              : summary.ok
                ? 'Сборка успешна'
                : 'Сборка неуспешна'
            const identity = [summary.version && `v${summary.version}`, summary.shortCommit ?? summary.commit]
              .filter(Boolean)
              .join(' ')
            return {
              content: `${label}${identity ? ` — ${identity}` : ''}\n${JSON.stringify(summary, null, 2)}`,
              metadata: { ok: summary.ok, status: summary.status, ...(output ? { output } : {}) }
            }
          } finally {
            running = false
            active = undefined
            context.signal.removeEventListener('abort', forward)
          }
        }
      })
    })

    return () => active?.abort()
  }
})
