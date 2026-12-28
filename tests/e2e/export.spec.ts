import { expect, test, type Locator } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { activeTab, launchApp, setContent, waitForRender, type LaunchedApp } from './helpers'
import { expectLayoutLoaded } from './mermaidLayout'
import { dependencies } from '../../package.json'
import { ERROR_MESSAGES } from '../../src/shared/errors'

test('single export IPC: .svg alias не меняет закрытый .md/.MD/.Md; non-md alias разрешён', async () => {
  const run = await launchApp()
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>'
  const bytes = Buffer.from('\uFEFF# User Markdown\r\n```mermaid\r\nA-->B\r\n```\r\n')
  try {
    for (const extension of ['md', 'MD', 'Md']) {
      const target = path.join(await fs.realpath(run.workDir), `closed.${extension}`)
      const name = `single-${extension}.svg`
      const alias = path.join(run.workDir, name)
      await fs.writeFile(target, bytes)
      await fs.symlink(target, alias)
      expect(
        await run.page.evaluate(({ svg, name }) => window.api.export.svg({ svg, suggestedName: name }), {
          svg,
          name
        })
      ).toEqual({
        ok: false,
        code: 'EXPORT_WRITE_FAILED',
        message: ERROR_MESSAGES.EXPORT_WRITE_FAILED
      })
      expect(await fs.readFile(target)).toEqual(bytes)
      expect(await fs.readlink(alias)).toBe(target)
      await fs.unlink(alias)
      await fs.unlink(target)
      expect(await fs.readdir(run.workDir)).toEqual([])
    }
    const target = path.join(await fs.realpath(run.workDir), 'allowed.svg')
    const alias = path.join(run.workDir, 'single.svg')
    await fs.writeFile(target, 'old SVG')
    await fs.symlink(target, alias)
    expect(
      await run.page.evaluate((svg) => window.api.export.svg({ svg, suggestedName: 'single.svg' }), svg)
    ).toMatchObject({
      ok: true,
      size: Buffer.byteLength(svg)
    })
    expect(await fs.readFile(target, 'utf8')).toBe(svg)
    expect(await fs.readlink(alias)).toBe(target)
  } finally {
    await run.close()
  }
})

test('batch export IPC: canonical Markdown — EXPORT_FAILED даже при skip; следующий index работает', async () => {
  const run = await launchApp()
  const image = { svg: '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"/>' }
  const bytes = Buffer.from('\uFEFF# User Markdown\r\n```mermaid\r\nA-->B\r\n```\r\n')
  try {
    await run.app.evaluate(({ dialog }, folder) => {
      dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [folder] })
    }, run.workDir)
    for (const overwrite of [true, false]) {
      const token = await run.page.evaluate(
        (overwrite) => window.api.export.batchStart({ name: 'diagram.mmd', overwrite }),
        overwrite
      )
      expect(token).not.toBeNull()
      for (const [offset, extension] of ['md', 'MD', 'Md'].entries()) {
        const index = offset + 1
        const target = path.join(await fs.realpath(run.workDir), `closed.${extension}`)
        const alias = path.join(run.workDir, `diagram-block-00${index}.svg`)
        await fs.writeFile(target, bytes)
        await fs.symlink(target, alias)
        expect(
          await run.page.evaluate(
            ({ token, index, image }) => window.api.export.batchWrite(token!, index, image),
            { token, index, image }
          )
        ).toEqual({
          ok: false,
          code: 'EXPORT_FAILED',
          message: ERROR_MESSAGES.EXPORT_WRITE_FAILED
        })
        expect(await fs.readFile(target)).toEqual(bytes)
        expect(await fs.readlink(alias)).toBe(target)
        await fs.unlink(alias)
        await fs.unlink(target)
        expect(await fs.readdir(run.workDir)).toEqual([])
      }
      expect(
        await run.page.evaluate(({ token, image }) => window.api.export.batchWrite(token!, 4, image), {
          token,
          image
        })
      ).toMatchObject({
        ok: true,
        size: Buffer.byteLength(image.svg)
      })
      const next = path.join(run.workDir, 'diagram-block-004.svg')
      expect(await fs.readFile(next, 'utf8')).toBe(image.svg)
      await fs.unlink(next)
      await run.page.evaluate((token) => window.api.export.batchEnd(token!), token)
    }
  } finally {
    await run.close()
  }
})

