import { ipcMain } from 'electron'
import type { AppContext } from './context'

export function trustedIpc(ctx: AppContext): Pick<typeof ipcMain, 'handle'> {
  return {
    handle: (channel, handler) =>
      ipcMain.handle(channel, (event, ...args: unknown[]) => {
        const contents = ctx.getWindow()?.webContents
        if (!contents || event.sender !== contents || event.senderFrame !== contents.mainFrame)
          throw new Error('Untrusted IPC sender')
        return handler(event, ...args)
      })
  }
}
