import type { BrowserWindow } from 'electron'
import type { Logger } from '../services/Logger'
import type { SettingsStore } from '../services/SettingsStore'
import type { FileService } from '../services/FileService'
import type { DocumentRegistry } from '../services/DocumentRegistry'
import type { FileWatcher } from '../services/FileWatcher'
import type { RecoveryStore } from '../services/RecoveryStore'
import type { DialogService } from '../services/DialogService'
import type { DirectoryExplorer } from '../services/DirectoryExplorer'

export interface AppContext {
  getExplorer: () => DirectoryExplorer | null
  logger: Logger
  settings: SettingsStore
  files: FileService
  registry: DocumentRegistry
  watcher: FileWatcher
  recovery: RecoveryStore
  dialogs: DialogService
  isDev: boolean
  getWindow: () => BrowserWindow | null
  canMutate: (owner: Electron.WebContents | undefined) => boolean
  beginMutation: (owner: Electron.WebContents | undefined) => () => void
  send: (channel: string, payload?: unknown) => void
  setDirtyCount: (count: number) => void
  allowClose: () => void
  cancelClose: () => void
  finishClose: () => void
  rebuildMenu: () => void
  nextUntitledName: () => string
}
