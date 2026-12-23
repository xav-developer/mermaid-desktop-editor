import { expect, test, type Locator } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { crashApp, launchApp, setContent, state, waitForRender } from './helpers'

async function launchWithRecovery(count: number, theme: 'light' | 'dark' = 'light') {
  const userData = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-recovery-'))
  const dir = path.join(userData, 'recovery')
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(path.join(userData, 'settings.json'), JSON.stringify({ ui: { theme } }))
  const now = Date.now()
  for (let i = 0; i < count; i++) {
    const docId = randomUUID()
    await fs.writeFile(
      path.join(dir, `${docId}.json`),
      JSON.stringify({ docId, content: `flowchart TD\n A-->B${i}`, eol: 'lf', savedAt: now - i })
    )
  }
  return launchApp({ userData })
}

for (const action of ['Удалить', 'Восстановить']) {
  test(`восстановление: Enter на «${action}» сохраняет навигацию и Escape`, async () => {
    const run = await launchWithRecovery(2)
    const { page } = run
    try {
      const dialog = page.getByRole('dialog')
      const rows = dialog.getByRole('listitem')
      const close = dialog.getByRole('button', { name: 'Закрыть' })
      const restore = rows.getByRole('button', { name: 'Восстановить' })
      const discard = rows.getByRole('button', { name: 'Удалить' })
      await expect(rows).toHaveCount(2)
      await rows.first().getByRole('button', { name: action }).press('Enter')
      await expect(rows).toHaveCount(1)
      await expect(restore).toBeFocused()
      expect((await state(page)).tabs.some((tab) => tab.content.includes('A-->B0'))).toBe(
        action === 'Восстановить'
      )
      await page.keyboard.press('Tab')
      await expect(discard).toBeFocused()
      await page.keyboard.press('Tab')
      await expect(close).toBeFocused()
      await page.keyboard.press('Shift+Tab')
      await expect(discard).toBeFocused()
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
    } finally {
      await run.close()
    }
  })
}

function luminance(color: string): number {
  const match = /^rgb\((\d+), (\d+), (\d+)\)$/.exec(color)
  if (!match) throw new Error(`Ожидался непрозрачный цвет RGB: ${color}`)
  const [r, g, b] = match.slice(1).map((channel) => {
    const c = Number(channel) / 255
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

async function expectContrast(button: Locator) {
  await expect(button).toBeEnabled()
  for (const hover of [false, true]) {
    await expect
      .poll(async () => {
        if (hover) await button.hover()
        else await button.page().mouse.move(0, 0)
        const colors = await button.evaluate((el) => {
          const { color, backgroundColor, filter, opacity } = getComputedStyle(el)
          return { color, backgroundColor, filter, opacity, hover: el.matches(':hover') }
        })
        const a = luminance(colors.color)
        const b = luminance(colors.backgroundColor)
        const contrast = (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05)
        return { ...colors, contrast, sufficient: contrast >= 4.5 }
      })
      .toMatchObject({ hover, filter: 'none', opacity: '1', sufficient: true })
  }
}

for (const theme of ['light', 'dark'] as const) {
  test(`контраст активных кнопок восстановления и экспорта без наведения и с ним: ${theme}`, async () => {
    const run = await launchWithRecovery(1, theme)
    const { page } = run
    try {
      const dialog = page.getByRole('dialog')
      await expect(page.locator('html')).toHaveClass(`theme-${theme}`)
      await expectContrast(dialog.getByRole('button', { name: 'Восстановить' }))
      await dialog.getByRole('button', { name: 'Удалить' }).press('Enter')
      await expect(dialog).toHaveCount(0)
      await setContent(page, 'flowchart TD\n A-->B')
      expect(await waitForRender(page)).toBe('ok')
      await page.getByRole('button', { name: 'Экспорт…' }).click()
      await expectContrast(dialog.getByRole('button', { name: 'Экспортировать' }))
    } finally {
      await run.close()
    }
  })
}

test('восстанавливает несохранённый буфер после аварийного завершения', async () => {
  const first = await launchApp()
  const { page, userData } = first
  try {
    await setContent(page, 'flowchart TD\n  Восстановление-->Работает')
    await page.waitForTimeout(2600)

    const recoveryDir = path.join(userData, 'recovery')
    const entries = await fs.readdir(recoveryDir)
    expect(entries.length).toBe(1)
    const recoveryFile = path.join(recoveryDir, entries[0] as string)
    expect(await fs.readFile(recoveryFile, 'utf8')).toContain('Восстановление-->Работает')

    await crashApp(first)
    // Файл recovery должен пережить аварийное завершение.
    expect(await fs.readFile(recoveryFile, 'utf8')).toContain('Восстановление-->Работает')
    await fs.rm(first.workDir, { recursive: true, force: true }).catch(() => undefined)

    const second = await launchApp({ userData })
    try {
      await expect(second.page.locator('.dialog')).toContainText('Восстановление', { timeout: 20_000 })
      await second.page.getByRole('button', { name: 'Восстановить' }).press('Enter')
      await second.page.waitForFunction(
        () =>
          (
            window as unknown as { __MDE_TEST__: { getState: () => { tabs: { content: string }[] } } }
          ).__MDE_TEST__
            .getState()
            .tabs.some((tab) => tab.content.includes('Восстановление-->Работает')) === true,
        undefined,
        { timeout: 20_000 }
      )
      const restored = await state(second.page)
      const tab = restored.tabs.find((item) => item.content.includes('Восстановление-->Работает'))
      expect(tab?.saveState).toBe('dirty')
      await expect(second.page.locator('.dialog')).toHaveCount(0)
      await crashApp(second)
      const third = await launchApp({ userData })
      try {
        await expect(third.page.locator('.dialog')).toContainText('Восстановление')
        await third.page.getByRole('button', { name: 'Восстановить' }).click()
        await expect
          .poll(async () =>
            (await state(third.page)).tabs.some((item) => item.content.includes('Восстановление-->Работает'))
          )
          .toBe(true)
      } finally {
        await third.close()
      }
    } finally {
      await second.close()
    }
  } finally {
    await fs.rm(userData, { recursive: true, force: true }).catch(() => undefined)
  }
})
