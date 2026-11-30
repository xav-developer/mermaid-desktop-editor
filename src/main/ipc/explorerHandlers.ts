import { promises as fs } from 'node:fs'
import path from 'node:path'
import { IPC } from '@shared/ipc'
import {
  EXPLORER_MIN_WIDTH,
  EXPLORER_MAX_WIDTH,
  isExplorerRelativePath,
  type ExplorerDirectoryRequest,
  type ExplorerExternalResult
} from '@shared/explorer'
import { isRecord, isUuid } from '@shared/validators'
import type { AppContext } from './context'
import { trustedIpc } from './trusted'

async function classifyExternal(target: string, canMutate: () => boolean): Promise<boolean | 'timeout'> {
  let timer: ReturnType<typeof setTimeout>
  const timeout = new Promise<'timeout'>((resolve) => {
    timer = setTimeout(() => resolve('timeout'), 15_000)
  })
  try {
    const stat = await Promise.race([
      fs.stat(target).then(
        (value) => value.isDirectory(),
        () => null
      ),
      timeout
    ])
    if (stat !== null || !canMutate()) return stat ?? false
    return await Promise.race([
      fs.lstat(target).then(
        (value) => value.isDirectory(),
        () => false
      ),
      timeout
    ])
  } finally {
    clearTimeout(timer!)
  }
}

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
    return explorer.snapshot()
  })
  ipc.handle(IPC.explorerChoose, async (event) => {
    const owner = event.sender
    const explorer = owned(owner)
    const target = await ctx.dialogs.openFolder(ctx.getWindow())
    if (!ctx.canMutate(owner)) return { ok: false, canceled: true }
    return target ? explorer.choose(target, () => ctx.canMutate(owner)) : { ok: false, canceled: true }
  })
  ipc.handle(IPC.explorerRemove, async (event, rootId: unknown) => {
    const explorer = owned(event.sender)
    if (!isUuid(rootId)) throw new Error('Invalid explorer root')
    owned(event.sender)
    if (!explorer.snapshot().roots.some((root) => root.id === rootId))
      throw new Error('Unknown explorer root')
    return explorer.removeRoot(rootId)
  })
  ipc.handle(IPC.explorerRetry, async (event, rootId: unknown) => {
    const explorer = owned(event.sender)
    if (!isUuid(rootId)) throw new Error('Invalid explorer root')
    owned(event.sender)
    if (!explorer.snapshot().roots.some((root) => root.id === rootId))
      throw new Error('Unknown explorer root')
    return explorer.retry(rootId)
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
  const validDirectory = (value: unknown): value is ExplorerDirectoryRequest =>
    isRecord(value) && isUuid(value.rootId) && isExplorerRelativePath(value.relativePath, process.platform)
  ipc.handle(IPC.explorerSubscribe, async (event, raw: unknown) => {
    const explorer = owned(event.sender)
    if (
      !isRecord(raw) ||
      !Array.isArray(raw.directories) ||
      raw.directories.length > 1000 ||
      !raw.directories.every(validDirectory)
    )
      throw new Error('Invalid explorer subscriptions')
    owned(event.sender)
    explorer.setDisplayed(raw.directories)
  })
  ipc.handle(IPC.explorerRead, async (event, raw: unknown) => {
    const explorer = owned(event.sender)
    if (!validDirectory(raw)) throw new Error('Invalid explorer directory')
    owned(event.sender)
    if (!explorer.snapshot().roots.some((root) => root.id === raw.rootId))
      throw new Error('Unknown explorer root')
    const result = await explorer.read(raw)
    owned(event.sender)
    return result
  })
  ipc.handle(IPC.explorerIdentity, (event, docId: unknown) => {
    owned(event.sender)
    if (docId === null) return null
    if (!isUuid(docId)) throw new Error('Invalid document identity')
    return ctx.registry.get(docId)?.path ?? null
  })
  const validExternalPath = (item: unknown): item is string =>
    typeof item === 'string' && item.length <= 4096 && !item.includes('\0') && path.isAbsolute(item)
  ipc.handle(IPC.explorerClassify, async (event, raw: unknown) => {
    const owner = event.sender
    owned(owner)
    if (!validExternalPath(raw)) throw new Error('Invalid external path')
    const result = await classifyExternal(raw, () => ctx.canMutate(owner))
    owned(owner)
    return result
  })
  ipc.handle(IPC.explorerAddPath, async (event, raw: unknown) => {
    const owner = event.sender
    const explorer = owned(owner)
    if (!validExternalPath(raw)) throw new Error('Invalid external path')
    return explorer.choose(raw, () => ctx.canMutate(owner))
  })
  ipc.handle(IPC.explorerExternal, async (event, raw: unknown): Promise<ExplorerExternalResult> => {
    const owner = event.sender
    const explorer = owned(owner)
    if (!Array.isArray(raw) || raw.length > 1000 || !raw.every(validExternalPath))
      throw new Error('Invalid external paths')
    owned(owner)
    const result: ExplorerExternalResult = { files: [], folders: [], state: explorer.snapshot() }
    // Исходный порядок не зависит от скорости stat. Файлы проходят прежнюю валидацию doc.openPath.
    for (const target of raw) {
      const directory = await classifyExternal(target, () => ctx.canMutate(owner))
      if (!ctx.canMutate(owner)) return { files: [], folders: [], state: explorer.snapshot() }
      if (directory === 'timeout')
        (result.classificationErrors ??= []).push({ path: target, error: 'timeout' })
      else if (!directory) result.files.push(target)
      else
        result.folders.push({
          path: target,
          result: await explorer.choose(target, () => ctx.canMutate(owner))
        })
      if (!ctx.canMutate(owner)) return { files: [], folders: [], state: explorer.snapshot() }
    }
    if (!ctx.canMutate(owner)) return { files: [], folders: [], state: explorer.snapshot() }
    result.state = explorer.snapshot()
    return result
  })
}
