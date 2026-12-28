import { test, expect } from '@playwright/test'
import { readFile, writeFile, rm } from 'node:fs/promises'
import path from 'node:path'
import { RECOVERY_DEBOUNCE_MS } from '../../src/shared/constants'
import { getDiagramLabel, MERMAID_DIAGRAM_TYPES } from '../../src/shared/mermaidTypes'
import { activeTab, crashApp, launchApp, setContent, state, waitForRender, type LaunchedApp } from './helpers'

async function command(run: LaunchedApp, command: string, payload?: string) {
  await run.app.evaluate(
    ({ BrowserWindow }, message) => {
      BrowserWindow.getAllWindows()
        .find((w) => w.webContents.getURL().endsWith('/index.html'))!
        .webContents.send('menu:command', message)
    },
    { command, payload }
  )
}

for (const [language, theme, title] of [
  ['ru', 'light', 'Примеры'],
  ['en', 'dark', 'Examples']
] as const) {
  test(`галерея: 34 примера в Shadow DOM, ${language}/${theme}, отмена без новых вкладок`, async () => {
    const run = await launchApp()
    const { page } = run
    try {
      const html = page.locator('html')
      if ((await html.getAttribute('data-theme')) !== theme) await command(run, 'view.toggleTheme')
      await expect(html).toHaveAttribute('data-theme', theme)
      if (language === 'en') await command(run, 'view.language', language)
      await expect(html).toHaveAttribute('lang', language)
      const { activeId, tabs } = await state(page)
      await page.getByRole('button', { name: title, exact: true }).click()
      const dialog = page.getByRole('dialog', { name: title })
      await expect(dialog.getByRole('listbox').getByRole('option')).toHaveCount(34)
      for (const { id, fixture } of MERMAID_DIAGRAM_TYPES) {
        await test.step(fixture, async () => {
          await dialog.locator(`#example-${id}`).click()
          const image = dialog.getByRole('img', { name: getDiagramLabel(id, language), exact: true })
          await expect(image).toBeVisible()
          expect(await dialog.getByRole('region').textContent()).toBe(
            await readFile(`tests/fixtures/diagrams/${fixture}`, 'utf8')
          )
          const result = await image.evaluate((host) => {
            const svg = host.shadowRoot!.querySelector('svg')!
            const box = svg.getBoundingClientRect()
            const panel = host.closest('.drawing')!.getBoundingClientRect()
            return {
              type: svg.getAttribute('aria-roledescription'),
              fits:
                box.width > 0 &&
                box.height > 0 &&
                box.left >= panel.left &&
                box.top >= panel.top &&
                box.right <= panel.right &&
                box.bottom <= panel.bottom
            }
          })
          expect(result).toEqual({ type: id, fits: true })
        })
      }
      await page.keyboard.press('Escape')
      await expect(dialog).toHaveCount(0)
      expect(await state(page)).toMatchObject({ activeId, tabs })
    } finally {
      await run.close()
    }
  })
}

test('agentflow и agentflow-beta: поиск, точная копия примера и оба заголовка в редакторе', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    const source = await readFile('tests/fixtures/diagrams/agentflow.mmd', 'utf8')
    expect(source).toMatch(/^agentflow-beta\s/)
    const svg = page.locator('.preview__canvas svg')
    for (const query of ['agentflow', 'agentflow-beta']) {
      const before = await state(page)
      await page.getByRole('button', { name: 'Примеры', exact: true }).click()
      const dialog = page.getByRole('dialog')
      const search = dialog.getByRole('combobox', { name: /Поиск/ })
      await search.fill(query)
      await expect(dialog.getByRole('listbox').getByRole('option')).toHaveCount(1)
      await expect(dialog.getByRole('img').locator('svg')).toContainText('Researcher')
      await search.press('Enter')
      await expect(dialog).toHaveCount(0)
      await expect(svg).toContainText('Researcher')
      expect(await waitForRender(page)).toBe('ok')
      const opened = await state(page)
      expect(opened.tabs).toHaveLength(before.tabs.length + 1)
      expect(before.tabs.map((tab) => tab.docId)).not.toContain(opened.activeId)
      expect(await activeTab(page)).toMatchObject({
        displayName: 'agentflow.mmd',
        content: source,
        saveState: 'dirty',
        render: { kind: 'ok', diagramType: 'agentflow' }
      })
      if (query === 'agentflow') {
        const stable = source.replace(/^agentflow-beta/, 'agentflow').replace('Researcher', 'Reviewer')
        const editor = page.locator('.cm-content')
        await editor.press(process.platform === 'darwin' ? 'Meta+a' : 'Control+a')
        await page.keyboard.insertText(stable)
        await expect(svg).toContainText('Reviewer')
        expect(await waitForRender(page)).toBe('ok')
        expect(await activeTab(page)).toMatchObject({
          content: stable,
          render: { kind: 'ok', diagramType: 'agentflow' }
        })
      }
    }
  } finally {
    await run.close()
  }
})

