import { promises as fs } from 'node:fs'
import path from 'node:path'
import { DEFAULT_SETTINGS, mergeSettings, normalizeSettings } from '@shared/settings'
import { SETTINGS_DEBOUNCE_MS } from '@shared/constants'
import type { DeepPartial, Settings, SessionState } from '@shared/ipc'
import { SerialQueue } from '@shared/SerialQueue'
import type { Logger } from './Logger'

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
    try {
      const raw = await fs.readFile(this.filePath, 'utf8')
      const parsed: unknown = JSON.parse(raw)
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

  async addRecentFile(filePath: string): Promise<void> {
    const recent = [filePath, ...this.current.recentFiles.filter((p) => p !== filePath)].slice(0, 20)
    this.current = normalizeSettings({ ...this.current, recentFiles: recent })
    this.scheduleSave()
  }

  private scheduleSave(): void {
    if (this.timer) clearTimeout(this.timer)
    this.timer = setTimeout(() => {
      this.timer = null
      void this.saveNow().catch(() => undefined)
    }, SETTINGS_DEBOUNCE_MS)
  }

  private saveNow(): Promise<void> {
    return this.writes.run('settings', () => this.write())
  }

  private async write(): Promise<void> {
    const dir = path.dirname(this.filePath)
    const tmp = `${this.filePath}.${process.pid}.tmp`
    try {
      await fs.mkdir(dir, { recursive: true })
      await fs.writeFile(tmp, JSON.stringify(this.current, null, 2), 'utf8')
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
