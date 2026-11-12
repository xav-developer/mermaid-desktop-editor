import { test, expect } from '@playwright/test'
import { launchApp, activeTab, waitForRender } from './helpers'

for (const source of [
  'flowchart TD\n A["C:\\"] --> B',
  'flowchart TD\n A["start\n X --> Ghost --> Y\n C:\\"] --> B',
  'flowchart TD\n A -->|"C:\\"| B',
  'graph LR\n A["#quot;Ghost#quot; #34;input#34; C:\\"] --> B',
  'flowchart TD\n A["`\\*literal\\* C:\\`"] --> B'
]) {
  test(`repair5: completion после backslash label, snippet и Undo: ${source}`, async () => {
    const run = await launchApp()
    try {
      const editor = run.page.locator('.cm-content')
      await editor.fill(source + '\n')
      await expect.poll(() => waitForRender(run.page)).toBe('ok')
      await editor.press('Control+Space')
      const popup = run.page.locator('.cm-tooltip-autocomplete')
      await expect(popup.getByText('A', { exact: true })).toBeVisible()
      await expect(popup.getByText('B', { exact: true })).toBeVisible()
      await expect(popup.getByText('Ghost', { exact: true })).toHaveCount(0)
      await expect(popup.getByText('subgraph', { exact: true })).toBeVisible()
      await popup.getByText('node-link', { exact: true }).click()
      await run.page.keyboard.type('Source')
      await run.page.keyboard.press('Tab')
      await run.page.keyboard.type('Middle')
      await run.page.keyboard.press('Tab')
      await run.page.keyboard.type('Target')
      await expect
        .poll(async () => (await activeTab(run.page)).content)
        .toContain('Source[Middle] --> Target')
      await run.page.keyboard.press(process.platform === 'darwin' ? 'Meta+z' : 'Control+z')
      await expect.poll(async () => (await activeTab(run.page)).content).not.toContain('Target')
      expect((await activeTab(run.page)).content).toContain(source)
      await editor.fill(source.slice(0, source.lastIndexOf('"')))
      await editor.press('Control+Space')
      await expect(popup).toHaveCount(0)
    } finally {
      await run.close()
    }
  })
}