test('поиск и меню не меняют рабочий документ; клавиатура, языки и малое окно', async () => {
  const run = await launchApp()
  const { page } = run
  try {
    const source = 'flowchart TD\n A-->Unchanged'
    await page.locator('.cm-content').fill(source)
    const history = () =>
      page.evaluate(() =>
        (
          window as unknown as { __MDE_TEST__: { getEditorHistory(): unknown } }
        ).__MDE_TEST__.getEditorHistory()
      )
    const before = await history()
    const trigger = page.getByRole('button', { name: 'Примеры', exact: true })
    await trigger.click()
    const dialog = page.getByRole('dialog')
    const search = dialog.getByRole('combobox', { name: /Поиск|Search/ })
    const list = dialog.getByRole('listbox')
    await expect(search).toBeFocused()
    await expect(list.getByRole('option')).toHaveCount(34)
    await search.press('ArrowDown')
    await expect(search).toBeFocused()
    await expect(list.getByRole('option', { selected: true })).toContainText('sequenceDiagram')
    await page.keyboard.insertText('sequence')
    await command(run, 'edit.undo')
    await expect(search).toHaveValue('')
    await command(run, 'edit.redo')
    await expect(search).toHaveValue('sequence')
    const mod = process.platform === 'darwin' ? 'Meta' : 'Control'
    await page.keyboard.press(`${mod}+z`)
    await expect(search).toHaveValue('')
    await page.keyboard.press(`${mod}+Shift+z`)
    await expect(search).toHaveValue('sequence')
    await list.focus()
    await page.keyboard.press(`${mod}+a`)
    const selection = () => page.evaluate(() => window.getSelection()?.getRangeAt(0).toString())
    const selectedName = await list.getByRole('option', { selected: true }).textContent()
    await expect.poll(selection).toBe(selectedName)
    // Проверяем диапазон, который попадёт в copy, без перезаписи системного буфера.
    await page.evaluate(() => {
      document.addEventListener(
        'copy',
        (event) => {
          event.preventDefault()
          document.body.dataset.copied = window.getSelection()?.getRangeAt(0).toString()
        },
        { once: true }
      )
    })
    await page.keyboard.press(`${mod}+c`)
    await expect(page.locator('body')).toHaveAttribute('data-copied', selectedName!)
    await command(run, 'edit.replace')
    await command(run, 'edit.find')
    await expect(search).toBeFocused()
    await expect(page.locator('.cm-search')).toHaveCount(0)
    await dialog.getByRole('combobox', { name: 'Категория' }).selectOption({ label: 'Данные' })
    await expect(dialog.getByRole('button', { name: 'Открыть в новой вкладке' })).toBeDisabled()
    await search.press('Enter')
    await dialog.getByRole('button', { name: 'Сбросить фильтры' }).click()
    await expect(search).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.getByRole('button', { name: 'Открыть в новой вкладке' })).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('button', { name: 'Закрыть' })).toBeFocused()
    await search.press('Tab')
    await page.keyboard.press('Tab')
    await expect(list).toBeFocused()
    await list.press('End')
    await expect(list.getByRole('option', { selected: true })).toContainText('info')
    await page.setViewportSize({ width: 720, height: 440 })
    // После округления scrollTop граница строки может выйти за край на долю пикселя.
    await expect(list.getByRole('option', { selected: true })).toBeInViewport({ ratio: 0.99 })
    await list.press('Home')
    await expect(list.getByRole('option', { selected: true })).toContainText('flowchart')
    await search.fill('c4dynamic')
    const code = dialog.getByRole('region')
    expect(await code.textContent()).toBe(await readFile('tests/fixtures/diagrams/c4.mmd', 'utf8'))
    await code.press('End')
    expect(await code.evaluate((el) => el.scrollTop)).toBeGreaterThan(0)
    await page.keyboard.press(`${mod}+a`)
    await expect.poll(selection).toBe(await code.textContent())
    const dark = await page.locator('html').evaluate((el) => el.classList.contains('theme-dark'))
    await command(run, 'view.toggleTheme')
    await expect
      .poll(() => page.locator('html').evaluate((el) => el.classList.contains('theme-dark')))
      .toBe(!dark)
    await command(run, 'view.language', 'en')
    await expect(dialog).toHaveAccessibleName('Examples')
    await search.fill('railroad')
    await expect(list.getByRole('option')).toHaveCount(2)
    await list.getByRole('option', { name: /ABNF/ }).click()
    await expect(dialog.getByRole('img', { name: /ABNF/ }).locator('svg').first()).toBeVisible()
    expect(await code.evaluate((el) => el.scrollTop)).toBe(0)
    for (const element of [list, search, code, dialog.getByRole('button', { name: 'Open in new tab' })]) {
      await expect(element).toBeInViewport({ ratio: 1 })
    }
    await dialog.getByRole('img').click()
    await page.keyboard.press('Escape')
    await expect(page.getByRole('button', { name: 'Examples', exact: true })).toBeFocused()
    expect(await history()).toEqual(before)
    await command(run, 'edit.undo')
    await expect.poll(async () => (await activeTab(page)).content).toBe('')
    await command(run, 'edit.redo')
    await expect.poll(async () => (await activeTab(page)).content).toBe(source)
  } finally {
    await run.close()
  }
})

