import { test, expect, type Page } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import type { EditorView } from '@codemirror/view'
import { launchApp, quitApp, activeTab } from './helpers'

// Только наблюдение за текущим EditorState/DOM; сценарии меняют документ native input.
type ContentDOM = HTMLElement & { cmTile: { root: { view: EditorView } } }
type Hooks = { openPath: (file: string) => Promise<unknown>; save: () => Promise<boolean> }
const mod = process.platform === 'darwin' ? 'Meta' : 'Control'

async function open(page: Page, file: string): Promise<void> {
  await page.evaluate(
    (file) => (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__.openPath(file),
    file
  )
}

async function toggleEditor(app: Awaited<ReturnType<typeof launchApp>>['app']): Promise<void> {
  await app.evaluate(({ Menu, BrowserWindow }) => {
    const item = Menu.getApplicationMenu()
      ?.items.flatMap((item) => item.submenu?.items ?? [])
      .find((item) => item.label === 'Показать редактор')
    if (!item?.enabled) throw new Error('Нет доступного menu item Показать редактор')
    item.click(item, BrowserWindow.getAllWindows()[0]!, {
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      triggeredByAccelerator: false
    })
  })
}

async function snapshot(page: Page) {
  return page.locator('.cm-content').evaluate((node) => {
    const view = (node as ContentDOM).cmTile.root.view,
      selection = document.getSelection()
    const offset = (node: Node | null, offset: number) =>
      node && view.contentDOM.contains(node) ? view.posAtDOM(node, offset) : null
    return {
      doc: view.state.doc.toString(),
      anchor: view.state.selection.main.anchor,
      head: view.state.selection.main.head,
      focused: document.activeElement === node,
      domAnchor: offset(selection?.anchorNode ?? null, selection?.anchorOffset ?? 0),
      domHead: offset(selection?.focusNode ?? null, selection?.focusOffset ?? 0)
    }
  })
}

test('hidden Markdown: plain DOM focus + native insert в одной задаче после Quit/restart', async () => {
  const testInfo = test.info()
  const first = await launchApp()
  let second: Awaited<ReturnType<typeof launchApp>> | undefined
  try {
    const body =
      'flowchart TD\n' + Array.from({ length: 160 }, (_, i) => `%% comment ${i} abcdefghijklmnop\n`).join('')
    const prefix = '# title\r\n```mermaid\nflowchart LR\n```\r\n\n~~~mermaid\r\n'
    const wrap = (source: string) => prefix + source.replaceAll('\n', '\r\n') + '~~~\nfooter\r\n'
    const file = path.join(first.workDir, 'focus.md')
    await fs.writeFile(file, wrap(body))
    await open(first.page, file)
    await first.page.getByRole('combobox', { name: 'Mermaid-блок' }).selectOption('1')
    const content = first.page.locator('.cm-content')
    await content.click()
    await first.page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
    await first.page.keyboard.press('ArrowDown')
    await first.page.keyboard.press('ArrowDown')
    await first.page.keyboard.press('Home')
    for (let i = 0; i < 8; i++) await first.page.keyboard.press('ArrowRight')
    const offset = body.indexOf('%% comment 1 ') + 8
    expect(await snapshot(first.page)).toMatchObject({ head: offset, domHead: offset })
    await first.page.keyboard.insertText('XYZ')
    await toggleEditor(first.app)
    await expect(content).toBeHidden()
    await first.app.evaluate(({ Menu, BrowserWindow }) => {
      const item = Menu.getApplicationMenu()!
        .items.flatMap((item) => item.submenu?.items ?? [])
        .find((item) => item.label === 'Отменить')!
      item.click(item, BrowserWindow.getAllWindows()[0]!, {
        altKey: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false,
        triggeredByAccelerator: false
      })
    })
    await expect.poll(async () => (await activeTab(first.page)).content).toBe(wrap(body))
    await quitApp(first)
    const settings = JSON.parse(await fs.readFile(path.join(first.userData, 'settings.json'), 'utf8'))
    expect(settings.ui.showEditor).toBe(false)
    expect(settings.session.views.find((entry: { path: string }) => entry.path === file).view).toMatchObject({
      cursor: { line: 3, column: 9 },
      blockIndex: 1
    })
    expect(await fs.readFile(file, 'utf8')).toBe(wrap(body))

    second = await launchApp({ userData: first.userData })
    await expect(second.page.locator('.cm-content')).toBeHidden()
    expect(await snapshot(second.page)).toMatchObject({ doc: body, head: offset, focused: false })
    expect((await activeTab(second.page)).cursor).toEqual({ line: 3, column: 9 })
    await toggleEditor(second.app)
    await expect(second.page.locator('.cm-content')).toBeVisible()
    expect(await snapshot(second.page)).toMatchObject({ doc: body, head: offset, focused: false })
    const evidence = await second.page.locator('.cm-content').evaluate((node) => {
      const view = (node as ContentDOM).cmTile.root.view
      const read = () => {
        const selection = document.getSelection()
        return {
          state: view.state.selection.main.head,
          dom:
            selection?.focusNode && node.contains(selection.focusNode)
              ? view.posAtDOM(selection.focusNode, selection.focusOffset)
              : null
        }
      }
      const before = read()
      ;(node as HTMLElement).focus()
      const focused = read()
      // Никакого await/таймера между native focus и native input.
      const inserted = document.execCommand('insertText', false, 'RESTORED')
      return { before, focused, inserted, after: read() }
    })
    await expect.poll(async () => (await activeTab(second!.page)).content.includes('RESTORED')).toBe(true)
    const model = await activeTab(second.page),
      current = await snapshot(second.page)
    expect(
      await second.page.evaluate(() => (window as unknown as { __MDE_TEST__: Hooks }).__MDE_TEST__.save())
    ).toBe(true)
    const savedFile = await fs.readFile(file, 'utf8')
    await testInfo.attach('same-task-selection', {
      body: JSON.stringify({ ...evidence, current, model, savedFile }),
      contentType: 'application/json'
    })
    expect(evidence.focused).toEqual({ state: offset, dom: offset })
    expect(evidence.inserted).toBe(true)
    expect(evidence.after.dom).toBe(offset + 'RESTORED'.length)
    const editedBody = body.slice(0, offset) + 'RESTORED' + body.slice(offset)
    expect(model.content).toBe(wrap(editedBody))
    expect(current).toMatchObject({
      doc: editedBody,
      head: offset + 8,
      domHead: offset + 8
    })
    expect(savedFile).toBe(wrap(editedBody))
    // Повторный native input продолжает текущую selection, не сохранённую при Quit.
    await second.page.keyboard.insertText('AGAIN')
    await expect
      .poll(async () => (await activeTab(second!.page)).content)
      .toBe(wrap(body.slice(0, offset) + 'RESTOREDAGAIN' + body.slice(offset)))
  } finally {
    if (second) await second.close()
    await first.close()
  }
})

test('editor focus: mouse/drag, Tab/ShiftTab, search и смена Markdown-блока сохраняют текущую selection', async () => {
  const run = await launchApp()
  try {
    const body = 'flowchart TD\n%% abcdefghijklmnopqrstuvwxyz\n A-->B\n'
    const file = path.join(run.workDir, 'navigation.md')
    await fs.writeFile(
      file,
      '# before\n```mermaid\n' + body + '```\ntext\n```mermaid\n' + body + '```\nafter\n'
    )
    await open(run.page, file)
    const content = run.page.locator('.cm-content')
    // Реальная keyboard navigation через соседние focusable элементы без view.focus().
    await content.evaluate((node) => {
      const editor = node.closest('.cm-editor')!
      for (const [id, where] of [
        ['before-editor', 'beforebegin'],
        ['after-editor', 'afterend']
      ] as const) {
        const button = document.createElement('button')
        button.id = id
        button.textContent = id
        editor.insertAdjacentElement(where, button)
      }
    })
    await run.page.locator('#before-editor').focus()
    await run.page.keyboard.press('Tab')
    await expect(content).toBeFocused()
    await run.page.keyboard.press('Escape')
    await run.page.keyboard.press('Shift+Tab')
    await expect(run.page.locator('#before-editor')).toBeFocused()
    const point = (pos: number) =>
      content.evaluate((node, pos) => {
        const box = (node as ContentDOM).cmTile.root.view.coordsAtPos(pos)!
        return { x: box.left, y: (box.top + box.bottom) / 2 }
      }, pos)
    const start = body.indexOf('abcdefgh'),
      from = start + 3,
      to = start + 10
    const at = await point(from)
    await run.page.mouse.click(at.x, at.y)
    expect(await snapshot(run.page)).toMatchObject({ head: from, domHead: from })
    await run.page.locator('#before-editor').focus()
    const end = await point(to)
    await run.page.mouse.move(at.x, at.y)
    await run.page.mouse.down()
    await run.page.mouse.move(end.x, end.y, { steps: 5 })
    await run.page.mouse.up()
    // Native drag/selectionchange завершается асинхронно; ожидаем точные оба диапазона.
    await expect
      .poll(() => snapshot(run.page))
      .toMatchObject({ anchor: from, head: to, domAnchor: from, domHead: to })
    await run.page.keyboard.insertText('DRAG')
    const edited = body.slice(0, from) + 'DRAG' + body.slice(to)
    await expect.poll(async () => (await snapshot(run.page)).doc).toBe(edited)
    expect(await snapshot(run.page)).toMatchObject({ head: from + 4, domHead: from + 4 })
    await run.page.keyboard.press('Escape')
    await run.page.keyboard.press('Tab')
    await expect(run.page.locator('#after-editor')).toBeFocused()
    expect(await snapshot(run.page)).toMatchObject({ head: from + 4, focused: false })
    await run.page.keyboard.press('Shift+Tab')
    await expect(content).toBeFocused()
    expect(await snapshot(run.page)).toMatchObject({ head: from + 4, domHead: from + 4 })
    await run.page.keyboard.press(`${mod}+f`)
    const search = run.page.locator('.cm-search input[name="search"]')
    await expect(search).toBeFocused()
    await search.fill('DRAG')
    await run.page.keyboard.press('Escape')
    await expect(content).toBeFocused()
    expect(await snapshot(run.page)).toMatchObject({ head: from + 4, domHead: from + 4 })
    const block = run.page.getByRole('combobox', { name: 'Mermaid-блок' })
    await block.selectOption('1')
    await content.focus()
    await run.page.keyboard.press(process.platform === 'darwin' ? 'Meta+ArrowUp' : 'Control+Home')
    await run.page.keyboard.press('ArrowRight')
    await run.page.keyboard.press('ArrowRight')
    expect(await snapshot(run.page)).toMatchObject({ head: 2, domHead: 2 })
    await block.selectOption('0')
    await content.focus()
    expect(await snapshot(run.page)).toMatchObject({ doc: edited, head: from + 4, domHead: from + 4 })
    await run.page.keyboard.insertText('RETURN')
    await expect
      .poll(async () => (await snapshot(run.page)).doc)
      .toBe(edited.slice(0, from + 4) + 'RETURN' + edited.slice(from + 4))
  } finally {
    await run.close()
  }
})
