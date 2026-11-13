// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { exportFileName, prepareSvgForExport } from '@renderer/export/ExportService'

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="-5 -10 200 100" style="max-width: 200px;"><g/></svg>'

describe('export helpers', () => {
  it('fixes dimensions and strips max-width', () => {
    const prepared = prepareSvgForExport(SVG, 200, 100)
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    expect(prepared.value.width).toBe(200)
    expect(prepared.value.height).toBe(100)
    expect(prepared.value.svg).toContain('width="200"')
    expect(prepared.value.svg).toContain('height="100"')
    expect(prepared.value.svg).not.toContain('max-width')
  })

  it('falls back to viewBox dimensions', () => {
    const prepared = prepareSvgForExport(SVG, 0, 0)
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    expect(prepared.value.width).toBe(200)
    expect(prepared.value.height).toBe(100)
  })

  it('builds export file names', () => {
    expect(exportFileName('diagram.mmd', 'svg')).toBe('diagram.svg')
    expect(exportFileName('Без имени-1', 'svg')).toBe('Без имени-1.svg')
    expect(exportFileName('', 'svg')).toBe('diagram.svg')
  })
})
