/** Пути внутри дерева используют "/" независимо от платформы; корень — пустая строка. */
export interface ExplorerEntry {
  name: string
  relativePath: string
  kind: 'directory' | 'file' | 'directory-link'
  path: string
  canonicalPath?: string
}

export type ExplorerError = 'unavailable' | 'watch' | 'limit' | 'busy'
export interface ExplorerRoot {
  id: string
  path: string
  error?: ExplorerError
}
export interface ExplorerState {
  revision: number
  roots: ExplorerRoot[]
  visible: boolean
  width: number
}
export type ExplorerRootResult =
  | { ok: true; rootId: string; state: ExplorerState }
  | { ok: false; canceled: true }
  | { ok: false; canceled?: false; error: ExplorerError; state: ExplorerState }
export type ExplorerRemoveResult =
  { ok: true; state: ExplorerState } | { ok: false; error: ExplorerError; state: ExplorerState }

export interface ExplorerDirectoryRequest {
  rootId: string
  relativePath: string
}
export interface ExplorerInvalidation extends ExplorerDirectoryRequest {
  revision: number
  error?: ExplorerError
  state?: ExplorerState
}
export type ExplorerListing = Omit<ExplorerInvalidation, 'error'> &
  ({ ok: true; entries: ExplorerEntry[] } | { ok: false; error: ExplorerError | 'canceled' })

export interface ExplorerSubscriptions {
  directories: ExplorerDirectoryRequest[]
}
export interface ExplorerExternalResult {
  files: string[]
  folders: Array<{ path: string; result: ExplorerRootResult }>
  classificationErrors?: Array<{ path: string; error: 'timeout' }>
  state: ExplorerState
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

export function inExplorerBranch(candidate: string, parent: string): boolean {
  return parent === '' || candidate === parent || candidate.startsWith(`${parent}/`)
}