test('галерея сохраняет выбор и состояние панелей при командах системного меню', async () => {
  const run = await launchApp()
  const { page, app } = run
  try {
    const trigger = page.getByRole('button', { name: 'Примеры', exact: true })
    await trigger.click()
    await page.setViewportSize({ width: 720, height: 480 })
    const search = page.getByRole('combobox', { name: /Поиск/ })
    const list = page.getByRole('listbox')
    const current = list.getByRole('option', { selected: true })
    await search.fill('railroad')
    for (const name of [/EBNF/, /ABNF/]) {
      await expect(list.getByRole('option', { name })).toBeInViewport({ ratio: 0.99 })
    }
    await search.press('ArrowDown')
    await search.dispatchEvent('keydown', { key: 'Enter', isComposing: true })
    await search.fill('')
    await expect(current).toContainText('ABNF')

    const panels = (click: 'both' | 'editor' | 'none' = 'none') =>
      app.evaluate(({ Menu, BrowserWindow }, click) => {
        const win = BrowserWindow.getAllWindows().find((w) => w.webContents.getURL().endsWith('/index.html'))!
        const items = Menu.getApplicationMenu()!
          .items.flatMap((item) => item.submenu?.items ?? [])
          .filter((item) => ['Показать редактор', 'Показать предпросмотр'].includes(item.label))
        for (const item of items) {
          if (click === 'both' || (click === 'editor' && item.label === 'Показать редактор')) {
            item.click(item, win, { triggeredByAccelerator: false })
          }
        }
        return items.map((item) => item.checked)
      }, click)
    // Вызов click в Main завершается раньше доставки команд в Renderer.
    const delivered = await page.evaluateHandle(() => {
      const received: string[] = []
      const unsubscribe = window.api.app.onMenuCommand(({ command }) => {
        received.push(command)
        if (received.length === 4) unsubscribe()
      })
      return received
    })
    expect(await panels('both')).toEqual([true, true])
    await expect.poll(() => delivered.jsonValue()).toEqual(['view.toggleEditor', 'view.togglePreview'])
    await page.mouse.click(2, 2)
    await expect(trigger).toBeFocused()
    expect(await panels()).toEqual([true, true])
    await expect(page.locator('.cm-content')).toBeVisible()
    await expect(page.locator('.preview')).toBeVisible()
    await panels('editor')
    await expect(page.locator('.cm-content')).toBeHidden()
    await expect.poll(() => panels()).toEqual([false, true])
    await trigger.click()
    await expect(search).toHaveValue('')
    await expect(current).toContainText('flowchart')
    expect(await panels('editor')).toEqual([false, true])
    await expect
      .poll(() => delivered.jsonValue())
      .toEqual(['view.toggleEditor', 'view.togglePreview', 'view.toggleEditor', 'view.toggleEditor'])
    await page.getByRole('dialog').getByRole('button', { name: 'Закрыть' }).click()
    await expect(trigger).toBeFocused()
    await expect(page.locator('.cm-content')).toBeHidden()
    expect((await state(page)).tabs).toHaveLength(1)
  } finally {
    await run.close()
  }
})

