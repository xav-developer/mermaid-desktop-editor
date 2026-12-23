import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, quitApp, state, type LaunchedApp } from './helpers'

type TestWindow = {
  __MDE_TEST__: {
    openPath: (file: string) => Promise<unknown>
    closeAll: () => Promise<boolean>
  }
}

async function recentMenu(run: LaunchedApp, clear = false) {
  return run.app.evaluate(({ Menu, BrowserWindow }, clear) => {
    const items = Menu.getApplicationMenu()!
      .items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.label === 'Открыть недавние')!
      .submenu!.items.filter((item) => item.type !== 'separator')
    if (clear) {
      const action = items.find((item) => item.label === 'Очистить список')!
      const win = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/index.html')
      )!
      action.click(action, win, { triggeredByAccelerator: false })
    }
    return items.map(({ label, enabled }) => ({ label, enabled }))
  }, clear)
}

async function savedRecent(run: LaunchedApp) {
  const raw = await fs.readFile(path.join(run.userData, 'settings.json'), 'utf8')
  return (JSON.parse(raw) as { recentFiles: string[] }).recentFiles
}

async function openFiles(run: LaunchedApp) {
  const files = ['a.mmd', 'b.mmd'].map((name) => path.join(run.workDir, name))
  for (const file of files) {
    await fs.writeFile(file, 'flowchart TD\n A-->B\n')
    await run.page.evaluate((file) => (window as unknown as TestWindow).__MDE_TEST__.openPath(file), file)
  }
  const settings = await run.page.evaluate(() => window.api.app.getSettings())
  expect(settings.recentFiles).toEqual([...files].reverse())
  await expect.poll(() => savedRecent(run).catch(() => null)).toEqual(settings.recentFiles)
  return settings
}

const emptyMenu = [{ label: 'Нет недавних файлов', enabled: false }]
const cleared = 'Список недавних файлов очищен'

test('Очистить список: меню, Main и settings.json пусты при уведомлении и после перезапуска', async () => {
  const run = await launchApp()
  let restarted: LaunchedApp | undefined
  try {
    const stale = await openFiles(run)
    expect(await recentMenu(run, true)).toEqual([
      { label: 'b.mmd', enabled: true },
      { label: 'a.mmd', enabled: true },
      { label: 'Очистить список', enabled: true }
    ])
    await expect(run.page.getByText(cleared, { exact: true })).toBeVisible()
    expect(await savedRecent(run)).toEqual([])
    expect(await recentMenu(run)).toEqual(emptyMenu)
    expect((await run.page.evaluate(() => window.api.app.getSettings())).recentFiles).toEqual([])
    const updated = await run.page.evaluate((snapshot) => window.api.app.updateSettings(snapshot), stale)
    expect(updated.recentFiles).toEqual([])

    // Восстановление открытых документов само добавляет их в недавние.
    expect(await run.page.evaluate(() => (window as unknown as TestWindow).__MDE_TEST__.closeAll())).toBe(
      true
    )
    await quitApp(run)
    restarted = await launchApp({ userData: run.userData })
    expect((await state(restarted.page)).tabs.filter((tab) => tab.path)).toEqual([])
    expect((await restarted.page.evaluate(() => window.api.app.getSettings())).recentFiles).toEqual([])
    expect(await savedRecent(restarted)).toEqual([])
    expect(await recentMenu(restarted)).toEqual(emptyMenu)
  } finally {
    await restarted?.close()
    await run.close()
  }
})

test('Ошибка записи при очистке: нет сообщения об успехе, список сохранён и доступен в меню', async () => {
  const run = await launchApp()
  try {
    const { recentFiles } = await openFiles(run)
    await run.app.evaluate(() => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const rename = fs.promises.rename
      fs.promises.rename = async (from, to) => {
        if (String(to).endsWith('settings.json')) {
          const settings = JSON.parse(await fs.promises.readFile(from, 'utf8'))
          if (settings.recentFiles.length === 0) {
            fs.promises.rename = rename
            throw new Error('EIO')
          }
        }
        return rename(from, to)
      }
    })
    const before = await recentMenu(run, true)
    await expect(run.page.locator('.toast--error')).toContainText(
      'Не удалось очистить список недавних файлов'
    )
    await expect(run.page.getByText(cleared, { exact: true })).toHaveCount(0)
    expect(await recentMenu(run)).toEqual(before)
    expect((await run.page.evaluate(() => window.api.app.getSettings())).recentFiles).toEqual(recentFiles)
    expect(await savedRecent(run)).toEqual(recentFiles)
  } finally {
    await run.close()
  }
})
