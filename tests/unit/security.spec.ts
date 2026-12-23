import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { afterEach, expect, it, vi } from 'vitest'
import type { AuditedSession } from '../../src/main/networkAudit'
import { installSessionSecurity } from '../../src/main/security'
import type { Logger } from '../../src/main/services/Logger'

vi.mock('electron', () => ({ app: { isPackaged: false } }))

afterEach(() => {
  vi.unstubAllEnvs()
})

it('S-8: синтетические события учитываются фильтром и CDP независимо, без сетевого вызова', () => {
  vi.stubEnv('MDE_E2E', '1')
  vi.stubEnv('MDE_E2E_NETWORK_AUDIT', '1')
  const onBeforeRequest = vi.fn()
  const ses = {
    setPermissionRequestHandler: vi.fn(),
    setPermissionCheckHandler: vi.fn(),
    setSpellCheckerEnabled: vi.fn(),
    webRequest: { onBeforeRequest }
  } as unknown as AuditedSession
  const warn = vi.fn()
  installSessionSecurity(ses, {
    isDev: false,
    devServerUrl: undefined,
    logger: { warn } as unknown as Logger
  })

  const url = 'https://example.invalid/measurement'
  const callback = vi.fn()
  onBeforeRequest.mock.calls[0]![0]({ url }, callback)
  expect(callback).toHaveBeenCalledWith({ cancel: true })
  expect(warn).toHaveBeenCalledWith('network.blocked', { scheme: 'https:' })
  const audit = ses.__mdeNetworkAudit!
  expect(audit).toMatchObject({ blocked: 1, filter: { external: 1 }, cdp: { external: 0 } })

  const client = Object.assign(new EventEmitter(), { attach: vi.fn(), sendCommand: async () => ({}) })
  audit.observe({ debugger: client } as unknown as WebContents)
  client.emit('message', {}, 'Network.requestWillBeSent', { request: { url } })
  expect(audit).toEqual({
    filter: { index: 0, render: 0, external: 1 },
    cdp: { index: 0, render: 0, external: 1 },
    blocked: 1,
    failures: 0
  })
  client.emit('detach')
  expect(audit.failures).toBe(1)
})
