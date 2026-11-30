import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, setContent, waitForRender } from './helpers'

const MALICIOUS = [
  'flowchart TD',
  '  A["<img src=x onerror=alert(1)>"] --> B["<script>alert(2)</script>"]',
  '  click A "javascript:alert(3)"',
  '  click B "https://evil.example.com"'
].join('\n')

test('недоверенный Mermaid-код не исполняет JS и не создаёт внешних ссылок', async () => {
  const launched = await launchApp()
  const { page } = launched
  const dialogs: string[] = []
  const externalRequests: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url())) externalRequests.push(request.url())
  })

  try {
    await setContent(page, MALICIOUS)
    const outcome = await waitForRender(page)
    expect(['ok', 'error']).toContain(outcome)

    const dom = await page.evaluate(() => document.querySelector('.preview__canvas')?.innerHTML ?? '')
    expect(dom).not.toMatch(/<script/i)
    expect(dom).not.toMatch(/onerror=/i)
    expect(dom).not.toMatch(/javascript:/i)
    expect(dom).not.toMatch(/evil\.example\.com/i)
    expect(dialogs).toEqual([])

    expect(await page.evaluate(() => typeof (window as unknown as { require?: unknown }).require)).toBe(
      'undefined'
    )
    expect(
      await page.evaluate(() =>
        Object.keys((window as unknown as { api: Record<string, unknown> }).api).sort()
      )
    ).toEqual(['app', 'dialog', 'doc', 'explorer', 'export', 'recovery', 'render'])
    expect(await page.evaluate(() => Object.keys(window.api.explorer).sort())).toEqual([
      'addPath',
      'choose',
      'classify',
      'external',
      'identity',
      'onChanged',
      'preferences',
      'read',
      'remove',
      'retry',
      'state',
      'subscribe'
    ])
    expect(await page.evaluate(() => Object.keys(window.api.render).sort())).toEqual(['cancel', 'run'])
    const hostSurface = await launched.app.evaluate(async ({ BrowserWindow }) => {
      const host = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/render.html')
      )!
      return host.webContents.executeJavaScript(
        '({ api: typeof window.api, require: typeof require, bridge: Object.keys(window.renderHost).sort() })'
      )
    })
    expect(hostSurface).toEqual({ api: 'undefined', require: 'undefined', bridge: ['listen', 'result'] })
  } finally {
    await launched.close()
  }
})

test('директива init не понижает securityLevel', async () => {
  const launched = await launchApp()
  const { page } = launched
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  try {
    const attack = [
      '%%{init: {"securityLevel":"loose"}}%%',
      'flowchart TD',
      '  A["<img src=x onerror=alert(1)>"] --> B',
      '  click A "javascript:alert(2)"'
    ].join('\n')
    await setContent(page, attack)
    const outcome = await waitForRender(page)
    expect(['ok', 'error']).toContain(outcome)
    const dom = await page.evaluate(() => document.querySelector('.preview__canvas')?.innerHTML ?? '')
    expect(dom).not.toMatch(/onerror=/i)
    expect(dom).not.toMatch(/javascript:/i)
    expect(dom).not.toMatch(/<script/i)
    expect(dialogs).toEqual([])
  } finally {
    await launched.close()
  }
})

test('содержимое документов не попадает в логи', async () => {
  const launched = await launchApp()
  const { page, userData } = launched
  try {
    const secret = 'S3CR3T_DIAGRAM_CONTENT_9f2c'
    await setContent(page, `flowchart TD\n  ${secret}-->B`)
    await waitForRender(page)
    await page.waitForTimeout(1500)
    const log = await fs.readFile(path.join(userData, 'logs', 'main.log'), 'utf8')
    expect(log).not.toContain(secret)
    expect(log).toContain('doc.new')
  } finally {
    await launched.close()
  }
})

test('kanban ticketBaseUrl не создаёт активных внешних ссылок', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    const kanban = [
      '---',
      'config:',
      '  kanban:',
      "    ticketBaseUrl: 'https://mermaidchart.atlassian.net/browse/#TICKET#'",
      '---',
      'kanban',
      '  Todo',
      '    task[Задача]@{ ticket: MC-1 }'
    ].join('\n')
    await setContent(page, kanban)
    expect(await waitForRender(page)).toBe('ok')
    const hrefs = await page.evaluate(() =>
      [...document.querySelectorAll('.preview__canvas a, .preview__canvas image, .preview__canvas use')].map(
        (element) => element.getAttribute('href') ?? element.getAttribute('xlink:href') ?? ''
      )
    )
    expect(hrefs.filter((href) => /^https?:/i.test(href))).toEqual([])
  } finally {
    await launched.close()
  }
})

test('все типы диаграмм рендерятся через матрицу фикстур', async () => {
  test.setTimeout(180_000)
  const launched = await launchApp()
  const { page } = launched
  const failures: string[] = []
  try {
    const dir = path.resolve(process.cwd(), 'tests/fixtures/diagrams')
    const files = (await fs.readdir(dir)).sort()
    for (const file of files) {
      const code = await fs.readFile(path.join(dir, file), 'utf8')
      await setContent(page, code)
      const outcome = await waitForRender(page)
      if (outcome !== 'ok') {
        const state = await page.evaluate(() =>
          (
            window as unknown as {
              __MDE_TEST__: { getState: () => { tabs: { render: { error: { message: string } | null } }[] } }
            }
          ).__MDE_TEST__.getState()
        )
        failures.push(`${file}: ${outcome} ${state.tabs[0]?.render.error?.message ?? ''}`)
      }
    }
    expect(failures).toEqual([])
  } finally {
    await launched.close()
  }
})