test('SVG: полная диаграмма независимо от zoom/pan, диалог и отмена', async () => {
  const run = await launchApp()
  try {
    await setContent(run.page, 'flowchart TD\n A[Start]-->B[Done]')
    expect(await waitForRender(run.page)).toBe('ok')
    const original = await run.page
      .locator('.preview__canvas svg')
      .evaluate((svg) => svg.getAttribute('viewBox'))
    await run.page.getByRole('button', { name: 'Экспорт…' }).click()
    await expect(run.page.locator('.dialog')).toContainText('Экспорт в SVG')
    await expect(run.page.locator('#export-format, #export-scale, #export-bg')).toHaveCount(0)
    await run.page.getByRole('button', { name: 'Отмена', exact: true }).click()
    expect((await fs.readdir(run.workDir)).filter((name) => name.endsWith('.svg'))).toEqual([])
    const preview = run.page.locator('.preview__viewport')
    await preview.hover()
    await run.page.mouse.wheel(0, -500)
    const box = await preview.boundingBox()
    if (!box) throw new Error('Нет preview')
    await run.page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await run.page.mouse.down()
    await run.page.mouse.move(box.x + box.width / 2 + 100, box.y + box.height / 2 + 60)
    await run.page.mouse.up()
    await run.page.getByRole('button', { name: 'Экспорт…' }).click()
    await run.page.getByRole('button', { name: 'Экспортировать' }).click()
    await expect
      .poll(async () => (await fs.readdir(run.workDir)).find((name) => name.endsWith('.svg')))
      .toBeTruthy()
    const file = (await fs.readdir(run.workDir)).find((name) => name.endsWith('.svg'))!
    const svg = await fs.readFile(path.join(run.workDir, file), 'utf8')
    expect(svg).toContain(`viewBox="${original}"`)
    expect(svg).toContain('Start')
    expect(svg).toContain('Done')
    expect(svg).not.toMatch(/<svg[^>]*style="[^"]*max-width/i)
    expect(svg).not.toMatch(/href="https?:/i)
  } finally {
    await run.close()
  }
})

async function renderAndExport({ app, page, workDir }: LaunchedApp, code: string, id: string) {
  await setContent(page, code)
  expect(await waitForRender(page)).toBe('ok')
  const { content, render } = await activeTab(page)
  expect(content).toBe(code)
  expect(render).toMatchObject({ kind: 'ok', diagramType: id })
  expect(render.width).toBeGreaterThan(0)
  expect(render.height).toBeGreaterThan(0)
  const preview = page.locator('.preview__canvas > svg')
  await expect(preview).toHaveAttribute('aria-roledescription', id)
  await expect(preview).toBeVisible()
  const requestId = await preview.evaluate((svg) => svg.id)
  expect(requestId).toMatch(/^mde-\d+$/)

  // Каждый рендер пишет в новый файл, даже если имя вкладки не менялось.
  const file = path.join(workDir, `${requestId}.svg`)
  expect(await fs.readdir(workDir)).not.toContain(path.basename(file))
  await app.evaluate((_, file) => {
    process.env.MDE_E2E_SAVE_PATH = file
  }, file)
  await page.getByRole('button', { name: 'Экспорт…' }).click()
  await page.getByRole('button', { name: 'Экспортировать' }).click()
  await expect.poll(() => fs.readdir(workDir)).toContain(path.basename(file))
  const source = await fs.readFile(file, 'utf8')
  // Отдельное дерево: стили и ссылки файла не должны использовать id из предпросмотра.
  await page.evaluate((source) => {
    const doc = new DOMParser().parseFromString(source, 'image/svg+xml')
    if (doc.querySelector('parsererror') || !(doc.documentElement instanceof SVGSVGElement)) {
      throw new Error('Некорректный файл SVG')
    }
    document.getElementById('saved-svg')?.remove()
    const host = document.createElement('div')
    host.id = 'saved-svg'
    host.style.position = 'absolute'
    host.style.left = '-10000px'
    host.attachShadow({ mode: 'open' }).append(document.importNode(doc.documentElement, true))
    document.body.append(host)
  }, source)
  const saved = page.locator('#saved-svg svg').first()
  await expect(saved).toHaveAttribute('id', requestId)
  await expect(saved).toHaveAttribute('aria-roledescription', id)
  await expect(saved).toHaveAttribute('width', String(Math.ceil(render.width)))
  await expect(saved).toHaveAttribute('height', String(Math.ceil(render.height)))
  await expect(saved).toBeVisible()
  return { trees: [preview, saved], source }
}

