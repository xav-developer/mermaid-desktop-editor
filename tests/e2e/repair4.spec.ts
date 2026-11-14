import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { launchApp, activeTab, state } from './helpers'

type Run = Awaited<ReturnType<typeof launchApp>>
const raw = 'flowchart TD\n A-->B\n'
async function open(run: Run, file: string) {
  await run.page.evaluate(
    (file) =>
      (
        window as unknown as { __MDE_TEST__: { openPath: (file: string) => Promise<unknown> } }
      ).__MDE_TEST__.openPath(file),
    file
  )
}
async function menu(run: Run, accelerator: string) {
  await run.app.evaluate(({ Menu, BrowserWindow }, accelerator) => {
    const item = Menu.getApplicationMenu()!
      .items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.accelerator === accelerator)!
    item.click(
      item,
      BrowserWindow.getAllWindows().find((win) => win.webContents.getURL().endsWith('/index.html'))!,
      { triggeredByAccelerator: true }
    )
  }, accelerator)
}

for (const event of ['changed', 'missing', 'rebound'] as const) {
  test(`Mermaid: OpenDialog [A,B,B], session dedup и watcher B ${event}`, async () => {
    const run = await launchApp()
    try {
      const a = path.join(run.workDir, 'a.mmd'),
        b = path.join(run.workDir, 'b.mmd'),
        moved = path.join(run.workDir, 'moved.mmd')
      await fs.writeFile(a, raw)
      await fs.writeFile(b, raw)
      await open(run, a)
      await expect
        .poll(() => run.page.evaluate(() => window.api.app.getSession()))
        .toMatchObject({
          openPaths: [a],
          activePath: a,
          views: [{ path: a, view: { cursor: { line: 1, column: 1 } } }]
        })
      await run.page.reload()
      await run.page.waitForFunction(() =>
        Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__)
      )
      await run.page.evaluate(() => {
        const events: string[] = []
        window.api.doc.onChanged(() => events.push('changed'))
        window.api.doc.onMissing(() => events.push('missing'))
        window.api.doc.onRebound(() => events.push('rebound'))
        window.api.doc.onAppeared(() => events.push('appeared'))
        Object.assign(window, { __watchEvents: events })
      })
      await run.app.evaluate(
        (_, paths) => {
          process.env['MDE_E2E_OPEN_PATHS'] = JSON.stringify(paths)
        },
        [a, b, b]
      )
      await menu(run, 'CmdOrCtrl+O')
      await expect
        .poll(() =>
          run.page.evaluate(async (b) => (await window.api.app.getSettings()).recentFiles.includes(b), b)
        )
        .toBe(true)
      // Реальный Main record уже существует. Дополнительный IPC read не публикует tab.
      const mainB = await run.page.evaluate((b) => window.api.doc.openPath({ path: b }), b)
      expect(mainB).not.toBeNull()
      const received = (type: string, count = 1) =>
        expect
          .poll(() =>
            run.page.evaluate(
              ({ type }) =>
                (window as unknown as { __watchEvents: string[] }).__watchEvents.filter(
                  (event) => event === type
                ).length,
              { type }
            )
          )
          .toBe(count)
      const latest = raw.replace('A-->B', 'A-->LATEST')
      if (event === 'changed') {
        await fs.writeFile(b, raw.replace('A-->B', 'A-->NEW'))
        await received('changed')
        await fs.writeFile(b, latest)
        await received('changed', 2)
      } else if (event === 'missing') {
        await fs.unlink(b)
        await received('missing')
      } else {
        await fs.rename(b, moved)
        await received('rebound')
        await fs.writeFile(moved, latest)
        await received('changed')
      }
      await run.page.waitForFunction(() =>
        Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__)
      )
      const target = event === 'rebound' ? moved : b
      await expect.poll(async () => (await state(run.page)).tabs.map((tab) => tab.path)).toEqual([a, target])
      const tab = await activeTab(run.page)
      expect(tab).toMatchObject({
        docId: mainB!.docId,
        path: target,
        content: event === 'missing' ? raw : latest,
        saveState: 'clean',
        diskState: event === 'missing' ? 'deleted' : 'ok'
      })
      if (event === 'missing') {
        await fs.writeFile(b, latest)
        await received('appeared')
      }
      await expect.poll(async () => (await activeTab(run.page)).content).toBe(latest)
      await run.page.locator('.cm-content').fill('flowchart TD\n A-->SAVED')
      await open(run, target)
      expect((await activeTab(run.page)).docId).toBe(mainB!.docId)
      expect((await activeTab(run.page)).content).toContain('SAVED')
      expect(
        await run.page.evaluate(() =>
          (window as unknown as { __MDE_TEST__: { save: () => Promise<boolean> } }).__MDE_TEST__.save()
        )
      ).toBe(true)
      expect(await fs.readFile(target, 'utf8')).toBe('flowchart TD\n A-->SAVED')
      await menu(run, 'CmdOrCtrl+W')
      await expect.poll(async () => (await state(run.page)).tabs.map((tab) => tab.path)).toEqual([a])
      await open(run, target)
      expect((await activeTab(run.page)).content).toBe('flowchart TD\n A-->SAVED')
      expect((await state(run.page)).tabs.map((tab) => tab.path)).toEqual([a, target])
    } finally {
      await run.close()
    }
  })
}

for (const source of [
  "flowchart TD\n A[User's input] --> B",
  "flowchart TD\n A[Users' input\n X --> Ghost --> Y\n end] --> B",
  "flowchart TD\n A -->|User's input| B",
  "sequenceDiagram\n participant A as User's client\n participant B as Users' server"
]) {
  test(`repair4: apostrophe не блокирует identifiers/keywords/snippets: ${source}`, async () => {
    const run = await launchApp()
    try {
      const sequence = source.startsWith('sequence')
      const editor = run.page.locator('.cm-content')
      await editor.fill(source + '\n')
      await editor.press('Control+Space')
      const popup = run.page.locator('.cm-tooltip-autocomplete')
      await expect(popup.getByText('A', { exact: true })).toBeVisible()
      await expect(popup.getByText('B', { exact: true })).toBeVisible()
      await expect(popup.getByText('Ghost', { exact: true })).toHaveCount(0)
      await expect(popup.getByText(sequence ? 'participant' : 'subgraph', { exact: true })).toBeVisible()
      await popup.getByText(sequence ? 'participant-message' : 'node-link', { exact: true }).click()
      await run.page.keyboard.type('Source')
      await run.page.keyboard.press('Tab')
      await run.page.keyboard.type('Middle')
      await run.page.keyboard.press('Tab')
      await run.page.keyboard.type('Target')
      await expect
        .poll(async () => (await activeTab(run.page)).content)
        .toContain(sequence ? 'Source->>Middle: Target' : 'Source[Middle] --> Target')
      await run.page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
      await expect.poll(async () => (await activeTab(run.page)).content).not.toContain('Target')
      if (!sequence) {
        await editor.fill(source.slice(0, source.indexOf('input') + 3))
        await editor.press('Control+Space')
        await expect(popup).toHaveCount(0)
      }
    } finally {
      await run.close()
    }
  })
}
