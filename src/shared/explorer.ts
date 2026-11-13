/** Пути внутри дерева используют "/" независимо от платформы; корень — пустая строка. */
export interface ExplorerEntry {
  name: string
  relativePath: string
  kind: 'directory' | 'file' | 'directory-link'
  path: string
  canonicalPath?: string
}

export type ExplorerError = 'unavailable' | 'watch' | 'limit' | 'busy'
export interface ExplorerState {
  generation: number
  rootPath: string | null
  visible: boolean
  width: number
  error?: ExplorerError
}
export type ExplorerRootResult =
  | { ok: true; state: ExplorerState }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; error: ExplorerError }

export interface ExplorerDirectoryRequest {
  generation: number
  relativePath: string
}
export interface ExplorerInvalidation extends ExplorerDirectoryRequest {
  revision: number
  error?: ExplorerError
}
export type ExplorerListing = Omit<ExplorerInvalidation, 'error'> &
  ({ ok: true; entries: ExplorerEntry[] } | { ok: false; error: ExplorerError | 'canceled' })

export interface ExplorerSubscriptions {
  generation: number
  paths: string[]
}
export interface ExplorerExternalResult {
  files: string[]
  ignoredFolders: number
  root?: ExplorerRootResult
}

export const EXPLORER_MIN_WIDTH = 140
export const EXPLORER_MAX_WIDTH = 480
export const EXPLORER_MAX_WATCHERS = 512
export const EXPLORER_MAX_TRAVERSAL = 5000

export function isExplorerRelativePath(value: unknown, platform?: NodeJS.Platform): value is string {
  return (
    typeof value === 'string' &&
    value.length <= 4096 &&
    !value.includes('\0') &&
    (platform !== 'win32' || (!value.includes('\\') && !value.includes(':'))) &&
    (value === '' || value.split('/').every((part) => part !== '' && part !== '.' && part !== '..'))
  )
}

export function isExplorerGeneration(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

export function inExplorerBranch(candidate: string, parent: string): boolean {
  return parent === '' || candidate === parent || candidate.startsWith(`${parent}/`)
}
