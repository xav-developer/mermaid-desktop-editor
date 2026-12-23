import { appendFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'

export default class RetrySummary implements Reporter {
  private readonly retries: string[] = []

  onTestEnd(test: TestCase, result: TestResult): void {
    if (result.status === 'failed' || result.status === 'timedOut') {
      // После успешного повтора HTML-отчёт не загружается. Оставляем в журнале только тестовые данные.
      for (const { name, body } of result.attachments) {
        if (body && /^(history-(fill|keyboard)|about-scroll-(light|dark))$/.test(name)) {
          console.log(`${name}: ${body.toString('utf8')}`)
        }
      }
    }
    if (!result.retry) return
    const { file, line } = test.location
    const title = test.title.replace(/[\r\n`]/g, ' ')
    this.retries.push(`- \`${basename(file)}:${line} ${title}\` — повтор ${result.retry}: ${result.status}`)
  }

  onEnd(): void {
    const summary = process.env['GITHUB_STEP_SUMMARY']
    if (!summary || !this.retries.length) return
    appendFileSync(summary, `### Повторы E2E (${process.platform})\n\n${this.retries.join('\n')}\n`)
  }
}
