import { contextBridge, ipcRenderer } from 'electron'
import type { RenderRequest, RenderOutcome } from '@shared/render'

contextBridge.exposeInMainWorld('renderHost', {
  listen: (callback: (request: RenderRequest) => void) => {
    ipcRenderer.on('render:work', (_event, request: RenderRequest) => callback(request))
  },
  result: (id: number, outcome: RenderOutcome) => ipcRenderer.send('render:result', { id, outcome })
})
