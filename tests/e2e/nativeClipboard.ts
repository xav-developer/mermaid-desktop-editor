import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import type { ElectronApplication } from '@playwright/test'

const exec = promisify(execFile)

/** Читается только SVG, созданный самим тестом; пользовательские payloads не покидают Main. */
export async function readNativeSvg(app: ElectronApplication): Promise<string> {
  if (process.platform === 'linux') {
    const { stdout } = await exec('xclip', ['-selection', 'clipboard', '-out', '-target', 'image/svg+xml'], {
      encoding: 'buffer',
      maxBuffer: 20 * 1024 * 1024,
      timeout: 10000
    })
    return stdout.toString('utf8')
  }
  if (process.platform === 'win32') {
    const { stdout } = await exec(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-File', path.resolve('tests/e2e/readNativeSvg.ps1')],
      { maxBuffer: 30 * 1024 * 1024, timeout: 15000 }
    )
    return Buffer.from(stdout.trim(), 'base64').toString('utf8').replace(/\0+$/, '')
  }
  if (process.platform !== 'darwin') throw new Error('Native SVG reader unavailable')
  return app.evaluate(async ({ clipboard }) => {
    const type = 'electron application/osclipboard;format="CorePasteboardFlavorType 0x73766720"'
    const item = (await clipboard.read()).find((item) => item.types.includes(type))
    if (!item) throw new Error('Native SVG flavor missing')
    return ((await item.getType(type)) as Blob).text()
  })
}

export async function preserveClipboard(app: ElectronApplication): Promise<void> {
  await app.evaluate(async ({ clipboard, ClipboardItem }) => {
    const saved = await Promise.all(
      (await clipboard.read())
        .filter((item) => item.types.length > 0)
        .map(async (item) => {
          // Electron45 преобразует стандартные image/* через PNG. Не трогаем clipboard,
          // если не можем сохранить исходный формат без такой конверсии.
          if (item.types.some((type) => type.startsWith('image/') && type !== 'image/png'))
            throw new Error(
              'Clipboard содержит image format без lossless snapshot; тест не изменял clipboard'
            )
          const entries = await Promise.all(
            item.types.map(async (type) => [type, await item.getType(type)] as const)
          )
          return new ClipboardItem(Object.fromEntries(entries))
        })
    )
    Object.assign(globalThis, { __savedClipboard: saved })
  })
}

export async function restoreClipboard(app: ElectronApplication): Promise<void> {
  await app.evaluate(async ({ clipboard }) => {
    const state = globalThis as unknown as { __savedClipboard?: Electron.ClipboardItem[] }
    if (state.__savedClipboard) {
      // write([]) не очищает clipboard; snapshot только с macOS findtext тоже
      // не заменяет system clipboard. Удаляем созданные тестом formats явно.
      clipboard.clear()
      if (state.__savedClipboard.length) await clipboard.write(state.__savedClipboard)
    }
    delete state.__savedClipboard
  })
}
