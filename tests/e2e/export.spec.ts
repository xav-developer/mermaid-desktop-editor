import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, setContent, waitForRender } from './helpers'

const SAMPLE = ['flowchart TD', '  A[Start] --> B{OK?}', '  B -->|yes| C[Done]', '  B -->|no| A'].join('\n')

async function waitForFile(dir: string, extension: string, timeoutMs = 20_000): Promise<string> {
  const started = Date.now()
  while (Date.now() - started < timeoutMs) {
    const files = await fs.readdir(dir)
    const found = files.find((name) => name.endsWith(extension))
    if (found) return path.join(dir, found)
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`No ${extension} file appeared`)
}

test('экспорт SVG и PNG: полная диаграмма и корректные файлы', async () => {
  const launched = await launchApp()
  const { page, workDir } = launched
  try {
    await setContent(page, SAMPLE)
    await waitForRender(page)
    const expected = await page.evaluate(() => {
      const test = (
        window as unknown as {
          __MDE_TEST__: { getState: () => { tabs: { render: { width: number; height: number } }[] } }
        }
      ).__MDE_TEST__
      return test.getState().tabs[0]?.render
    })
    expect(expected?.width).toBeGreaterThan(0)

    await page.getByRole('button', { name: 'Экспорт…' }).click()
    await expect(page.locator('.dialog')).toContainText('Экспорт диаграммы')
    await page.getByRole('button', { name: 'Экспортировать' }).click()

    const svgPath = await waitForFile(workDir, '.svg')
    const svg = await fs.readFile(svgPath, 'utf8')
    expect(svg).toContain('<svg')
    expect(svg).not.toMatch(/<svg[^>]*style="[^"]*max-width/i)
    expect(svg).not.toMatch(/href="https?:/i)
    expect(svg).toMatch(/viewBox="/)

    await page.getByRole('button', { name: 'Экспорт…' }).click()
    await page.locator('#export-format').selectOption('png')
    await page.locator('#export-scale').selectOption('3')
    await page.locator('#export-bg').selectOption('transparent')
    await page.getByRole('button', { name: 'Экспортировать' }).click()

    const pngPath = await waitForFile(workDir, '.png')
    const png = await fs.readFile(pngPath)
    expect([...png.subarray(0, 8)]).toEqual([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
    const width = png.readUInt32BE(16)
    const height = png.readUInt32BE(20)
    expect(width).toBe(Math.round((expected?.width ?? 0) * 3))
    expect(height).toBe(Math.round((expected?.height ?? 0) * 3))

    const stats = await page.evaluate(async (base64) => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('no 2d context')
      context.drawImage(image, 0, 0)
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data
      let opaque = 0
      for (let i = 3; i < data.length; i += 4) if ((data[i] ?? 0) > 0) opaque += 1
      const cornerAlpha = data[3] ?? 255
      return { opaque, total: canvas.width * canvas.height, cornerAlpha }
    }, png.toString('base64'))
    expect(stats.opaque).toBeGreaterThan(stats.total * 0.01)
    // Фон выбран «прозрачный»: угол PNG должен иметь alpha = 0.
    expect(stats.cornerAlpha).toBe(0)
    await expect
      .poll(async () => {
        const raw = await fs
          .readFile(path.join(launched.userData, 'settings.json'), 'utf8')
          .catch((error: NodeJS.ErrnoException) => {
            if (error.code === 'ENOENT') return null
            throw error
          })
        if (raw === null) return null
        const settings = JSON.parse(raw) as { export: { pngScale: number; pngBackground: string } }
        return settings.export
      })
      .toEqual({ pngScale: 3, pngBackground: 'transparent' })
    await page.getByRole('button', { name: 'Экспорт…' }).click()
    await page.locator('#export-format').selectOption('png')
    await expect(page.locator('#export-scale')).toHaveValue('3')
    await expect(page.locator('#export-bg')).toHaveValue('transparent')
    await page.locator('#export-scale').selectOption('1')
    await page.locator('#export-bg').selectOption('white')
    await page.getByRole('button', { name: 'Отмена', exact: true }).click()
    await page.getByRole('button', { name: 'Экспорт…' }).click()
    await page.locator('#export-format').selectOption('png')
    await expect(page.locator('#export-scale')).toHaveValue('3')
    await expect(page.locator('#export-bg')).toHaveValue('transparent')
  } finally {
    await launched.close()
  }
})

test('PNG для диаграмм с foreignObject (journey) содержит подписи', async () => {
  const launched = await launchApp()
  const { page, workDir } = launched
  try {
    const journey = await fs.readFile(
      path.resolve(process.cwd(), 'tests/fixtures/diagrams/journey.mmd'),
      'utf8'
    )
    await setContent(page, journey)
    expect(await waitForRender(page)).toBe('ok')

    await page.getByRole('button', { name: 'Экспорт…' }).click()
    await page.locator('#export-format').selectOption('png')
    await page.locator('#export-bg').selectOption('white')
    await page.getByRole('button', { name: 'Экспортировать' }).click()

    const pngPath = await waitForFile(workDir, '.png')
    const png = await fs.readFile(pngPath)
    const stats = await page.evaluate(async (base64) => {
      const image = new Image()
      image.src = `data:image/png;base64,${base64}`
      await image.decode()
      const canvas = document.createElement('canvas')
      canvas.width = image.width
      canvas.height = image.height
      const context = canvas.getContext('2d')
      if (!context) throw new Error('no 2d context')
      context.drawImage(image, 0, 0)
      const data = context.getImageData(0, 0, canvas.width, canvas.height).data
      let dark = 0
      for (let i = 0; i < data.length; i += 4) {
        if ((data[i] ?? 255) < 120) dark += 1
      }
      return { dark, total: canvas.width * canvas.height }
    }, png.toString('base64'))
    // Подписи и линии тёмные на белом фоне — значит foreignObject отрисован.
    expect(stats.dark).toBeGreaterThan(stats.total * 0.005)
  } finally {
    await launched.close()
  }
})

test('экспорт недоступен при ошибке в диаграмме', async () => {
  const launched = await launchApp()
  const { page } = launched
  try {
    await setContent(page, 'flowchart TD\n  A --> ]]]')
    expect(await waitForRender(page)).toBe('error')
    await expect(page.getByRole('button', { name: 'Экспорт…' })).toBeDisabled()
  } finally {
    await launched.close()
  }
})