async function expectLocalSvg(svg: Locator) {
  const issues = await svg.evaluate((root) => {
    const nodes = [root, ...root.querySelectorAll('*')]
    const ids = new Set(nodes.map((node) => node.id).filter(Boolean))
    const issues: string[] = []
    function check(url: string) {
      if (!url.startsWith('#') || !ids.has(url.slice(1))) issues.push(url)
    }
    function checkStyle(css: string) {
      if (/@import/i.test(css)) issues.push('@import')
      for (const match of css.matchAll(/url\(\s*['"]?([^'")]+)['"]?\s*\)/gi)) check(match[1]!.trim())
    }
    for (const node of nodes) {
      if (/^(script|iframe|object|embed|link)$/i.test(node.localName)) issues.push(node.localName)
      if (node.localName === 'style') checkStyle(node.textContent ?? '')
      for (const { localName, value } of node.attributes) {
        if (/^on/i.test(localName)) issues.push(localName)
        if (/^(href|src)$/i.test(localName)) check(value.trim())
        checkStyle(value)
      }
    }
    return issues
  })
  expect(issues).toEqual([])
}

test('SVG: подписи foreignObject и размеры info в предпросмотре, галерее и файле; PNG отсутствует', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    for (const [id, labels] of [
      ['journey', ['Make tea', 'Go upstairs', 'Sit down']],
      ['swimlane', ['Store', 'Buyer']],
      ['eventmodeling', ['CartUI', 'AddItem', 'ItemAdded', 'InventoryProcessor']],
      ['info', []]
    ] as const) {
      const code = await fs.readFile(`tests/fixtures/diagrams/${id}.mmd`, 'utf8')
      const { trees } = await renderAndExport(run, code, id)
      await page.getByRole('button', { name: 'Примеры', exact: true }).click()
      const dialog = page.getByRole('dialog')
      await dialog.locator(`#example-${id}`).click()
      const gallery = dialog.getByRole('img').locator(`svg[aria-roledescription="${id}"]`)
      await expect(gallery).toBeVisible()
      expect(await gallery.evaluate((root) => root.getRootNode() instanceof ShadowRoot)).toBe(true)
      for (const svg of [...trees, gallery]) {
        await expectLocalSvg(svg)
        if (id === 'info') {
          await expect(svg.locator('text')).toHaveText(`v${dependencies.mermaid}`)
          const box = await svg.boundingBox()
          expect(box?.width).toBeGreaterThan(0)
          expect(box?.height).toBeGreaterThan(0)
        } else {
          const texts = await svg.evaluate((root) =>
            [...root.querySelectorAll('foreignObject')].map((node) => node.textContent?.trim())
          )
          for (const label of labels) expect(texts, id).toContain(label)
          if (id === 'swimlane') await expect(svg).toContainText('Invoice ready')
        }
      }
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    }
    expect(await run.page.evaluate(() => Object.keys(window.api.export))).not.toContain('png')
    await expect(run.page.getByRole('button', { name: /PNG/ })).toHaveCount(0)
    await run.page.evaluate(() => window.api.app.updateSettings({ ui: { language: 'en' } }))
    await run.page.reload()
    await expect(run.page.getByRole('button', { name: 'Copy SVG', exact: true })).toBeVisible()
    await expect(run.page.getByRole('button', { name: /PNG/ })).toHaveCount(0)
  } finally {
    await run.close()
  }
})

for (const layout of ['elk', 'grid', 'layered'] as const) {
  test(`SVG: холодный старт с config.layout: ${layout}, локальный модуль и ссылки`, async () => {
    const run = await launchApp({ env: { ELECTRON_RENDERER_URL: '' } })
    try {
      const flow =
        layout === 'grid'
          ? 'A@{ row: 1, column: 1 } --> B@{ row: 1, column: 2 }\nB --> C@{ row: 2, column: 2 }'
          : 'A -->|accepted| B --> C'
      const code = `---\nconfig:\n  layout: ${layout}\n---\nflowchart TB\n${flow}`
      const { trees } = await renderAndExport(run, code, 'flowchart-v2')
      await expectLayoutLoaded(run.app, layout)
      for (const svg of trees) {
        await expectLocalSvg(svg)
        await expect(svg.locator('[marker-end^="url("]')).toHaveCount(2)
        if (layout === 'layered') await expect(svg).not.toHaveAttribute('data-layout-fallback', 'dagre')
        if (layout !== 'grid') await expect(svg).toContainText('accepted')
        const centers = await svg.evaluate((root) => {
          const nodes = [...root.querySelectorAll('.node')]
          return Object.fromEntries(
            nodes.map((node) => {
              const box = node.getBoundingClientRect()
              return [node.textContent?.trim(), { x: box.x + box.width / 2, y: box.y + box.height / 2 }]
            })
          )
        })
        expect(Object.keys(centers).sort()).toEqual(['A', 'B', 'C'])
        if (layout === 'grid') {
          const { A, B, C } = centers
          expect(A!.y).toBeCloseTo(B!.y, 0)
          expect(B!.x).toBeCloseTo(C!.x, 0)
          expect(A!.x).toBeLessThan(B!.x)
          expect(B!.y).toBeLessThan(C!.y)
        }
      }
    } finally {
      await run.close()
    }
  })
}

