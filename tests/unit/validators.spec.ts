import { describe, expect, it } from 'vitest'
import {
  clamp,
  validateContent,
  validateDocId,
  validateOpenPath,
  validateRecoveryWrite,
  validateSaveAsRequest,
  validateSaveRequest,
  validateSettingsPatch,
  validateSuggestedName,
  validateSvg
} from '@shared/validators'
import { createHash } from 'node:crypto'

const DOC_ID = '123e4567-e89b-42d3-a456-426614174000'
const HASH = createHash('sha256').update('x').digest('hex')

describe('validators', () => {
  it('validates uuid docId', () => {
    expect(validateDocId(DOC_ID).ok).toBe(true)
    expect(validateDocId('not-a-uuid').ok).toBe(false)
    expect(validateDocId(42).ok).toBe(false)
  })

  it('rejects too long content', () => {
    expect(validateContent('abc').ok).toBe(true)
    expect(validateContent('a'.repeat(11), 10).ok).toBe(false)
    expect(validateContent(123).ok).toBe(false)
  })

  it('validates absolute paths and extensions per platform', () => {
    expect(validateOpenPath('/home/user/diagram.mmd', 'linux').ok).toBe(true)
    expect(validateOpenPath('/home/user/diagram.mermaid', 'darwin').ok).toBe(true)
    expect(validateOpenPath('/home/user/diagram.md', 'darwin').ok).toBe(false)
    expect(validateOpenPath('/home/user/diagram.txt', 'darwin').ok).toBe(false)
    expect(validateOpenPath('diagram.mmd', 'darwin').ok).toBe(false)
    expect(validateOpenPath('C:\\work\\diagram.mmd', 'win32').ok).toBe(true)
    expect(validateOpenPath('C:\\work\\diagram.mmd', 'linux').ok).toBe(false)
    expect(validateOpenPath('/tmp/a\u0000.mmd', 'linux').ok).toBe(false)
    expect(validateOpenPath('//server/share/a.mmd', 'linux').ok).toBe(true)
  })

  it('validates suggested file names', () => {
    expect(validateSuggestedName('diagram.svg').ok).toBe(true)
    expect(validateSuggestedName('a/b.svg').ok).toBe(false)
    expect(validateSuggestedName('..').ok).toBe(false)
    expect(validateSuggestedName('x'.repeat(200)).ok).toBe(false)
  })

  it('validates save requests', () => {
    const base = {
      docId: DOC_ID,
      content: 'flowchart TD\n A-->B',
      eol: 'lf',
      bom: false,
      expectedHash: HASH,
      expectedMtimeMs: 1000
    }
    expect(validateSaveRequest(base).ok).toBe(true)
    expect(validateSaveRequest({ ...base, eol: 'cr' }).ok).toBe(false)
    expect(validateSaveRequest({ ...base, expectedHash: 'zzz' }).ok).toBe(false)
    expect(validateSaveRequest({ ...base, force: 'yes' }).ok).toBe(false)
    expect(validateSaveRequest({ ...base, docId: 'bad' }).ok).toBe(false)
  })

  it.each([undefined, 'mermaid', 'markdown', 'future', null])(
    'live Save/SaveAs/recovery принимают только Mermaid: format=%s',
    (format) => {
      const request = {
        docId: DOC_ID,
        content: 'flowchart LR',
        eol: 'lf',
        bom: false,
        expectedHash: HASH,
        expectedMtimeMs: 1000,
        path: '/diagram.mmd',
        baseHash: HASH,
        mtimeMs: 1000,
        format
      }
      const supported = format === undefined || format === 'mermaid'
      expect(validateSaveRequest(request).ok).toBe(supported)
      expect(validateSaveAsRequest(request).ok).toBe(supported)
      expect(validateRecoveryWrite(request).ok).toBe(supported)
      expect(validateRecoveryWrite({ ...request, path: '/legacy.Md' }).ok).toBe(false)
    }
  )

  it('validates SVG', () => {
    expect(validateSvg('<svg xmlns="http://www.w3.org/2000/svg"></svg>').ok).toBe(true)
    expect(validateSvg('<?xml version="1.0"?><svg></svg>').ok).toBe(true)
    expect(validateSvg('<html></html>').ok).toBe(false)
    expect(validateSvg('<!DOCTYPE svg [<!ENTITY x "y">]><svg/>').ok).toBe(false)
  })

  it('validates settings patch and clamps ranges', () => {
    const parsed = validateSettingsPatch({
      ui: { theme: 'dark', splitRatio: 0.99, previewZoom: 100 },
      export: { pngScale: 3, pngBackground: 'white' },
      unknown: 'ignored'
    })
    expect(parsed.ok).toBe(true)
    if (parsed.ok) {
      expect(parsed.value.ui?.splitRatio).toBe(0.85)
      expect(parsed.value.ui?.previewZoom).toBe(8)
      expect(parsed.value).not.toHaveProperty('export')
    }
    expect(validateSettingsPatch({ ui: { theme: 'sepia' } }).ok).toBe(false)
    expect(validateSettingsPatch({ export: { pngScale: 4 } })).toEqual({ ok: true, value: {} })
    expect(validateSettingsPatch({ ui: { splitRatio: 'x' } }).ok).toBe(false)
  })

  it('clamps values', () => {
    expect(clamp(5, 0, 1)).toBe(1)
    expect(clamp(-1, 0, 1)).toBe(0)
  })
})
