import type { Session, WebContents } from 'electron'
import { APP_ORIGIN } from '@shared/constants'

export type AuditedSession = Session & { __mdeNetworkAudit?: NetworkAudit }

function counters() {
  return { index: 0, render: 0, external: 0 }
}

function count(target: ReturnType<typeof counters>, url: string): void {
  if (url === `${APP_ORIGIN}/index.html`) target.index++
  if (url === `${APP_ORIGIN}/render.html`) target.render++
  if (!url.startsWith(`${APP_ORIGIN}/`) && !/^(about|data|blob|devtools):/i.test(url)) target.external++
}

/** Только Main в E2E: сохраняем числа, а не URL, параметры CDP или содержимое запросов. */
export class NetworkAudit {
  readonly filter = counters()
  readonly cdp = counters()
  blocked = 0
  failures = 0

  beforeRequest(url: string, allowed: boolean): void {
    count(this.filter, url)
    if (!allowed) this.blocked++
  }

  observe(contents: WebContents): void {
    const client = contents.debugger
    const failed = (): void => {
      this.failures++
    }
    try {
      client.attach()
      client.on('detach', failed)
      client.on('message', (_event, method, params) => {
        if (method === 'Network.requestWillBeSent') count(this.cdp, params.request.url)
        if (method === 'Network.webSocketCreated' || method === 'Network.webTransportCreated') {
          this.cdp.external++
        }
      })
      void client.sendCommand('Network.enable').catch(failed)
    } catch {
      failed()
    }
  }
}
