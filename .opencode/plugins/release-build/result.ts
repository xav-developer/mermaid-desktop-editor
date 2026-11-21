import path from 'node:path'

export const PLATFORMS = ['macos', 'linux', 'windows'] as const
export type Platform = (typeof PLATFORMS)[number]

export interface BuildRequest {
  ref?: string
  platforms?: Platform[]
  dryRun?: boolean
}

export interface PlatformSummary {
  status: string
  artifacts: string[]
  error?: string
  checks?: Record<string, unknown>
}

export interface BuildSummary {
  ok: boolean
  status: string
  exitCode: number | null
  commit?: string
  shortCommit?: string
  version?: string
  output?: string
  startedAt?: string
  finishedAt?: string
  platforms: Record<string, PlatformSummary>
  error?: string
  checksums?: Record<string, unknown>
  outputTail?: string
}

export interface BuildMetadata {
  status?: string
  commit?: string
  shortCommit?: string
  version?: string
  startedAt?: string
  finishedAt?: string
  error?: string
  checksums?: Record<string, unknown>
  platforms?: Record<
    string,
    {
      status?: string
      artifacts?: string[]
      error?: string | null
      checks?: Record<string, unknown>
    }
  >
}

// Аргументы повторяют CLI script: [commit] [macos linux windows] [--dry-run].
export function buildArguments(request: BuildRequest): string[] {
  const requested = request.platforms?.length ? request.platforms : PLATFORMS
  for (const name of requested) {
    if (!PLATFORMS.includes(name)) throw new Error(`Неизвестная платформа: ${String(name)}`)
  }
  // Script всё равно собирает платформы в каноническом порядке, поэтому дубликаты и порядок нормализуются здесь.
  const platforms = PLATFORMS.filter((name) => requested.includes(name))
  return [...(request.ref ? [request.ref] : []), ...platforms, ...(request.dryRun ? ['--dry-run'] : [])]
}

export function summarizeBuild(
  metadata: BuildMetadata | undefined,
  options: { output?: string; exitCode: number | null; outputTail?: string }
): BuildSummary {
  const platforms: Record<string, PlatformSummary> = {}
  for (const [name, value] of Object.entries(metadata?.platforms ?? {})) {
    platforms[name] = {
      status: value.status ?? 'unknown',
      artifacts: (value.artifacts ?? []).map((artifact) =>
        options.output ? path.resolve(options.output, artifact) : artifact
      ),
      ...(value.error ? { error: value.error } : {}),
      ...(value.checks ? { checks: value.checks } : {})
    }
  }
  const status = metadata?.status ?? 'unknown'
  return {
    ok: status === 'success' && options.exitCode === 0,
    status,
    exitCode: options.exitCode,
    ...(metadata?.commit ? { commit: metadata.commit } : {}),
    ...(metadata?.shortCommit ? { shortCommit: metadata.shortCommit } : {}),
    ...(metadata?.version ? { version: metadata.version } : {}),
    ...(options.output ? { output: options.output } : {}),
    ...(metadata?.startedAt ? { startedAt: metadata.startedAt } : {}),
    ...(metadata?.finishedAt ? { finishedAt: metadata.finishedAt } : {}),
    platforms,
    ...(metadata?.error ? { error: metadata.error } : {}),
    ...(metadata?.checksums ? { checksums: metadata.checksums } : {}),
    ...(options.outputTail ? { outputTail: options.outputTail } : {})
  }
}

export function tailOutput(text: string, limit: number): string {
  const normalized = text.replace(/\r\n/g, '\n').trim()
  if (normalized.length <= limit) return normalized
  return `…\n${normalized.slice(-limit)}`
}
