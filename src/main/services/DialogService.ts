import { dialog, type BrowserWindow, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import type {
  ConfirmDiscardRequest,
  ConfirmUnsavedRequest,
  ConfirmUnsavedResult,
  ConflictDialogRequest,
  ConflictDialogResult,
  DialogErrorRequest,
  DocumentFormat,
  DiskSnapshot
} from '@shared/ipc'
import type { Logger } from './Logger'
import { t } from '@shared/i18n'

const MERMAID_FILTERS = [
  { name: 'Mermaid / Markdown', extensions: ['mmd', 'mermaid', 'md'] },
  {
    get name() {
      return t('allFiles')
    },
    extensions: ['*']
  }
]

/** Системные диалоги. Единственное место, где Renderer может получить путь (через Main). */
function e2e(name: string): string | undefined {
  return process.env['MDE_E2E'] === '1' ? process.env[name] : undefined
}

function e2ePathFor(defaultName: string, extension: string): string | null {
  const exact = e2e('MDE_E2E_SAVE_PATH')
  if (exact) return exact
  const dir = e2e('MDE_E2E_SAVE_DIR')
  if (!dir) return null
  const base = defaultName.replace(/[/\\\\]/g, '_') || `diagram${extension}`
  return `${dir}/${base.endsWith(extension) ? base : base + extension}`
}

export class DialogService {
  constructor(private readonly logger: Logger) {}

  async openFolder(win: BrowserWindow | null): Promise<string | null> {
    const override = e2e('MDE_E2E_OPEN_FOLDER')
    if (override !== undefined) return override || null
    const options: OpenDialogOptions = { title: t('openFolder'), properties: ['openDirectory'] }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    return result.canceled ? null : (result.filePaths[0] ?? null)
  }

  async confirmExport(win: BrowserWindow | null, target: string, exists: boolean): Promise<boolean> {
    if (e2e('MDE_E2E_CONFIRM') !== undefined) return e2e('MDE_E2E_CONFIRM') !== 'cancel'
    if (e2e('MDE_E2E') === '1') return true
    const options = {
      type: exists ? ('warning' as const) : ('question' as const),
      buttons: [exists ? t('overwrite') : t('exportAction'), t('cancel')],
      defaultId: 1,
      cancelId: 1,
      title: t('confirmation'),
      message: target
    }
    const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
    return result.response === 0
  }

  async confirmOverwrite(win: BrowserWindow | null, disk: DiskSnapshot): Promise<boolean> {
    if (e2e('MDE_E2E_CONFIRM') !== undefined) return e2e('MDE_E2E_CONFIRM') !== 'cancel'
    const options = {
      type: 'warning' as const,
      buttons: [t('overwrite'), t('cancel')],
      defaultId: 1,
      cancelId: 1,
      title: t('confirmation'),
      message: t('overwriteVersion', { path: disk.path, mtime: disk.mtimeMs ?? '—', hash: disk.hash ?? '—' })
    }
    const result = win ? await dialog.showMessageBox(win, options) : await dialog.showMessageBox(options)
    return result.response === 0
  }

  async openDocuments(win: BrowserWindow | null, single = false): Promise<string[] | null> {
    const override = e2e('MDE_E2E_OPEN_PATHS')
    if (override !== undefined) {
      try {
        const parsed = JSON.parse(override) as unknown
        if (Array.isArray(parsed) && parsed.every((item) => typeof item === 'string')) {
          return parsed.length > 0 ? parsed : null
        }
      } catch {
        return null
      }
      return null
    }
    const options: OpenDialogOptions = {
      title: t('openTitle'),
      properties: single ? ['openFile'] : ['openFile', 'multiSelections'],
      filters: MERMAID_FILTERS
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths
  }

  async saveDocument(
    win: BrowserWindow | null,
    defaultName: string,
    format: DocumentFormat = 'mermaid'
  ): Promise<string | null> {
    if (e2e('MDE_E2E_CANCEL_SAVE') === '1') return null
    const override = e2ePathFor(defaultName, format === 'markdown' ? '.md' : '.mmd')
    if (override) return override
    const options: SaveDialogOptions = {
      title: t('saveTitle'),
      defaultPath: defaultName,
      filters: MERMAID_FILTERS,
      properties: ['createDirectory', 'showOverwriteConfirmation']
    }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    return result.filePath
  }

  async saveExport(win: BrowserWindow | null, defaultName: string, kind: 'svg'): Promise<string | null> {
    if (e2e('MDE_E2E_CANCEL_SAVE') === '1') return null
    const override = e2ePathFor(defaultName, `.${kind}`)
    if (override) return override
    const filter = { name: 'SVG', extensions: ['svg'] }
    const options: SaveDialogOptions = {
      title: t('exportSvg'),
      defaultPath: defaultName,
      filters: [filter],
      properties: ['createDirectory', 'showOverwriteConfirmation']
    }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    return result.filePath
  }

  async confirmUnsaved(win: BrowserWindow | null, req: ConfirmUnsavedRequest): Promise<ConfirmUnsavedResult> {
    const override = e2e('MDE_E2E_CONFIRM')
    if (override === 'save' || override === 'discard' || override === 'cancel') return override
    const result = win
      ? await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: [t('save'), t('dontSave'), t('cancel')],
          defaultId: 0,
          cancelId: 2,
          title: t('unsaved'),
          message: t('saveChanges', { name: req.fileName }),
          detail: req.hasPath ? t('loseChanges') : t('noPath')
        })
      : { response: 2 }
    if (result.response === 0) return 'save'
    if (result.response === 1) return 'discard'
    return 'cancel'
  }

  async conflict(win: BrowserWindow | null, req: ConflictDialogRequest): Promise<ConflictDialogResult> {
    const override = e2e('MDE_E2E_CONFLICT')
    if (override === 'reload' || override === 'keep' || override === 'openCopy') return override
    this.logger.info('dialog.conflict')
    const result = win
      ? await dialog.showMessageBox(win, {
          type: 'warning',
          buttons: [t('reloadDisk'), t('keep'), t('openCopy')],
          defaultId: 2,
          cancelId: 2,
          title: t('conflictTitle'),
          message: t('conflictIntro', { name: req.fileName }),
          detail: t('conflictChoice')
        })
      : { response: 2 }
    if (result.response === 0) return 'reload'
    if (result.response === 1) return 'keep'
    return 'openCopy'
  }

  async confirmDiscard(win: BrowserWindow | null, req: ConfirmDiscardRequest): Promise<boolean> {
    const result = win
      ? await dialog.showMessageBox(win, {
          type: 'question',
          buttons: [t('continue'), t('cancel')],
          defaultId: 1,
          cancelId: 1,
          title: t('confirmation'),
          message: t('discardChanges', { name: req.fileName }),
          detail: t('irreversible')
        })
      : { response: 1 }
    return result.response === 0
  }

  async showError(win: BrowserWindow | null, req: DialogErrorRequest): Promise<void> {
    if (win) {
      await dialog.showMessageBox(win, {
        type: 'error',
        buttons: [t('ok')],
        title: req.title,
        message: req.title,
        detail: req.message
      })
    }
  }
}
