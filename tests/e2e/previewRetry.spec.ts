import { expect, test } from '@playwright/test'
import { activeTab, launchApp, setContent, waitForRender } from './helpers'

test('после сбоя процесса предпросмотра возврат на вкладку повторяет только неудачный рендер', async () => {
  const run = await launchApp()
  const { app, page } = run
  try {
    await app.evaluate(({ app }) => {
      const probe = { requests: 0 }
      Object.assign(globalThis, { previewProbe: probe })
      app.on('web-contents-created', (_, contents) => {
        const send = contents.send.bind(contents)
        contents.send = (channel, ...args) => {
          // Сбой в момент передачи первой задачи: не зависим от скорости Mermaid.
          if (channel === 'render:work' && ++probe.requests === 1) {
            contents.forcefullyCrashRenderer()
            return
          }
          send(channel, ...args)
        }
      })
    })
    const requests = () =>
      app.evaluate(
        () => (globalThis as unknown as { previewProbe: { requests: number } }).previewProbe.requests
      )
    const source = 'flowchart TD\n RetryStart-->RetryEnd'
    await setContent(page, source)
    expect(await waitForRender(page)).toBe('error')
    expect(await requests()).toBe(1)

    await page.getByRole('button', { name: 'Примеры', exact: true }).click()
    await page.getByRole('button', { name: 'sequence', exact: true }).click()
    const tabs = page.getByRole('tab')
    await expect(tabs).toHaveCount(2)
    expect(await waitForRender(page)).toBe('ok')
    expect(await requests()).toBe(2)

    await tabs.first().click()
    expect((await activeTab(page)).content).toBe(source)
    expect(await waitForRender(page)).toBe('ok')
    await expect(page.locator('.preview__canvas svg')).toContainText('RetryEnd')
    await tabs.last().click()
    expect(await waitForRender(page)).toBe('ok')
    await tabs.first().click()
    expect(await waitForRender(page)).toBe('ok')
    expect(await requests()).toBe(3)
  } finally {
    await run.close()
  }
})
