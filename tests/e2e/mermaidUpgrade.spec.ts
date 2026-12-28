import { expect, test, type Page } from '@playwright/test'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import manifest from '../../package.json'
import { activeTab, launchApp, setContent, state, waitForRender, type LaunchedApp } from './helpers'

async function expectDiagram(page: Page, content: string, diagramType: string, label: string) {
  await expect.poll(async () => (await activeTab(page)).content).toBe(content)
  expect(await waitForRender(page)).toBe('ok')
  const svg = page.locator('.preview__canvas svg')
  await expect(svg.getByText(label, { exact: true }).first()).toBeVisible()
  const tab = await activeTab(page)
  expect(tab).toMatchObject({ content, render: { kind: 'ok', diagramType } })
  expect(tab.render.width).toBeGreaterThan(0)
  expect(tab.render.height).toBeGreaterThan(0)
  return tab
}

async function renderHost(run: LaunchedApp) {
  const { hosts, uiPid } = await run.app.evaluate(({ BrowserWindow }) => {
    const windows = BrowserWindow.getAllWindows().map((win) => win.webContents)
    return {
      hosts: windows
        .filter((wc) => wc.getURL().endsWith('/render.html'))
        .map((wc) => ({ id: wc.id, pid: wc.getOSProcessId() })),
      uiPid: windows.find((wc) => wc.getURL().endsWith('/index.html'))!.getOSProcessId()
    }
  })
  expect(hosts).toHaveLength(1)
  expect(uiPid).toBeGreaterThan(0)
  expect(hosts[0]!.id).toBeGreaterThan(0)
  expect(hosts[0]!.pid).toBeGreaterThan(0)
  expect(hosts[0]!.pid).not.toBe(uiPid)
  return hosts[0]!
}

// mermaid@12.4.1, e2e/diagrams/*/pr-check из №8947: без описаний, с различимыми подписями.
const containmentCases = [
  {
    id: 'stateDiagram',
    label: 'Thing',
    source: `stateDiagram-v2
  state Test {
    [*] --> Thing
    Test
  }
  state A {
    state B {
      A
    }
  }`
  },
  {
    id: 'flowchart-v2',
    label: 'Outer',
    source: `flowchart TD
  subgraph Outer
    subgraph B
      Outer
    end
  end
  subgraph C
    D
  end
  subgraph D
    C
  end`
  },
  {
    id: 'er',
    label: 'has',
    source: `erDiagram
  subgraph A
    subgraph B
      A
    end
  end
  subgraph C
    D
    E ||--o{ F : has
  end
  subgraph D
    C
  end`
  },
  {
    id: 'classDiagram',
    label: 'Twin',
    source: `classDiagram
  namespace Twin {
    class Twin
    class B
  }
  namespace C {
    namespace D {
      class C
    }
  }
  Twin --> B`
  }
]

test.describe('Mermaid №8947', () => {
  test.describe.configure({ retries: 0 })

  for (const { id, label, source } of containmentCases) {
    test(`${id}: циклическая вложенность не перезапускает RenderHost`, async () => {
      const run = await launchApp()
      const { page } = run
      try {
        const before = `flowchart LR\nA[Before${label}] --> B`
        await setContent(page, before)
        await expectDiagram(page, before, 'flowchart-v2', `Before${label}`)
        const host = await renderHost(run)

        await setContent(page, source)
        await expectDiagram(page, source, id, label)
        expect(await renderHost(run)).toEqual(host)

        const after = `flowchart LR\nC --> D[After${label}]`
        await setContent(page, after)
        await expectDiagram(page, after, 'flowchart-v2', `After${label}`)
        expect(await renderHost(run)).toEqual(host)
      } finally {
        await run.close()
      }
    })
  }
})

for (const oldVersion of [undefined, '12.2.0']) {
  test(`версия Mermaid: IPC, StatusBar, info и About, профиль ${oldVersion ?? 'по умолчанию'}`, async () => {
    const version = manifest.dependencies.mermaid
    const userData = await mkdtemp(path.join(os.tmpdir(), 'mde-version-'))
    if (oldVersion) {
      await writeFile(
        path.join(userData, 'settings.json'),
        JSON.stringify({ lastMermaidVersion: oldVersion })
      )
    }
    const run = await launchApp({ userData })
    const { page } = run
    try {
      const settings = await page.evaluate(() => window.api.app.getSettings())
      expect(settings.lastMermaidVersion).toBe(oldVersion ?? version)
      expect((await page.evaluate(() => window.api.app.getInfo())).mermaidVersion).toBe(version)
      await expect(page.locator('.status-bar__item').last()).toHaveText(`Mermaid ${version}`)
      await setContent(page, 'info')
      await expectDiagram(page, 'info', 'info', `v${version}`)
      await run.app.evaluate(({ BrowserWindow }) => {
        BrowserWindow.getAllWindows()
          .find((win) => win.webContents.getURL().endsWith('/index.html'))!
          .webContents.send('menu:command', { command: 'help.about' })
      })
      await expect(page.locator('.about-table tr').filter({ hasText: 'Mermaid' }).locator('td')).toHaveText([
        'Mermaid',
        version
      ])
    } finally {
      await run.close()
    }
  })
}