test('просмотр не создаёт recovery, открытие добавляет справа и восстанавливает точный текст', async () => {
  const first = await launchApp()
  const { page, userData } = first
  const original = 'flowchart TD\n A-->Original'
  const source = await readFile('tests/fixtures/diagrams/sequence.mmd', 'utf8')
  let second: LaunchedApp | undefined
  try {
    await first.app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as unknown as Handlers)._invokeHandlers
      const write = handlers.get('recovery:write')!
      const requests: string[] = []
      Object.assign(globalThis, { requests })
      handlers.set('recovery:write', async (event, payload) => {
        requests.push(payload.content)
        return write(event, payload)
      })
    })
    await setContent(page, original)
    const copies = () =>
      page.evaluate(async () =>
        Promise.all(
          (await window.api.recovery.list()).map(
            async (e) => (await window.api.recovery.read(e.docId))?.content
          )
        )
      )
    await expect.poll(copies).toEqual([original])
    await page.getByRole('button', { name: 'Общий холст' }).click()
    const trigger = page.getByRole('button', { name: 'Примеры', exact: true })
    await trigger.click()
    await page.getByRole('option', { name: /sequenceDiagram/ }).click()
    await expect(page.getByRole('dialog').getByRole('img')).toBeVisible()
    await page.keyboard.press('Escape')
    expect((await state(page)).tabs).toHaveLength(1)
    // Проверяем отсутствие отложенной записи после полного интервала автосохранения.
    await page.waitForTimeout(RECOVERY_DEBOUNCE_MS + 200)
    expect(await probe(first)).toEqual([original])
    expect(await copies()).toEqual([original])
    await trigger.click()
    await page.getByRole('combobox', { name: /Поиск/ }).fill('sequence')
    await page.keyboard.press('Enter')
    await expect(page.locator('.canvas-diagram__header').last()).toContainText('sequence.mmd')
    expect(await activeTab(page)).toMatchObject({
      displayName: 'sequence.mmd',
      content: source,
      path: null,
      saveState: 'dirty'
    })
    expect((await state(page)).tabs[0]!.content).toBe(original)
    await expect.poll(async () => (await copies()).sort()).toEqual([original, source].sort())
    expect(await probe(first)).toEqual([original, source])
    await crashApp(first)
    await rm(first.workDir, { recursive: true, force: true })
    second = await launchApp({ userData })
    const buttons = second.page.getByRole('button', { name: 'Восстановить', exact: true })
    await expect(buttons).toHaveCount(2)
    await buttons.first().click()
    await expect(buttons).toHaveCount(1)
    await buttons.first().click()
    await expect(second.page.getByRole('dialog')).toHaveCount(0)
    const restored = await state(second.page)
    expect(
      restored.tabs
        .filter((tab) => tab.saveState === 'dirty')
        .map((tab) => tab.content)
        .sort()
    ).toEqual([original, source].sort())
  } finally {
    if (second) await second.close()
    else await first.close()
  }
})

// Только в изолированном процессе E2E: оборачиваем установленный обработчик
// закреплённого Electron, чтобы управлять временем ответа без новых IPC приложения.
type Handlers = { _invokeHandlers: Map<string, Parameters<Electron.IpcMain['handle']>[1]> }
type Probe = { release: () => void; requests: string[] }
const probe = (run: LaunchedApp) => run.app.evaluate(() => (globalThis as unknown as Probe).requests)
const release = (run: LaunchedApp) => run.app.evaluate(() => (globalThis as unknown as Probe).release())

