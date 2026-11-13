import { registerAppHandlers } from './appHandlers'
import { registerDialogHandlers } from './dialogHandlers'
import { registerDocHandlers } from './docHandlers'
import { registerExportHandlers } from './exportHandlers'
import { registerExportExtras } from './exportExtras'
import type { AppContext } from './context'
import { registerExplorerHandlers } from './explorerHandlers'

export function registerIpcHandlers(ctx: AppContext): () => void {
  registerAppHandlers(ctx)
  registerExplorerHandlers(ctx)
  registerDocHandlers(ctx)
  registerDialogHandlers(ctx)
  registerExportHandlers(ctx)
  return registerExportExtras(ctx)
}
