import { appendFileSync } from 'node:fs'
import { basename } from 'node:path'
import type { Reporter, TestCase, TestResult } from '@playwright/test/reporter'

export default class RetrySummary implements Reporter {
  private readonly retries: string[] = []

  onTestEnd(test: TestCase, result: TestResult): void {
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
