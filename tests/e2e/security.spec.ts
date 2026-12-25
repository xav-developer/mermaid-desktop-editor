import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { AuditedSession } from '../../src/main/networkAudit'
import { launchApp, setContent, waitForRender } from './helpers'

test('S-8: запуск, редактирование, рендер и экспорт SVG без внешних запросов', async () => {
  const run = await launchApp({ env: { MDE_E2E_NETWORK_AUDIT: '1', ELECTRON_RENDERER_URL: '' } })
  try {
    const { page } = run
    await page.locator('.cm-content').click()
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
    await page.keyboard.insertText('flowchart TD\n  Start --> OfflineResult')
    await expect(page.locator('.preview__canvas svg')).toContainText('OfflineResult')
    expect(await waitForRender(page)).toBe('ok')

    await page.getByRole('button', { name: 'Экспорт…' }).click()
    await page.getByRole('button', { name: 'Экспортировать' }).click()
    await expect(page.locator('.toast--success')).toContainText('SVG сохранён:')
    const files = (await fs.readdir(run.workDir)).filter((file) => file.endsWith('.svg'))
    expect(files).toHaveLength(1)
    const svg = await fs.readFile(path.join(run.workDir, files[0]!), 'utf8')
    expect(/^<svg\b.*OfflineResult.*<\/svg>\s*$/s.test(svg)).toBe(true)

    await page.getByRole('button', { name: 'Примеры', exact: true }).click()
    await page.getByRole('option', { name: /kanban/ }).click()
    const scheme = page.getByRole('dialog').getByRole('img', { name: 'Канбан-доска' })
    // При переносе заголовка карточки между tspan в textContent пропадает пробел.
    const kanban = scheme.locator('svg[aria-roledescription="kanban"]')
    await expect(kanban).toContainText(/Create\s*Documentation/)
    await expect(kanban).toContainText('MC-2038')
    const links = await scheme.evaluate((el) =>
      [...el.shadowRoot!.querySelectorAll('[href], [src], [*|href]')].map(
        (node) => node.getAttribute('href') ?? node.getAttribute('xlink:href') ?? node.getAttribute('src')
      )
    )
    expect(links.filter((link) => /^(https?:)?\/\//i.test(link ?? ''))).toEqual([])
    await page.keyboard.press('Escape')

    const audits = await run.app.evaluate(({ BrowserWindow, session }) =>
      BrowserWindow.getAllWindows().map(({ webContents }) => {
        const ses: AuditedSession = webContents.session
        return { main: ses === session.defaultSession, ...ses.__mdeNetworkAudit }
      })
    )
    // Первая навигация каждой сессии должна попасть в оба независимых источника.
    const index = { index: 1, render: 0, external: 0 }
    const render = { index: 0, render: 1, external: 0 }
    expect(audits).toHaveLength(2)
    expect(audits).toContainEqual({ main: true, filter: index, cdp: index, blocked: 0, failures: 0 })
    expect(audits).toContainEqual({ main: false, filter: render, cdp: render, blocked: 0, failures: 0 })
  } finally {
    await run.close()
  }
})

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
  let externalRequests = 0
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  page.on('request', (request) => {
    if (/^https?:/i.test(request.url())) externalRequests++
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
    expect(externalRequests).toBe(0)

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
