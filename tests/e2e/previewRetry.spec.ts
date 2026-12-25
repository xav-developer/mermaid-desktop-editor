import { expect, test } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { activeTab, launchApp, setContent, waitForRender } from './helpers'

test('после сбоя процесса предпросмотра возврат на вкладку повторяет только неудачный рендер', async () => {
  const run = await launchApp()
  const { app, page } = run
  try {
    await app.evaluate(({ app }) => {
      const probe = { requests: [] as string[], examples: [] as string[] }
      Object.assign(globalThis, { previewProbe: probe })
      app.on('web-contents-created', (_, contents) => {
        const send = contents.send.bind(contents)
        contents.send = (channel, ...args) => {
          if (channel === 'render:work' && args[0].kind === 'export') probe.examples.push(args[0].code)
          // Сбой в момент передачи первой задачи: не зависим от скорости Mermaid.
          if (
            channel === 'render:work' &&
            args[0].kind === 'preview' &&
            probe.requests.push(args[0].code) === 1
          ) {
            contents.forcefullyCrashRenderer()
            return
          }
          send(channel, ...args)
        }
      })
    })
    const requests = () =>
      app.evaluate(
        () => (globalThis as unknown as { previewProbe: { requests: string[] } }).previewProbe.requests
      )
    const source = 'flowchart TD\n RetryStart-->RetryEnd'
    await setContent(page, source)
    expect(await waitForRender(page)).toBe('error')
    expect(await requests()).toEqual([source])

    await page.getByRole('button', { name: 'Примеры', exact: true }).click()
    await page.getByRole('option', { name: /sequenceDiagram/ }).click()
    await expect(
      page
        .getByRole('dialog')
        .getByRole('img', { name: 'Диаграмма последовательности' })
        .locator('svg')
        .first()
    ).toContainText('Query')
    expect(await requests()).toEqual([source])
    await page.getByRole('button', { name: 'Открыть в новой вкладке' }).click()
    const example = await readFile('tests/fixtures/diagrams/sequence.mmd', 'utf8')
    expect(
      await app.evaluate(
        () => (globalThis as unknown as { previewProbe: { examples: string[] } }).previewProbe.examples
      )
    ).toContain(example)
    const tabs = page.getByRole('tab')
    await expect(tabs).toHaveCount(2)
    expect(await waitForRender(page)).toBe('ok')
    expect(await requests()).toEqual([source, example])

    await tabs.first().click()
    expect((await activeTab(page)).content).toBe(source)
    expect(await waitForRender(page)).toBe('ok')
    await expect(page.locator('.preview__canvas svg')).toContainText('RetryEnd')
    await tabs.last().click()
    expect(await waitForRender(page)).toBe('ok')
    await tabs.first().click()
    expect(await waitForRender(page)).toBe('ok')
    expect(await requests()).toEqual([source, example, source])
  } finally {
    await run.close()
  }
})