test('edge ID после подписи без пробела не становится частью узла', async () => {
  const run = await launchApp()
  try {
    const content = 'flowchart LR\nA[Alpha]e1@-->B'
    await run.page.locator('.cm-content').fill(content)
    await expectDiagram(run.page, content, 'flowchart-v2', 'Alpha')
    await expect(run.page.locator('.preview__canvas svg path[data-id="e1"]')).toHaveAttribute('d', /\S/)
  } finally {
    await run.close()
  }
})

type Hooks = { openPath(file: string): Promise<unknown>; save(): Promise<boolean> }

test('старый edge ID: диагностика, ручная замена, BOM/CRLF и устаревший SVG', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    const file = path.join(run.workDir, 'edge.mmd')
    const original = 'flowchart LR\nA one(1)@--> B\n'
    const fixed = original.replace('one(1)', 'e1')
    const bytes = (text: string) => Buffer.from('\uFEFF' + text.replaceAll('\n', '\r\n'))
    const open = () =>
      page.evaluate(
        (file) => (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__.openPath(file),
        file
      )
    const editor = page.locator('.cm-content')
    const replaceId = async (from: string, to: string) => {
      await editor.focus()
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
      await page.keyboard.press('ArrowDown')
      await page.keyboard.press('ArrowRight')
      await page.keyboard.press('ArrowRight')
      for (let i = 0; i < from.length; i++) await page.keyboard.press('Shift+ArrowRight')
      expect(await page.evaluate(() => window.getSelection()?.toString())).toBe(from)
      await page.keyboard.insertText(to)
    }
    await writeFile(file, bytes(original))
    await open()
    expect(await waitForRender(page)).toBe('error')
    const failed = await activeTab(page)
    expect(failed).toMatchObject({
      content: original,
      saveState: 'clean',
      bom: true,
      eol: 'crlf',
      render: { kind: 'error', error: { line: 2 } }
    })
    expect(failed.render.error!.message).toContain('one(1)@--> B')
    await expect(page.locator('.error-panel__text')).toHaveText(failed.render.error!.message)
    await expect(editor.locator('.cm-line')).toHaveText(original.split('\n'))
    expect(await readFile(file)).toEqual(bytes(original))

    await replaceId('one(1)', 'e1')
    const corrected = await expectDiagram(page, fixed, 'flowchart-v2', 'A')
    expect(corrected.saveState).toBe('dirty')
    expect(
      await page.evaluate(() => (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__.save())
    ).toBe(true)
    expect(await readFile(file)).toEqual(bytes(fixed))
    await page.getByRole('tab', { selected: true }).press('Delete')
    await expect
      .poll(async () => (await state(page)).tabs.map((tab) => tab.docId))
      .not.toContain(failed.docId)
    await open()
    const reopened = await expectDiagram(page, fixed, 'flowchart-v2', 'A')
    expect(reopened.docId).not.toBe(failed.docId)
    expect(reopened).toMatchObject({ saveState: 'clean', bom: true, eol: 'crlf' })
    await expect(editor.locator('.cm-line')).toHaveText(fixed.split('\n'))
    const svg = page.locator('.preview__canvas svg')
    await expect(svg.locator('path[data-id="e1"]')).toHaveAttribute('d', /\S/)
    const savedSvg = await svg.evaluate((node) => node.outerHTML)
    const copy = page.getByRole('button', { name: 'Копировать SVG' })
    const exportButton = page.getByRole('button', { name: 'Экспорт…' })
    await expect(copy).toBeEnabled()
    await expect(exportButton).toBeEnabled()

    await replaceId('e1', 'one(1)')
    await expect.poll(async () => (await activeTab(page)).content).toBe(original)
    expect(await waitForRender(page)).toBe('error')
    expect(await activeTab(page)).toMatchObject({ content: original, saveState: 'dirty' })
    await expect(page.locator('.preview__stale-badge')).toBeVisible()
    expect(await svg.evaluate((node) => node.outerHTML)).toBe(savedSvg)
    await expect(copy).toBeDisabled()
    await expect(exportButton).toBeDisabled()
    expect(await readFile(file)).toEqual(bytes(fixed))
  } finally {
    await run.close()
  }
})
