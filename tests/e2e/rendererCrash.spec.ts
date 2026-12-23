import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, setContent, state, waitForRender } from './helpers'

test('сбой главного renderer: сессия, recovery, очередь открытия и один watcher', async () => {
  const run = await launchApp()
  const { app, workDir } = run
  try {
    const dirty = 'flowchart TD\n Recovery-->Survives'
    await setContent(run.page, dirty)
    const dirtyId = (await state(run.page)).activeId!
    await expect
      .poll(() => run.page.evaluate((id) => window.api.recovery.read(id), dirtyId))
      .toMatchObject({ content: dirty })

    const file = path.join(workDir, 'session.mmd')
    const queued = path.join(workDir, 'queued.mmd')
    await fs.writeFile(file, 'flowchart TD\n Before-->Crash')
    await fs.writeFile(queued, 'flowchart TD\n After-->Crash')
    await run.page.evaluate(
      (file) =>
        (
          window as unknown as { __MDE_TEST__: { openPath: (file: string) => Promise<unknown> } }
        ).__MDE_TEST__.openPath(file),
      file
    )
    await expect
      .poll(() => run.page.evaluate(() => window.api.app.getSession()))
      .toMatchObject({
        openPaths: [file]
      })
    const oldId = (await state(run.page)).activeId
    await app.evaluate(({ app, BrowserWindow }, queued) => {
      const contents = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/index.html')
      )!.webContents
      // После обработчика Main, но до окончания drain и запуска нового renderer.
      contents.once('render-process-gone', () => app.emit('open-file', { preventDefault() {} }, queued))
      contents.forcefullyCrashRenderer()
    }, queued)
    await expect.poll(() => run.page.isClosed()).toBe(true)
    const windows = () => app.windows().filter((page) => page.url().endsWith('/index.html'))
    await expect.poll(() => windows().length).toBe(1)
    const page = windows()[0]!
    await expect(page.getByRole('dialog')).toContainText('Восстановление')
    expect(await page.evaluate((id) => window.api.recovery.read(id), dirtyId)).toMatchObject({
      content: dirty
    })
    const session = await state(page)
    expect(session.tabs.map((tab) => tab.path)).toEqual([file])
    expect(session.activeId).not.toBe(oldId)
    await page.evaluate(() => {
      const deliveries = { paths: [] as string[][], changes: [] as string[] }
      window.api.app.onOpenPaths((paths) => deliveries.paths.push(paths))
      window.api.doc.onChanged((event) => deliveries.changes.push(event.docId))
      Object.assign(window, { deliveries })
    })
    await page.getByRole('button', { name: 'Восстановить' }).click()
    await expect
      .poll(async () => (await state(page)).tabs.find((tab) => tab.path === queued))
      .toMatchObject({
        content: 'flowchart TD\n After-->Crash'
      })
    expect((await state(page)).tabs.find((tab) => tab.content === dirty)?.saveState).toBe('dirty')
    expect(await waitForRender(page)).toBe('ok')
    await page.evaluate(() => window.api.app.ready())
    await fs.writeFile(file, 'flowchart TD\n Watcher-->Restored')
    await expect
      .poll(async () => (await state(page)).tabs.find((tab) => tab.path === file)?.content)
      .toContain('Watcher-->Restored')
    expect(await page.evaluate(() => (window as unknown as { deliveries: unknown }).deliveries)).toEqual({
      paths: [[queued]],
      changes: [session.activeId]
    })
  } finally {
    await run.close()
  }
})

test('сбой главного renderer при Quit не перезапускает окно и не ждёт ответа', async () => {
  const run = await launchApp()
  const proc = run.app.process()
  try {
    await run.app.evaluate(({ app, BrowserWindow }) => {
      const contents = BrowserWindow.getAllWindows().find((win) =>
        win.webContents.getURL().endsWith('/index.html')
      )!.webContents
      const send = contents.send.bind(contents)
      contents.send = (channel, ...args) => {
        if (channel === 'app:requestClose') contents.forcefullyCrashRenderer()
        else send(channel, ...args)
      }
      setTimeout(() => app.quit(), 20)
    })
    await expect.poll(() => proc.exitCode).toBe(0)
    const log = await fs.readFile(path.join(run.userData, 'logs', 'main.log'), 'utf8')
    expect(log).toContain('"renderer.gone"')
    expect(log.match(/"window\.ready"/g)).toHaveLength(1)
  } finally {
    await run.close()
  }
})

test('при повторном сбое выход из диалога не запускает третье окно', async () => {
  const run = await launchApp()
  const proc = run.app.process()
  try {
    const crash = () =>
      run.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().endsWith('/index.html'))!
          .webContents.forcefullyCrashRenderer()
      })
    await run.app.evaluate(({ dialog }) => {
      dialog.showMessageBox = async (...args: unknown[]) => {
        const options = args.at(-1) as Electron.MessageBoxOptions
        return new Promise((resolve) => {
          Object.assign(globalThis, {
            crashButtons: options.buttons,
            chooseExit: () => resolve({ response: options.buttons!.indexOf('Выход'), checkboxChecked: false })
          })
        })
      }
    })
    await crash()
    await expect.poll(() => run.page.isClosed()).toBe(true)
    const replacement = () => run.app.windows().find((page) => page.url().endsWith('/index.html'))
    await expect.poll(() => Boolean(replacement())).toBe(true)
    await expect(replacement()!.locator('.app')).toBeVisible()
    await crash()
    await expect
      .poll(() => run.app.evaluate(() => (globalThis as unknown as { crashButtons?: string[] }).crashButtons))
      .toEqual(['Перезапустить окно', 'Открыть лог и перезапустить окно', 'Выход'])
    await run.app.evaluate(() => (globalThis as unknown as { chooseExit: () => void }).chooseExit())
    await expect.poll(() => proc.exitCode).toBe(0)
    const log = await fs.readFile(path.join(run.userData, 'logs', 'main.log'), 'utf8')
    expect(log.match(/"renderer\.gone"/g)).toHaveLength(2)
    expect(log.match(/"window\.ready"/g)).toHaveLength(2)
  } finally {
    await run.close()
  }
})
