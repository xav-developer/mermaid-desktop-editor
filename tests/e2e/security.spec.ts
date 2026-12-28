import { expect, test, type Locator } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { AuditedSession } from '../../src/main/networkAudit'
import { MERMAID_DIAGRAM_TYPES } from '../../src/shared/mermaidTypes'
import { activeTab, launchApp, setContent, waitForRender } from './helpers'

async function expectSafeKanban(preview: Locator, label: RegExp, ticket: string, file?: string) {
  const result = await preview.evaluate((svg, file) => {
    const root =
      file === undefined ? svg : new DOMParser().parseFromString(file, 'image/svg+xml').documentElement
    if (!(root instanceof SVGSVGElement) || root.querySelector('parsererror'))
      throw new Error('Некорректный SVG')
    const unsafe: string[] = []
    for (const node of [root, ...root.querySelectorAll('*')]) {
      if (node.localName.toLowerCase() === 'script') unsafe.push(node.localName)
      for (const { localName, value } of node.attributes) {
        if (/^on/i.test(localName) || (/^(href|src)$/i.test(localName) && !value.trim().startsWith('#'))) {
          unsafe.push(`${localName}=${value}`)
        }
      }
    }
    return {
      current: root.id === svg.id && root.getAttribute('aria-roledescription') === 'kanban',
      labels: [...root.querySelectorAll('text')].map((node) => node.textContent).join('\n'),
      unsafe
    }
  }, file)
  expect(result.current).toBe(true)
  expect(result.labels).toMatch(label)
  expect(result.labels).toContain(ticket)
  expect(result.unsafe).toEqual([])
}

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
    await expect(kanban).toBeVisible()
    expect(await kanban.evaluate((svg) => svg.getRootNode() instanceof ShadowRoot)).toBe(true)
    await expectSafeKanban(kanban, /Create\s*Documentation/, 'MC-2038')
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
    expect((await activeTab(page)).content).toBe(MALICIOUS)
    if (outcome === 'ok') await expect(page.locator('.preview__canvas > svg')).toBeVisible()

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
    expect((await activeTab(page)).content).toBe(attack)
    if (outcome === 'ok') await expect(page.locator('.preview__canvas > svg')).toBeVisible()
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
      '    task[SafeTask42]@{ ticket: MC-1 }'
    ].join('\n')
    await setContent(page, kanban)
    expect(await waitForRender(page)).toBe('ok')
    expect(await activeTab(page)).toMatchObject({ content: kanban, render: { diagramType: 'kanban' } })
    const preview = page.locator('.preview__canvas > svg')
    await expect(preview).toBeVisible()
    await expectSafeKanban(preview, /SafeTask42/, 'MC-1')
    await page.getByRole('button', { name: 'Экспорт…' }).click()
    await page.getByRole('button', { name: 'Экспортировать' }).click()
    await expect(page.locator('.toast--success')).toContainText('SVG сохранён:')
    const files = (await fs.readdir(launched.workDir)).filter((name) => name.endsWith('.svg'))
    expect(files).toHaveLength(1)
    const file = await fs.readFile(path.join(launched.workDir, files[0]!), 'utf8')
    await expectSafeKanban(preview, /SafeTask42/, 'MC-1', file)
  } finally {
    await launched.close()
  }
})

test('матрица: 34 примера и три дополнительных id дают актуальный SVG', async () => {
  test.setTimeout(180_000)
  const launched = await launchApp()
  const { page } = launched
  try {
    const dir = path.resolve(process.cwd(), 'tests/fixtures/diagrams')
    const files = (await fs.readdir(dir)).sort()
    expect(files).toHaveLength(34)
    expect(files).toEqual(MERMAID_DIAGRAM_TYPES.map(({ fixture }) => fixture).sort())
    const cases = [
      ...(await Promise.all(
        MERMAID_DIAGRAM_TYPES.map(async ({ id, fixture }) => ({
          id,
          code: await fs.readFile(path.join(dir, fixture), 'utf8')
        }))
      )),
      { id: 'flowchart-elk', code: 'flowchart-elk TD\nA --> B' },
      { id: 'railroad', code: 'railroad-beta\ndigit = terminal("0") ;' },
      { id: 'railroadPeg', code: 'railroad-peg-beta\nDigit <- "0" ;' }
    ]
    const svg = page.locator('.preview__canvas > svg')
    const seen = new Set<string>()
    for (const { id, code } of cases) {
      await setContent(page, code)
      const outcome = await waitForRender(page)
      const { content, render } = await activeTab(page)
      expect(outcome, `${id}: ${render.error?.message ?? ''}`).toBe('ok')
      expect(content, id).toBe(code)
      expect(render, id).toMatchObject({ kind: 'ok', diagramType: id })
      expect(render.svgLength, id).toBeGreaterThan(0)
      expect(render.width, id).toBeGreaterThan(0)
      expect(render.height, id).toBeGreaterThan(0)
      await expect(svg).toHaveAttribute('aria-roledescription', id)
      await expect(svg).toBeVisible()
      const requestId = await svg.evaluate((root) => root.id)
      expect(requestId, id).toMatch(/^mde-\d+$/)
      expect(seen.has(requestId), id).toBe(false)
      seen.add(requestId)
    }
  } finally {
    await launched.close()
  }
})