test('галерея не отменяет занятый preview и позволяет повторить неудачный рендер', async () => {
  const run = await launchApp()
  const { page, app } = run
  try {
    await app.evaluate(({ ipcMain, app }) => {
      const handlers = (ipcMain as unknown as Handlers)._invokeHandlers
      const original = handlers.get('render:run')!
      const requests: string[] = []
      Object.assign(globalThis, { requests })
      handlers.set('render:run', (event, request) => {
        requests.push(request.kind)
        if (request.kind === 'export' && requests.length === 3) return { kind: 'timeout' }
        return original(event, request)
      })
      app.on('web-contents-created', (_, contents) => {
        const send = contents.send.bind(contents)
        contents.send = (channel, ...args) => {
          if (channel !== 'render:work' || args[0].kind !== 'preview') return send(channel, ...args)
          contents.send = send
          Object.assign(globalThis, { release: () => send(channel, ...args) })
        }
      })
    })
    await setContent(page, 'flowchart TD\n A-->Working')
    await expect.poll(() => app.evaluate(() => 'release' in globalThis)).toBe(true)
    await page.getByRole('button', { name: 'Примеры', exact: true }).click()
    await expect.poll(() => probe(run)).toEqual(['preview', 'export'])
    await release(run)
    expect(await waitForRender(page)).toBe('ok')
    await expect(page.locator('.preview__canvas svg')).toContainText('Working')
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('img')).toBeVisible()
    await dialog.getByRole('option', { name: /sequenceDiagram/ }).click()
    await dialog.getByRole('button', { name: 'Повторить' }).click()
    await expect(dialog.getByRole('listbox')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(dialog.getByRole('region')).toBeFocused()
    await page.keyboard.press('Shift+Tab')
    await expect(dialog.getByRole('listbox')).toBeFocused()
    await expect(dialog.getByRole('img').locator('svg').first()).toContainText('Query')
    expect(await probe(run)).toEqual(['preview', 'export', 'export', 'export'])
  } finally {
    await run.close()
  }
})

test('создание вкладки: отказ, повтор, блокировка закрытия и независимый отказ recovery', async () => {
  const run = await launchApp()
  const { page, app } = run
  try {
    await app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as unknown as Handlers)._invokeHandlers
      const original = handlers.get('doc:new')!
      const requests: string[] = []
      Object.assign(globalThis, { requests })
      handlers.set('doc:new', async (event, request) => {
        requests.push(request.content)
        if (requests.length === 1) throw new Error('test rejection')
        await new Promise<void>((resolve) => Object.assign(globalThis, { release: resolve }))
        return original(event, request)
      })
      handlers.set('recovery:write', () => ({ ok: false, code: 'test' }))
    })
    await page.getByRole('button', { name: 'Примеры', exact: true }).click()
    const dialog = page.getByRole('dialog', { name: 'Примеры' })
    await page.getByRole('option', { name: /sequenceDiagram/ }).click()
    await page.keyboard.press('Enter')
    await expect(dialog.getByRole('alert')).toContainText('Не удалось создать вкладку')
    await expect(dialog.getByRole('listbox')).toBeFocused()
    expect((await state(page)).tabs).toHaveLength(1)
    await page.keyboard.press('Enter')
    await expect(dialog).toContainText('Открываем')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Escape')
    await page.mouse.click(2, 2)
    await expect(dialog.locator(':focus')).toHaveCount(1)
    const dropFile = path.join(run.workDir, 'dropped.mmd')
    await writeFile(dropFile, 'flowchart TD\n A-->Dropped')
    await page.evaluate(() => {
      const input = document.createElement('input')
      input.type = 'file'
      input.hidden = true
      document.body.append(input)
    })
    const input = page.locator('body > input[type=file]')
    await input.setInputFiles(dropFile)
    await input.evaluate((element) => {
      const data = new DataTransfer()
      data.items.add((element as HTMLInputElement).files![0]!)
      document
        .querySelector('.gallery')!
        .dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: data }))
    })
    await dialog.getByRole('button', { name: 'Закрыть' }).dispatchEvent('click')
    await command(run, 'help.about')
    await app.evaluate(({ ipcMain, app }) => {
      const handlers = (ipcMain as unknown as Handlers)._invokeHandlers
      const original = handlers.get('app:closeResponse')!
      handlers.set('app:closeResponse', (event, response) => {
        Object.assign(globalThis, { closeAnswer: response.action })
        return original(event, response)
      })
      app.quit()
    })
    await expect
      .poll(() => app.evaluate(() => (globalThis as unknown as { closeAnswer: string }).closeAnswer))
      .toBe('cancel')
    await expect(dialog).toBeVisible()
    await release(run)
    await expect(dialog).toHaveCount(0)
    await expect(page.getByRole('alert')).toContainText('Не удалось записать recovery')
    expect((await state(page)).tabs).toHaveLength(2)
    const source = await readFile('tests/fixtures/diagrams/sequence.mmd', 'utf8')
    expect(await probe(run)).toEqual([source, source])
  } finally {
    await run.close()
  }
})

