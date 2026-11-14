import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import { launchApp, activeTab, state, waitForRender } from './helpers'
import { defaultBlockView } from '../../src/shared/documentView'
import { preserveClipboard, restoreClipboard, readNativeSvg } from './nativeClipboard'

type Run = Awaited<ReturnType<typeof launchApp>>
const raw = 'flowchart TD\n A-->B\n'
const exec = promisify(execFile)
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
async function open(run: Run, file: string) {
  await run.page.evaluate(
    (file) =>
      (
        window as unknown as { __MDE_TEST__: { openPath: (path: string) => Promise<unknown> } }
      ).__MDE_TEST__.openPath(file),
    file
  )
}

for (const event of ['changed', 'missing', 'rebound', 'appeared'] as const) {
  test(`Mermaid: реальный watcher ${event} после session restore не теряется`, async () => {
    const run = await launchApp()
    try {
      const file = path.join(run.workDir, 'watch.mmd'),
        moved = path.join(run.workDir, 'moved.mmd')
      await fs.writeFile(file, raw)
      const view = defaultBlockView()
      await run.page.evaluate(
        ({ file, view }) =>
          window.api.app.setSession({ openPaths: [file], activePath: file, views: [{ path: file, view }] }),
        { file, view }
      )
      await run.page.reload()
      await run.page.waitForFunction(() =>
        Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__)
      )
      await expect.poll(async () => (await activeTab(run.page)).path).toBe(file)
      await run.page.evaluate(() => {
        const events: string[] = []
        window.api.doc.onChanged(() => events.push('changed'))
        window.api.doc.onMissing(() => events.push('missing'))
        window.api.doc.onRebound(() => events.push('rebound'))
        window.api.doc.onAppeared(() => events.push('appeared'))
        Object.assign(window, { __watchEvents: events })
      })
      const received = (type: string) =>
        expect
          .poll(() =>
            run.page.evaluate(
              (type) => (window as unknown as { __watchEvents: string[] }).__watchEvents.includes(type),
              type
            )
          )
          .toBe(true)
      const changed = raw.replace('A-->B', 'A-->NEW')
      if (event === 'changed') await fs.writeFile(file, changed)
      else if (event === 'rebound') {
        await fs.rename(file, moved)
        await received('rebound')
        await fs.writeFile(moved, changed)
        await received('changed')
      } else {
        await fs.unlink(file)
        await received('missing')
        if (event === 'appeared') await fs.writeFile(file, changed)
      }
      await received(event)
      const target = event === 'rebound' ? moved : file
      if (event !== 'missing')
        await run.app.evaluate(({ BrowserWindow }, target) => {
          BrowserWindow.getAllWindows()
            .find((win) => win.webContents.getURL().endsWith('/index.html'))!
            .webContents.send('app:openPaths', [target])
        }, target)
      await run.page.waitForFunction(() =>
        Boolean((window as unknown as { __MDE_TEST__?: unknown }).__MDE_TEST__)
      )
      await expect
        .poll(async () => (await state(run.page)).tabs.filter((tab) => tab.path === target).length)
        .toBe(1)
      const tab = await activeTab(run.page)
      expect(tab.content).toBe(event === 'missing' ? raw : changed)
      expect(tab.diskState).toBe(event === 'missing' ? 'deleted' : 'ok')
      expect(tab.saveState).toBe('clean')
      if (event !== 'missing') {
        const mode = await run.page.evaluate(
          () =>
            (
              window as unknown as {
                __MDE_TEST__: {
                  getState: () => { tabs: Array<{ path: string; view: { preview: { mode: string } } }> }
                }
              }
            ).__MDE_TEST__
              .getState()
              .tabs.find((tab) => tab.path)?.view.preview.mode
        )
        expect(mode).toBe('fit')
        expect(await run.page.evaluate((id) => window.api.doc.readDisk(id), tab.docId)).toMatchObject({
          content: changed,
          path: await fs.realpath(target)
        })
        await run.page.locator('.cm-content').fill('flowchart TD\n A-->DIRTY')
        await open(run, target)
        expect((await activeTab(run.page)).docId).toBe(tab.docId)
        await run.page.evaluate(() => {
          ;(window as unknown as { __watchEvents: string[] }).__watchEvents.length = 0
        })
        await fs.writeFile(target, raw.replace('A-->B', 'A-->LATER'))
        await received('changed')
        expect((await activeTab(run.page)).content).toContain('DIRTY')
        expect((await activeTab(run.page)).diskState).toBe('external-change')
      }
    } finally {
      await run.close()
    }
  })
}

test('Mermaid: native Redo принадлежит своему документу', async () => {
  const run = await launchApp()
  try {
    const file = path.join(run.workDir, 'independent.mmd')
    const other = path.join(run.workDir, 'other.mmd')
    await fs.writeFile(file, raw)
    await fs.writeFile(other, raw)
    await open(run, file)
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->X')
    await run.page.keyboard.press(`${mod}+z`)
    await expect.poll(async () => (await activeTab(run.page)).content).toBe(raw)
    await open(run, other)
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->Y')
    await open(run, file)
    await run.page.locator('.cm-content').focus()
    await run.page.keyboard.press(`${mod}+Shift+z`)
    await expect.poll(async () => (await activeTab(run.page)).content).toBe('flowchart TD\n A-->X')
    await open(run, other)
    expect((await activeTab(run.page)).content).toBe('flowchart TD\n A-->Y')
  } finally {
    await run.close()
  }
})