test('SVG step: анимация, номер шага и reduced motion в предпросмотре, файле и копии', async () => {
  const run = await launchApp()
  const { page, app } = run
  try {
    await page.emulateMedia({ reducedMotion: 'no-preference' })
    const code =
      '---\nconfig:\n  flowchart:\n    stepNumbers: true\n---\nflowchart LR\nA e1@--> B\ne1@{ step: 1 }'
    const { trees, source } = await renderAndExport(run, code, 'flowchart-v2')
    for (const svg of trees) {
      await expectLocalSvg(svg)
      await expect(svg.locator('[marker-end^="url("]')).toHaveCount(1)
      const dot = svg.locator('.edge-step-dot[data-step="1"]')
      const motion = dot.locator('animateMotion')
      await expect(motion).toHaveAttribute('path', /\S/)
      const id = await motion.getAttribute('id')
      expect(id).toBeTruthy()
      await expect(svg.locator(`[id="${id}"]`)).toHaveCount(1)
      const timing = (await motion.getAttribute('begin'))?.split(';')
      expect(timing).toHaveLength(2)
      expect(timing![0]).toMatch(/^\d+(?:\.\d+)?s$/)
      expect(timing![1]?.split('+')[0]).toBe(`${id}.end`)
      for (const effect of [dot, svg.locator('.edge-step-highlight')]) {
        await expect(effect.locator('animateTransform')).toHaveAttribute('begin', `${id}.begin`)
        expect(await effect.evaluate((node) => getComputedStyle(node).display)).not.toBe('none')
      }
    }
    for (const reducedMotion of ['no-preference', 'reduce'] as const) {
      await page.emulateMedia({ reducedMotion })
      for (const svg of trees) {
        const badge = svg.locator('.edge-step-badge[data-step="1"] text')
        await expect(badge).toHaveText('1')
        await expect(badge).toBeVisible()
        await expect(svg.locator('.node')).toHaveText(['A', 'B'])
        for (const label of ['A', 'B']) await expect(svg.getByText(label, { exact: true })).toBeVisible()
        if (reducedMotion === 'reduce') {
          for (const selector of ['.edge-step-dot', '.edge-step-highlight']) {
            expect(await svg.locator(selector).evaluate((node) => getComputedStyle(node).display)).toBe(
              'none'
            )
          }
        }
      }
    }

    // Проверяем payload реального IPC до записи в системный буфер. Native roundtrip покрывает N14.
    await app.evaluate(({ clipboard }) => {
      clipboard.write = async ([item]) => {
        const format = process.platform === 'darwin' ? 'public.svg-image' : 'image/svg+xml'
        const blob = await item!.getType(`electron application/osclipboard;format="${format}"`)
        Object.assign(globalThis, { copiedSvg: await blob.text() })
      }
      clipboard.has = async (type) => type === 'image/svg+xml' && 'copiedSvg' in globalThis
    })
    await page.getByRole('button', { name: 'Копировать SVG', exact: true }).click()
    await expect(page.getByText('Диаграмма скопирована', { exact: true })).toBeVisible()
    expect(await app.evaluate(() => (globalThis as unknown as { copiedSvg: string }).copiedSvg)).toBe(source)
  } finally {
    await run.close()
  }
})

test('экспорт недоступен при ошибке в диаграмме', async () => {
  const run = await launchApp()
  try {
    await setContent(run.page, 'flowchart TD\n A --> ]]]')
    expect(await waitForRender(run.page)).toBe('error')
    await expect(run.page.getByRole('button', { name: 'Экспорт…' })).toBeDisabled()
  } finally {
    await run.close()
  }
})

test('отклонённый clipboard IPC показывает error toast', async () => {
  const run = await launchApp()
  try {
    await setContent(run.page, 'flowchart TD\n A-->B')
    expect(await waitForRender(run.page)).toBe('ok')
    await run.app.evaluate(({ ipcMain }) => {
      ipcMain.removeHandler('export:clipboard')
      ipcMain.handle('export:clipboard', () => {
        throw new Error('test rejected IPC')
      })
    })
    await run.page.getByRole('button', { name: 'Копировать SVG', exact: true }).click()
    await expect(run.page.locator('.toast--error')).toBeVisible()
  } finally {
    await run.close()
  }
})
