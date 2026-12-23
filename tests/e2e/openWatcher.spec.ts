import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { activeTab, launchApp, quitApp, state } from './helpers'

type OpenBarrier = { reached: boolean; release: () => void }
type MainProbe = { openBarrier?: OpenBarrier }
type RendererProbe = {
  earlyDocId?: string
  __MDE_TEST__: { save: () => Promise<boolean> }
}

for (const event of ['changed', 'missing', 'rebound'] as const) {
  test(`OpenDialog: watcher A ${event} до ответа IPC при чтении B`, async () => {
    const run = await launchApp()
    const { page, app } = run
    const release = () => app.evaluate(() => (globalThis as unknown as MainProbe).openBarrier?.release())
    try {
      const root = await fs.realpath(run.workDir)
      const a = path.join(root, 'a.mmd')
      const b = path.join(root, 'b.mmd')
      const target = event === 'rebound' ? path.join(root, 'moved.mmd') : a
      const original = 'flowchart LR\n A-->OLD'
      const current = event === 'changed' ? 'flowchart LR\n A-->NEW' : original
      await fs.writeFile(a, original)
      await fs.writeFile(b, 'flowchart LR\n B-->SECOND')
      await page.evaluate(
        ({ event, a, target, current }) => {
          const probe = window as unknown as RendererProbe
          window.api.doc.onChanged((e) => {
            if (event === 'changed' && e.path === a && e.content === current) probe.earlyDocId = e.docId
          })
          window.api.doc.onMissing((e) => {
            if (event === 'missing' && e.path === a) probe.earlyDocId = e.docId
          })
          window.api.doc.onRebound((e) => {
            if (event === 'rebound' && e.oldPath === a && e.disk.path === target) probe.earlyDocId = e.docId
          })
        },
        { event, a, target, current }
      )
      await app.evaluate(
        ({ BrowserWindow }, { a, b }) => {
          const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
          const original = fs.promises.open
          let resume!: () => void
          const gate = new Promise<void>((resolve) => {
            resume = resolve
          })
          const barrier = {
            reached: false,
            release: () => {
              fs.promises.open = original
              resume()
            }
          }
          ;(globalThis as unknown as MainProbe).openBarrier = barrier
          fs.promises.open = async (...args) => {
            if (String(args[0]) === b) {
              barrier.reached = true
              await gate
            }
            return original(...args)
          }
          process.env['MDE_E2E_OPEN_PATHS'] = JSON.stringify([a, b, b])
          BrowserWindow.getAllWindows()
            .find((win) => win.isVisible())!
            .webContents.send('menu:command', { command: 'file.open' })
        },
        { a, b }
      )
      await expect
        .poll(() => app.evaluate(() => (globalThis as unknown as MainProbe).openBarrier?.reached))
        .toBe(true)
      if (event === 'changed') await fs.writeFile(a, current)
      else if (event === 'missing') await fs.unlink(a)
      else await fs.rename(a, target)
      const received = () => page.evaluate(() => (window as unknown as RendererProbe).earlyDocId)
      await expect.poll(received).toBeTruthy()
      const docId = await received()
      expect((await state(page)).tabs.some((tab) => tab.docId === docId)).toBe(false)
      await release()
      await expect.poll(async () => (await activeTab(page)).path).toBe(b)
      const files = (await state(page)).tabs.filter((tab) => tab.path)
      expect(files.map((tab) => tab.path)).toEqual([target, b])
      expect(files[0]).toMatchObject({
        docId,
        content: current,
        saveState: 'clean',
        diskState: event === 'missing' ? 'deleted' : 'ok'
      })
      await expect
        .poll(() => page.evaluate(() => window.api.app.getSession()))
        .toMatchObject({ openPaths: [target, b], activePath: b })
      await page
        .getByRole('tab')
        .filter({ hasText: path.basename(target) })
        .click()
      const saved = 'flowchart LR\n A-->SAVED'
      await page.locator('.cm-content').fill(saved)
      expect(await page.evaluate(() => (window as unknown as RendererProbe).__MDE_TEST__.save())).toBe(true)
      expect(await fs.readFile(target, 'utf8')).toBe(saved)
      if (event === 'rebound') await expect(fs.stat(a)).rejects.toMatchObject({ code: 'ENOENT' })
      await quitApp(run)
      const restarted = await launchApp({ userData: run.userData })
      try {
        expect((await state(restarted.page)).tabs.map((tab) => tab.path)).toEqual([target, b])
        expect(await activeTab(restarted.page)).toMatchObject({
          path: target,
          content: saved,
          diskState: 'ok'
        })
      } finally {
        await restarted.close()
      }
    } finally {
      if (!page.isClosed()) await release().catch(() => undefined)
      await run.close()
    }
  })
}
