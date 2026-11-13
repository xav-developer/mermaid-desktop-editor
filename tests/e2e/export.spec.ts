import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, setContent, waitForRender } from './helpers'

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

test('SVG foreignObject сохраняет подписи; PNG отсутствует в ru/en UI и preload', async () => {
  const run = await launchApp()
  try {
    await setContent(run.page, await fs.readFile('tests/fixtures/diagrams/journey.mmd', 'utf8'))
    expect(await waitForRender(run.page)).toBe('ok')
    await run.page.getByRole('button', { name: 'Экспорт…' }).click()
    await run.page.getByRole('button', { name: 'Экспортировать' }).click()
    await expect
      .poll(async () => (await fs.readdir(run.workDir)).find((name) => name.endsWith('.svg')))
      .toBeTruthy()
    const file = (await fs.readdir(run.workDir)).find((name) => name.endsWith('.svg'))!
    const svg = await fs.readFile(path.join(run.workDir, file), 'utf8')
    expect(svg).toContain('<foreignObject')
    expect(svg).toContain('Make tea')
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
