import { promises as fs } from 'node:fs'
import path from 'node:path'
import { LOG_MAX_FILE_BYTES, LOG_MAX_FILES } from '@shared/constants'

export type LogLevel = 'debug' | 'info' | 'warn' | 'error'

interface LogRecord {
  ts: string
  level: LogLevel
  event: string
  data?: Record<string, unknown>
}

/**
 * JSON-lines логгер с ротацией. Никогда не пишет содержимое документов
 * и полные пути (спецификация §12.7, §18).
 */
export class Logger {
  private queue: Promise<void> = Promise.resolve()

  constructor(private readonly dir: string) {}

  debug(event: string, data?: Record<string, unknown>): void {
    this.write('debug', event, data)
  }

  info(event: string, data?: Record<string, unknown>): void {
    this.write('info', event, data)
  }

  warn(event: string, data?: Record<string, unknown>): void {
    this.write('warn', event, data)
  }

  error(event: string, data?: Record<string, unknown>): void {
    this.write('error', event, data)
  }

  private write(level: LogLevel, event: string, data?: Record<string, unknown>): void {
    if (level === 'debug' && !process.env['MDE_DEBUG']) return
    const record: LogRecord = {
      ts: new Date().toISOString(),
      level,
      event,
      ...(data ? { data } : {})
    }
    const line = `${JSON.stringify(record)}\n`
    this.queue = this.queue
      .then(() => this.append(line))
      .catch(() => {
        /* логирование не должно ломать приложение */
      })
  }

  private async append(line: string): Promise<void> {
    await fs.mkdir(this.dir, { recursive: true })
    const file = path.join(this.dir, 'main.log')
    await fs.appendFile(file, line, 'utf8')
    await this.rotateIfNeeded()
  }

  private async rotateIfNeeded(): Promise<void> {
    const file = path.join(this.dir, 'main.log')
    try {
      const stat = await fs.stat(file)
      if (stat.size < LOG_MAX_FILE_BYTES) return
      for (let i = LOG_MAX_FILES - 1; i >= 1; i--) {
        const from = path.join(this.dir, `main.${i}.log`)
        const to = path.join(this.dir, `main.${i + 1}.log`)
        await fs.rename(from, to).catch(() => undefined)
      }
      await fs.rename(file, path.join(this.dir, 'main.1.log')).catch(() => undefined)
    } catch {
      /* файла ещё нет */
    }
  }

  async flush(): Promise<void> {
    await this.queue
  }
}
