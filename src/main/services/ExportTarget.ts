import { createReadStream, promises as fs } from 'node:fs'
import { createHash, randomUUID } from 'node:crypto'
import path from 'node:path'
import { t } from '@shared/i18n'
import { AppError } from '@shared/errors'
import type { AppContext } from '../ipc/context'

async function version(target: string): Promise<string | null> {
  try {
    const stat = await fs.stat(target)
    if (!stat.isFile()) throw new Error(t('targetBusy'))
    const hash = createHash('sha256')
    for await (const chunk of createReadStream(target)) hash.update(chunk)
    return `${stat.dev}:${stat.ino}:${stat.size}:${stat.mtimeMs}:${stat.ctimeMs}:${hash.digest('hex')}`
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
    throw error
  }
}

async function canonical(target: string): Promise<string> {
  try {
    return await fs.realpath(target)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
    return path.join(await fs.realpath(path.dirname(target)), path.basename(target))
  }
}

async function rejectSource(ctx: AppContext, target: string): Promise<void> {
  const targetStat = await fs.stat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return null
    throw error
  })
  for (const record of ctx.registry.all()) {
    if (!record.path) continue
    if (record.path === target) throw new Error(t('targetBusy'))
    if (targetStat) {
      const source = await fs.stat(record.path).catch(() => null)
      if (source && source.dev === targetStat.dev && source.ino === targetStat.ino)
        throw new Error(t('targetBusy'))
    }
  }
}

/** Резервация действует внутри приложения; внешняя запись между проверкой и rename не является CAS. */
export async function writeExport(
  ctx: AppContext,
  finalPath: string,
  produce: () => Promise<Buffer>,
  policy?: 'skip' | 'overwrite',
  beforeCommit?: () => void
): Promise<{ size: number; skipped?: boolean } | null> {
  const win = ctx.getWindow()
  const owner = win?.webContents
  if (!ctx.canMutate(owner)) return null
  let finishMutation: (() => void) | undefined
  const target = await canonical(finalPath)
  if (path.extname(target).toLowerCase() === '.md') throw new AppError('EXPORT_WRITE_FAILED')
  await rejectSource(ctx, target)
  const identity = await fs.stat(target).catch((error: NodeJS.ErrnoException) => {
    if (error.code === 'ENOENT') return undefined
    throw error
  })
  const release = ctx.registry.reserve(target, `export:${randomUUID()}`, identity)
  if (!release) throw new Error(t('targetBusy'))
  try {
    const shown = await version(target)
    if (!ctx.canMutate(owner)) return null
    if (shown !== null && policy === 'skip') return { size: 0, skipped: true }
    if ((!policy || shown !== null) && !(await ctx.dialogs.confirmExport(win, finalPath, shown !== null)))
      return null
    const bytes = await produce()
    await rejectSource(ctx, target)
    if ((await canonical(finalPath)) !== target || (await version(target)) !== shown)
      throw new Error(t('targetBusy'))
    beforeCommit?.()
    if (!ctx.canMutate(owner)) return null
    finishMutation = ctx.beginMutation(owner)
    return await ctx.files.writeBinaryAtomic(target, bytes)
  } finally {
    release()
    finishMutation?.()
  }
}
