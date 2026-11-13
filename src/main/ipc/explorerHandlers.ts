import { promises as fs } from 'node:fs'
import path from 'node:path'
import { IPC } from '@shared/ipc'
import {
  EXPLORER_MIN_WIDTH,
  EXPLORER_MAX_WIDTH,
  EXPLORER_MAX_WATCHERS,
  isExplorerGeneration,
  isExplorerRelativePath,
  type ExplorerExternalResult
} from '@shared/explorer'
import { isRecord, isUuid } from '@shared/validators'
import type { AppContext } from './context'
import { trustedIpc } from './trusted'

export function registerExplorerHandlers(ctx: AppContext): void {
  const ipc = trustedIpc(ctx)
  const owned = (owner: Electron.WebContents) => {
    if (!ctx.canMutate(owner)) throw new Error('Window closed')
    const explorer = ctx.getExplorer()
    if (!explorer) throw new Error('Explorer unavailable')
    return explorer
  }
  ipc.handle(IPC.explorerState, async (event) => {
    const explorer = owned(event.sender)
    await explorer.ready
    owned(event.sender)
    return explorer.snapshot()
  })
  ipc.handle(IPC.explorerChoose, async (event) => {
    const owner = event.sender
    const explorer = owned(owner)
    const intent = explorer.beginIntent()
    const target = await ctx.dialogs.openFolder(ctx.getWindow())
    if (!ctx.canMutate(owner)) return { ok: false, canceled: true }
    return target ? explorer.choose(target, intent) : { ok: false, canceled: true }
  })
  ipc.handle(IPC.explorerPreferences, (event, raw: unknown) => {
    const explorer = owned(event.sender)
    if (!isRecord(raw) || Object.keys(raw).some((key) => key !== 'visible' && key !== 'width'))
      throw new Error('Invalid explorer preferences')
    if (raw.visible !== undefined && typeof raw.visible !== 'boolean') throw new Error('Invalid visibility')
    if (raw.width !== undefined && (typeof raw.width !== 'number' || !Number.isFinite(raw.width)))
      throw new Error('Invalid width')
    return explorer.preferences({
      ...(typeof raw.visible === 'boolean' ? { visible: raw.visible } : {}),
      ...(typeof raw.width === 'number'
        ? {
            width: Math.round(Math.min(EXPLORER_MAX_WIDTH, Math.max(EXPLORER_MIN_WIDTH, raw.width)))
          }
        : {})
    })
  })
  ipc.handle(IPC.explorerSubscribe, (event, raw: unknown) => {
    const explorer = owned(event.sender)
    if (
      !isRecord(raw) ||
      !isExplorerGeneration(raw.generation) ||
      !Array.isArray(raw.paths) ||
      raw.paths.length > EXPLORER_MAX_WATCHERS ||
      !raw.paths.every((item) => isExplorerRelativePath(item, process.platform))
    )
      throw new Error('Invalid explorer subscriptions')
    explorer.setDisplayed(raw.generation, raw.paths)
  })
  ipc.handle(IPC.explorerRead, async (event, raw: unknown) => {
    const explorer = owned(event.sender)
    if (
      !isRecord(raw) ||
      !isExplorerGeneration(raw.generation) ||
      !isExplorerRelativePath(raw.relativePath, process.platform)
    )
      throw new Error('Invalid explorer directory')
    const result = await explorer.read({ generation: raw.generation, relativePath: raw.relativePath })
    owned(event.sender)
    return result
  })
  ipc.handle(IPC.explorerIdentity, (event, docId: unknown) => {
    owned(event.sender)
    if (docId === null) return null
    if (!isUuid(docId)) throw new Error('Invalid document identity')
    return ctx.registry.get(docId)?.path ?? null
  })
  ipc.handle(IPC.explorerExternal, async (event, raw: unknown): Promise<ExplorerExternalResult> => {
    const owner = event.sender
    const explorer = owned(owner)
    if (
      !Array.isArray(raw) ||
      raw.length > 1000 ||
      !raw.every(
        (item): item is string =>
          typeof item === 'string' && item.length <= 4096 && !item.includes('\0') && path.isAbsolute(item)
      )
    )
      throw new Error('Invalid external paths')
    const intent = explorer.beginIntent()
    const result: ExplorerExternalResult = { files: [], ignoredFolders: 0 }
    let firstFolder: string | undefined
    // Исходный порядок не зависит от скорости stat. Файлы проходят прежнюю валидацию doc.openPath.
    for (const target of raw) {
      let directory: boolean
      try {
        directory = (await fs.stat(target)).isDirectory()
      } catch {
        // lstat позволяет сохранить недоступный первый каталог кандидатом, не выбрать второй.
        directory = await fs.lstat(target).then(
          (stat) => stat.isDirectory(),
          () => false
        )
      }
      if (!ctx.canMutate(owner)) return { files: [], ignoredFolders: 0 }
      if (!directory) result.files.push(target)
      else if (firstFolder === undefined) firstFolder = target
      else result.ignoredFolders++
    }
    if (firstFolder !== undefined) result.root = await explorer.choose(firstFolder, intent)
    if (!ctx.canMutate(owner)) return { files: [], ignoredFolders: 0 }
    return result
  })
}
