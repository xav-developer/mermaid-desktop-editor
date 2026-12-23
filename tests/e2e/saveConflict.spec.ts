import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { activeTab, launchApp, type LaunchedApp } from './helpers'

type RendererProbe = {
  __MDE_TEST__: { openPath: (path: string) => Promise<unknown>; save: () => Promise<boolean> }
  pendingSave?: Promise<boolean>
}
type MainProbe = { saveCheck?: { reached: boolean; release: () => void } }

async function holdSaveCheck({ app }: LaunchedApp, target: string): Promise<void> {
  await app.evaluate((_electron, target) => {
    const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
    const open = fs.promises.open
    let resume!: () => void
    const gate = new Promise<void>((resolve) => {
      resume = resolve
    })
    const check = {
      reached: false,
      release: () => {
        fs.promises.open = open
        resume()
      }
    }
    ;(globalThis as unknown as MainProbe).saveCheck = check
    fs.promises.open = async (...args) => {
      // Тот же путь читает watcher. Останавливаем только проверку hash из Save.
      if (String(args[0]) !== target || !new Error().stack?.includes('hashFileStrict')) return open(...args)
      fs.promises.open = open
      const handle = await open(...args)
      const close = handle.close.bind(handle)
      handle.close = async () => {
        // readStable уже проверил bytes и metadata. Реальный дескриптор не блокирует замену файла.
        await close()
        check.reached = true
        await gate
      }
      return handle
    }
  }, target)
}

async function releaseSaveCheck({ app }: LaunchedApp): Promise<void> {
  await app.evaluate(() => (globalThis as unknown as MainProbe).saveCheck?.release())
}

async function waitForChange(run: LaunchedApp, docId: string, content: string): Promise<void> {
  const log = path.join(run.userData, 'logs', 'main.log')
  // Размер каждой внешней версии уникален: первая запись watch.changed не откроет второй барьер.
  await expect
    .poll(async () => {
      const text = await fs.readFile(log, 'utf8').catch((error: NodeJS.ErrnoException) => {
        if (error.code === 'ENOENT') return ''
        throw error
      })
      // Не разбираем незавершённую строку при одновременной записи лога.
      return text
        .slice(0, text.lastIndexOf('\n') + 1)
        .split('\n')
        .some((line) => {
          if (!line) return false
          const record = JSON.parse(line) as { event: string; data?: { docId: string; size: number } }
          return (
            record.event === 'watch.changed' &&
            record.data?.docId === docId.slice(0, 8) &&
            record.data.size === Buffer.byteLength(content)
          )
        })
    })
    .toBe(true)
}

for (const mode of ['save', 'saveAll'] as const) {
  test(`D2: ${mode} защищает внешнюю версию до записи и повторно после Keep`, async () => {
    const run = await launchApp()
    const { app, page } = run
    const startSave = async () => {
      if (mode === 'saveAll') {
        await app.evaluate(({ BrowserWindow }) =>
          BrowserWindow.getAllWindows()
            .find((win) => win.isVisible())!
            .webContents.send('menu:command', { command: 'file.saveAll' })
        )
      } else {
        await page.evaluate(() => {
          const probe = window as unknown as RendererProbe
          probe.pendingSave = probe.__MDE_TEST__.save()
        })
      }
    }
    const expectSaved = async (saved: boolean) => {
      if (mode === 'saveAll') {
        const status = page.getByRole('dialog', { name: 'Статус', exact: true })
        await expect(status).toContainText(saved ? 'Обработано 1 из 1' : 'Остановлено из-за конфликта')
        await status.getByRole('button', { name: 'Закрыть', exact: true }).click()
      } else {
        expect(await page.evaluate(() => (window as unknown as RendererProbe).pendingSave)).toBe(saved)
      }
    }
    try {
      const file = path.join(await fs.realpath(run.workDir), 'conflict.mmd')
      const local = 'flowchart LR\n A-->LOCAL_BUFFER'
      await fs.writeFile(file, 'flowchart TD\n A-->BASE')
      await page.evaluate((file) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(file), file)
      const { docId } = await activeTab(page)
      await page.locator('.cm-content').fill(local)
      const conflict = page.getByRole('dialog', { name: 'Файл изменён на диске', exact: true })
      const recovery = () => page.evaluate(async (id) => (await window.api.recovery.read(id))?.content, docId)
      for (const version of ['EXTERNAL_D1', 'AFTER_KEEP_D2']) {
        const external = `flowchart TD\n A-->${version}`
        await holdSaveCheck(run, file)
        await startSave()
        await expect
          .poll(() => app.evaluate(() => (globalThis as unknown as MainProbe).saveCheck?.reached))
          .toBe(true)
        await fs.writeFile(file, external)
        await waitForChange(run, docId, external)
        await releaseSaveCheck(run)
        await expectSaved(false)
        await expect(conflict).toContainText(version)
        expect(await fs.readFile(file, 'utf8')).toBe(external)
        expect(await activeTab(page)).toMatchObject({
          docId,
          content: local,
          diskState: 'external-change',
          saveState: 'dirty'
        })
        await expect.poll(recovery).toBe(local)
        await conflict.getByRole('button', { name: /Оставить мою версию/ }).click()
        await expect(conflict).toHaveCount(0)
        expect(await fs.readFile(file, 'utf8')).toBe(external)
        expect(await activeTab(page)).toMatchObject({ docId, content: local, saveState: 'dirty' })
        await expect(page.locator('.cm-content')).toContainText('LOCAL_BUFFER')
        expect(await recovery()).toBe(local)
      }
      await startSave()
      await expectSaved(true)
      expect(await fs.readFile(file, 'utf8')).toBe(local)
      expect(await activeTab(page)).toMatchObject({
        docId,
        content: local,
        diskState: 'ok',
        saveState: 'clean'
      })
      await expect.poll(recovery).toBeUndefined()
    } finally {
      await releaseSaveCheck(run).catch(() => undefined)
      await run.close()
    }
  })
}