for (const fail of [true, false])
  test(`конфликт при открытии примера: ${fail ? 'ошибка' : 'успех'}`, async () => {
    const run = await launchApp()
    const { page, app } = run
    try {
      const file = path.join(run.workDir, 'conflict.mmd')
      await writeFile(file, 'flowchart TD\n A-->Original')
      await page.evaluate(
        (file) =>
          (
            window as unknown as { __MDE_TEST__: { openPath(file: string): Promise<unknown> } }
          ).__MDE_TEST__.openPath(file),
        file
      )
      await setContent(page, 'flowchart TD\n A-->Local')
      const before = (await state(page)).tabs
      await app.evaluate(({ ipcMain }, reject) => {
        const handlers = (ipcMain as unknown as Handlers)._invokeHandlers
        const original = handlers.get('doc:new')!
        handlers.set('doc:new', async (event, request) => {
          await new Promise<void>((resolve) => Object.assign(globalThis, { release: resolve }))
          if (reject) throw new Error('test rejection')
          return original(event, request)
        })
      }, fail)
      await page.getByRole('button', { name: 'Примеры', exact: true }).click()
      await page.keyboard.press('Enter')
      await expect(page.getByRole('dialog')).toContainText('Открываем')
      await writeFile(file, 'flowchart TD\n A-->DiskChange')
      const conflict = page.getByRole('dialog', { name: 'Файл изменён на диске' })
      await expect(conflict).toContainText('DiskChange')
      await release(run)
      if (fail) await expect(page.locator('.gallery')).toContainText('Не удалось создать вкладку')
      else await expect(page.locator('.gallery')).toHaveCount(0)
      await expect(conflict.locator(':focus')).toHaveCount(1)
      await conflict.getByRole('button', { name: /Оставить мою версию/ }).click()
      await expect(conflict).toHaveCount(0)
      if (fail) {
        await expect(page.getByRole('listbox')).toBeFocused()
        const toast = page.locator('.toast__close')
        await expect(toast).toBeVisible()
        await toast.evaluate((button) => button.focus())
        await expect(page.getByRole('listbox')).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(page.locator('.gallery')).toHaveCount(0)
      }
      const after = (await state(page)).tabs
      expect(after.map((tab) => tab.content)).toEqual([
        ...before.map((tab) => tab.content),
        ...(fail ? [] : [await readFile('tests/fixtures/diagrams/flowchart.mmd', 'utf8')])
      ])
    } finally {
      await run.close()
    }
  })

test('смена темы и языка при том же выборе убирает прежний SVG до ответа', async () => {
  const run = await launchApp()
  const { page, app } = run
  try {
    await app.evaluate(({ ipcMain }) => {
      const handlers = (ipcMain as unknown as Handlers)._invokeHandlers
      const original = handlers.get('render:run')!
      const requests: string[] = []
      Object.assign(globalThis, { requests })
      handlers.set('render:run', async (event, request) => {
        if (request.kind === 'export') {
          requests.push(`${request.theme}:${request.language}`)
          if (requests.length > 1)
            await new Promise<void>((resolve) => Object.assign(globalThis, { release: resolve }))
        }
        return original(event, request)
      })
    })
    const dark = await page.locator('html').evaluate((el) => el.classList.contains('theme-dark'))
    const theme = dark ? 'light' : 'dark'
    await page.getByRole('button', { name: 'Примеры', exact: true }).click()
    const image = page.getByRole('dialog').getByRole('img')
    await expect(image).toBeVisible()
    const requests = [`${dark ? 'dark' : 'light'}:ru`]
    for (const [action, language] of [
      ['view.toggleTheme', 'ru'],
      ['view.language', 'en']
    ] as const) {
      await command(run, action, action === 'view.language' ? language : undefined)
      requests.push(`${theme}:${language}`)
      await expect.poll(() => probe(run)).toEqual(requests)
      await expect(image).toHaveCount(0)
      await release(run)
      await expect(image).toBeVisible()
    }
    // Ответ sequence приходит уже после смены выбора; до ответа agentflow панель остаётся пустой.
    await page.locator('#example-sequence').click()
    await expect.poll(() => probe(run)).toHaveLength(4)
    await page.locator('#example-agentflow').click()
    await release(run)
    await expect.poll(() => probe(run)).toHaveLength(5)
    await expect(image).toHaveCount(0)
    await release(run)
    await expect(image.locator('svg')).toContainText('Researcher')
  } finally {
    await run.close()
  }
})