test('repair3: native CtrlY не выполняет macOS yank и потребляется даже без допустимого Redo', async () => {
  const run = await launchApp()
  try {
    if (process.platform === 'darwin') {
      await run.page.locator('.cm-content').focus()
      await run.page.keyboard.press('Meta+f')
      const search = run.page.locator('.cm-search input[name="search"]')
      await search.fill('NATIVE_YANK_SENTINEL')
      await search.evaluate((input: HTMLInputElement) => input.setSelectionRange(0, 0))
      await search.press('Control+k')
      await expect(search).toHaveValue('')
      await search.press('Control+y')
      await expect(search).toHaveValue('NATIVE_YANK_SENTINEL')
      await search.press('Escape')
    }
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->B')
    await run.page.evaluate(() => {
      const events: boolean[] = [],
        inputs: string[] = []
      document.addEventListener('keydown', (event) => {
        if (event.ctrlKey && event.key.toLowerCase() === 'y') events.push(event.defaultPrevented)
      })
      document.addEventListener('beforeinput', (event) => inputs.push((event as InputEvent).inputType))
      Object.assign(window, { __ctrlY: events, __inputs: inputs })
    })
    const nativeRedo = async () => {
      await run.page.locator('.cm-content').focus()
      const count = await run.page.evaluate(
        () => (window as unknown as { __ctrlY: boolean[] }).__ctrlY.length
      )
      await run.app.evaluate(({ BrowserWindow }) => {
        const contents = BrowserWindow.getAllWindows().find((win) =>
          win.webContents.getURL().endsWith('/index.html')
        )!.webContents
        contents.sendInputEvent({ type: 'keyDown', keyCode: 'Y', modifiers: ['control'] })
        contents.sendInputEvent({ type: 'keyUp', keyCode: 'Y', modifiers: ['control'] })
      })
      await expect
        .poll(() => run.page.evaluate(() => (window as unknown as { __ctrlY: boolean[] }).__ctrlY.length))
        .toBe(count + 1)
      expect(
        await run.page.evaluate(() => (window as unknown as { __ctrlY: boolean[] }).__ctrlY.at(-1))
      ).toBe(true)
    }
    await nativeRedo()
    expect((await activeTab(run.page)).content).toBe('flowchart TD\n A-->B')
    await run.page.keyboard.press(`${mod}+z`)
    await expect.poll(async () => (await activeTab(run.page)).content).toBe('')
    await nativeRedo()
    expect((await activeTab(run.page)).content).toBe('flowchart TD\n A-->B')
    await nativeRedo()
    expect((await activeTab(run.page)).content).toBe('flowchart TD\n A-->B')
    expect(
      await run.page.evaluate(() => (window as unknown as { __inputs: string[] }).__inputs)
    ).not.toContain('insertFromYank')
  } finally {
    await run.close()
  }
})

test('repair3: native clipboard empty → SVG → restore → empty, nonempty snapshot сохраняется', async () => {
  const run = await launchApp()
  await preserveClipboard(run.app)
  await run.app.evaluate(() => {
    const state = globalThis as unknown as {
      __savedClipboard: Electron.ClipboardItem[]
      __originalClipboard: Electron.ClipboardItem[]
    }
    state.__originalClipboard = state.__savedClipboard
    delete (state as Partial<typeof state>).__savedClipboard
  })
  try {
    await run.page.locator('.cm-content').fill('flowchart TD\n A-->B')
    expect(await waitForRender(run.page)).toBe('ok')
    {
      if (process.platform === 'darwin')
        await run.app.evaluate(async ({ clipboard, ClipboardItem }) => {
          // Find pasteboard независим от system clipboard; исходный snapshot хранится в Main.
          await clipboard.write([new ClipboardItem({ 'electron application/findtext': '' })])
        })
      await run.app.evaluate(({ clipboard }) => clipboard.clear())
      expect(
        await run.app.evaluate(async ({ clipboard }) =>
          (await clipboard.read()).flatMap((item) => item.types)
        )
      ).toEqual([])
      await preserveClipboard(run.app)
      await run.page.getByRole('button', { name: 'Копировать SVG', exact: true }).click()
      await expect.poll(() => readNativeSvg(run.app)).toContain('<svg')
      await restoreClipboard(run.app)
      await expect
        .poll(() =>
          run.app.evaluate(async ({ clipboard }) => (await clipboard.read()).flatMap((item) => item.types))
        )
        .toEqual([])
      if (process.platform === 'linux') {
        const targets = await exec('xclip', ['-selection', 'clipboard', '-out', '-target', 'TARGETS'], {
          timeout: 10000
        }).then(
          (result) => result.stdout,
          (error) => {
            if (error.code === 1 && /target TARGETS not available/.test(error.stderr)) return ''
            throw error
          }
        )
        expect(targets).not.toMatch(/image\/|text\/plain/)
      }
    }
    await run.app.evaluate(({ clipboard }) => clipboard.writeText('repair3-owned-snapshot'))
    await preserveClipboard(run.app)
    await run.app.evaluate(({ clipboard }) => clipboard.clear())
    await restoreClipboard(run.app)
    expect(await run.app.evaluate(({ clipboard }) => clipboard.readText())).toBe('repair3-owned-snapshot')
  } finally {
    await run.app.evaluate(() => {
      const state = globalThis as unknown as {
        __savedClipboard: Electron.ClipboardItem[]
        __originalClipboard: Electron.ClipboardItem[]
      }
      state.__savedClipboard = state.__originalClipboard
      delete (state as Partial<typeof state>).__originalClipboard
    })
    await restoreClipboard(run.app)
    await run.close()
  }
})
