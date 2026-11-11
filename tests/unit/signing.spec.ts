import { describe, expect, it } from 'vitest'
import { createRequire } from 'node:module'

const require = createRequire(import.meta.url)
const { signingProblems } = require('../../scripts/signing-preflight.mjs') as {
  signingProblems: (platform: string, env?: Record<string, string>) => string[]
}
const profile = require('../../electron-builder.signed.cjs')

describe('signed-профиль', () => {
  it('qualifier preflight совместим с findIdentity установленного app-builder-lib без сертификата', async () => {
    const qualifier = 'Example Company (TESTTEAM01)'
    const env = {
      CSC_LINK: 'fixture.p12',
      CSC_KEY_PASSWORD: 'fixture',
      CSC_NAME: qualifier,
      APPLE_ID: 'fixture',
      APPLE_APP_SPECIFIC_PASSWORD: 'fixture',
      APPLE_TEAM_ID: 'TESTTEAM01'
    }
    expect(signingProblems('mac', env)).toEqual([])
    expect(
      signingProblems('mac', { ...env, CSC_NAME: `Developer ID Application: ${qualifier}` })
    ).not.toEqual([])
    const signing = require('app-builder-lib/out/codeSign/macCodeSign.js')
    const previous = signing.findIdentityRawResult
    try {
      signing.findIdentityRawResult = Promise.resolve([
        `${'A'.repeat(40)} "Developer ID Application: ${qualifier}"`
      ])
      const identity = await signing.findIdentity('Developer ID Application', qualifier)
      expect(identity.name).toBe(`Developer ID Application: ${qualifier}`)
    } finally {
      signing.findIdentityRawResult = previous
    }
  })
  it('не наследует ad-hoc или отключённую Windows signing', () => {
    expect(profile.mac.identity).not.toBe('-')
    expect(profile.mac.hardenedRuntime).toBe(true)
    expect(profile.mac.notarize).toBe(true)
    expect(profile.win.signAndEditExecutable).toBe(true)
    expect(profile.forceCodeSigning).toBe(true)
  })
  it('preflight перечисляет только отсутствующие имена, не значения credentials', () => {
    expect(signingProblems('mac', {})).toHaveLength(6)
    expect(signingProblems('win', {})).toHaveLength(2)
    const env = { CSC_LINK: 'private-test-value', CSC_KEY_PASSWORD: 'private-password' }
    expect(signingProblems('win', env)).toEqual([])
    expect(signingProblems('mac', env).join()).not.toContain('private-')
    expect(signingProblems('mac', { ...env, CSC_NAME: '-' }).join()).toContain('ad-hoc')
  })
})
