import { expect, type ElectronApplication } from '@playwright/test'
import { readFile } from 'node:fs/promises'
import { APP_ORIGIN } from '../../src/shared/constants'

/** После первого рендера: сопоставляем загрузчик из текущей сборки с ресурсами именно RenderHost. */
export async function expectLayoutLoaded(
  app: ElectronApplication,
  layout: 'elk' | 'grid' | 'layered'
): Promise<void> {
  const html = await readFile('out/renderer/render.html', 'utf8')
  const entry = /src="\.\/(assets\/render-[^"]+\.js)"/.exec(html)?.[1]
  if (!entry) throw new Error('Не найден модуль render.html')
  const bundle = await readFile(`out/renderer/${entry}`, 'utf8')
  // У ELK общий loader для нескольких алгоритмов, у grid и layered — отдельные.
  const loader =
    layout === 'elk'
      ? /elkLayoutLoaders\s*=[^\n]*\n\s*const loader =/
      : new RegExp(`name: "${layout}",\\s*loader:`)
  const target = /import\(["']\.\/([^"']+\.js)["']\)/.exec(bundle.split(loader)[1]?.split('\n')[0] ?? '')?.[1]
  if (!target) throw new Error(`Не найден динамический импорт ${layout} в ${entry}`)

  // Для app://bundle/ PerformanceResourceTiming не содержит загруженные модули.
  const resources = await app.evaluate(async ({ BrowserWindow }, url) => {
    const hosts = BrowserWindow.getAllWindows().filter((win) => win.webContents.getURL() === url)
    if (hosts.length !== 1) throw new Error(`Ожидалось одно окно ${url}`)
    const client = hosts[0]!.webContents.debugger
    const attached = client.isAttached()
    if (!attached) client.attach()
    try {
      const { frameTree } = await client.sendCommand('Page.getResourceTree')
      const files: { url: string; failed?: boolean; canceled?: boolean }[] = frameTree.resources
      return files.filter((file) => !file.failed && !file.canceled).map((file) => file.url)
    } finally {
      if (!attached) client.detach()
    }
  }, `${APP_ORIGIN}/render.html`)
  expect(resources).toContain(`${APP_ORIGIN}/${entry}`)
  expect(resources).toContain(`${APP_ORIGIN}/assets/${target}`)
}
