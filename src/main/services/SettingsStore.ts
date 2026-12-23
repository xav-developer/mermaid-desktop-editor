import { promises as fs } from 'node:fs'
import path from 'node:path'
import { randomUUID } from 'node:crypto'
import { DEFAULT_SETTINGS, mergeSettings, normalizeSettings } from '@shared/settings'
import { SETTINGS_DEBOUNCE_MS } from '@shared/constants'
import type { DeepPartial, Settings, SessionState } from '@shared/ipc'
import { SerialQueue } from '@shared/SerialQueue'
import type { Logger } from './Logger'
import { isRecord } from '@shared/validators'
import { migrateDocumentView } from './migrateDocumentView'

/**
 * Хранилище настроек в userData/settings.json. Атомарная запись, миграции по version,
 * восстановление после повреждённого файла (спецификация §8.1).
 */
export class SettingsStore {
  private current: Settings = structuredClone(DEFAULT_SETTINGS)
  private timer: NodeJS.Timeout | null = null
  private readonly writes = new SerialQueue()

  constructor(
    private readonly filePath: string,
    private readonly logger: Logger
  ) {}

  get(): Settings {
    return this.current
  }

  async load(): Promise<Settings> {
    let migrated = false
    try {
      const raw = await fs.readFile(this.filePath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
      if (isRecord(parsed) && isRecord(parsed.session) && Array.isArray(parsed.session.views)) {
        for (const entry of parsed.session.views) {
          if (!isRecord(entry)) continue
          const migration = migrateDocumentView(entry.view)
          entry.view = migration.value
          migrated ||= migration.changed
        }
      }
      this.current = normalizeSettings(parsed)
      this.logger.info('settings.loaded', { version: this.current.version })
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code
      if (code !== 'ENOENT') {
        const badPath = `${this.filePath}.bad-${Date.now()}`
        await fs.rename(this.filePath, badPath).catch(() => undefined)
        this.logger.warn('settings.corrupted', { code: code ?? 'PARSE' })
      }
      this.current = structuredClone(DEFAULT_SETTINGS)
    }
    // Ошибка cleanup — не повреждение JSON: не переименовываем файл с исходным текстом в .bad.
    if (migrated) {
      try {
        await this.saveNow()
      } catch (error) {
        this.logger.error('settings.migration_failed', {
          code: (error as NodeJS.ErrnoException).code ?? 'UNKNOWN'
        })
        throw new Error('Не удалось удалить legacy source из settings.json', { cause: error })
      }
    }
    return this.current
  }

  async update(patch: DeepPartial<Settings>): Promise<Settings> {
    this.current = mergeSettings(this.current, patch)
    this.scheduleSave()
    return this.current
  }

  async setSession(
    openPaths: string[],
    activePath: string | null,
    views?: SessionState['views']
  ): Promise<void> {
    this.current = normalizeSettings({
      ...this.current,
      session: { openPaths, activePath, ...(views ? { views } : {}) }
    })
    this.scheduleSave()
  }

  addRecentFile(filePath: string): Promise<void> {
    // Открытие файла должно ждать очистку, но не запись сессии при закрытии окна.
    return this.writes.run('recentFiles', async () => {
      const recent = [filePath, ...this.current.recentFiles.filter((p) => p !== filePath)].slice(0, 20)
      this.current = normalizeSettings({ ...this.current, recentFiles: recent })
      this.scheduleSave()
    })
  }

  clearRecentFiles(): Promise<void> {
    return this.writes.run('recentFiles', () =>
      this.writes.run('settings', async () => {
        await this.write({ ...this.current, recentFiles: [] })
        // Пока шла запись, могли измениться другие настройки.
        this.current = { ...this.current, recentFiles: [] }
      })
    )
  }

  private scheduleSave(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.saveNow().catch(() => undefined)
    }, SETTINGS_DEBOUNCE_MS)
  }

  private saveNow(): Promise<void> {
    return this.writes.run('settings', () => this.write(this.current))
  }

  private async write(settings: Settings): Promise<void> {
    const dir = path.dirname(this.filePath)
    const tmp = `${this.filePath}.${randomUUID()}.tmp`
    try {
      await fs.mkdir(dir, { recursive: true })
      const handle = await fs.open(tmp, 'wx', 0o600)
      try {
        await handle.writeFile(JSON.stringify(settings, null, 2), 'utf8')
        await handle.sync()
      } finally {
        await handle.close()
      }
      await fs.rename(tmp, this.filePath)
      this.logger.debug('settings.saved')
    } catch (error) {
      await fs.rm(tmp, { force: true }).catch(() => undefined)
      this.logger.error('settings.save_failed', { code: (error as NodeJS.ErrnoException).code ?? 'UNKNOWN' })
      throw error
    }
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer)
      this.timer = null
    }
    await this.saveNow()
  }
}
