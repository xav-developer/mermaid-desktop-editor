import { dialog, type BrowserWindow, type OpenDialogOptions, type SaveDialogOptions } from 'electron'
import type {
  ConfirmDiscardRequest,
  ConfirmUnsavedRequest,
  ConfirmUnsavedResult,
  ConflictDialogRequest,
  ConflictDialogResult,
  DialogErrorRequest
} from '@shared/ipc'
import type { Logger } from './Logger'

const MERMAID_FILTERS = [
  { name: 'Mermaid', extensions: ['mmd', 'mermaid'] },
  { name: 'Все файлы', extensions: ['*'] }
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

  async openDocuments(win: BrowserWindow | null): Promise<string[] | null> {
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
      title: 'Открыть Mermaid-диаграмму',
      properties: ['openFile', 'multiSelections'],
      filters: MERMAID_FILTERS
    }
    const result = win ? await dialog.showOpenDialog(win, options) : await dialog.showOpenDialog(options)
    if (result.canceled || result.filePaths.length === 0) return null
    return result.filePaths
  }

  async saveDocument(win: BrowserWindow | null, defaultName: string): Promise<string | null> {
    if (e2e('MDE_E2E_CANCEL_SAVE') === '1') return null
    const override = e2ePathFor(defaultName, '.mmd')
    if (override) return override
    const options: SaveDialogOptions = {
      title: 'Сохранить диаграмму',
      defaultPath: defaultName,
      filters: MERMAID_FILTERS,
      properties: ['createDirectory', 'showOverwriteConfirmation']
    }
    const result = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options)
    if (result.canceled || !result.filePath) return null
    return result.filePath
  }

  async saveExport(
    win: BrowserWindow | null,
    defaultName: string,
    kind: 'svg' | 'png'
  ): Promise<string | null> {
    if (e2e('MDE_E2E_CANCEL_SAVE') === '1') return null
    const override = e2ePathFor(defaultName, `.${kind}`)
    if (override) return override
    const filter =
      kind === 'svg' ? { name: 'SVG', extensions: ['svg'] } : { name: 'PNG', extensions: ['png'] }
    const options: SaveDialogOptions = {
      title: kind === 'svg' ? 'Экспорт в SVG' : 'Экспорт в PNG',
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
          buttons: ['Сохранить', 'Не сохранять', 'Отмена'],
          defaultId: 0,
          cancelId: 2,
          title: 'Несохранённые изменения',
          message: `Сохранить изменения в «${req.fileName}»?`,
          detail: req.hasPath
            ? 'Если не сохранить, изменения будут потеряны.'
            : 'У документа ещё нет файла: потребуется выбрать место сохранения.'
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
          buttons: ['Перезагрузить с диска', 'Оставить мою версию', 'Открыть дисковую копию'],
          defaultId: 2,
          cancelId: 2,
          title: 'Файл изменён на диске',
          message: `Файл «${req.fileName}» был изменён внешней программой.`,
          detail:
            'Перезагрузка потеряет ваши несохранённые правки. «Оставить мою версию» перезапишет файл на диске при сохранении. «Открыть дисковую копию» создаст новую вкладку с версией с диска — ничего не потеряется.'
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
          buttons: ['Продолжить', 'Отмена'],
          defaultId: 1,
          cancelId: 1,
          title: 'Подтверждение',
          message: `Удалить несохранённые изменения «${req.fileName}»?`,
          detail: 'Это действие нельзя отменить.'
        })
      : { response: 1 }
    return result.response === 0
  }

  async showError(win: BrowserWindow | null, req: DialogErrorRequest): Promise<void> {
    if (win) {
      await dialog.showMessageBox(win, {
        type: 'error',
        buttons: ['ОК'],
        title: req.title,
        message: req.title,
        detail: req.message
      })
    }
  }
}
