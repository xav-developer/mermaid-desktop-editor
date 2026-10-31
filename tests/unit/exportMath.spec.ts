// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import {
  backgroundFor,
  effectiveScale,
  exportFileName,
  prepareSvgForExport
} from '@renderer/export/ExportService'

const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="-5 -10 200 100" style="max-width: 200px;"><g/></svg>'

describe('export helpers', () => {
  it('fixes dimensions and strips max-width', () => {
    const prepared = prepareSvgForExport(SVG, 200, 100, null)
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    expect(prepared.value.width).toBe(200)
    expect(prepared.value.height).toBe(100)
    expect(prepared.value.svg).toContain('width="200"')
    expect(prepared.value.svg).toContain('height="100"')
    expect(prepared.value.svg).not.toContain('max-width')
  })

  it('adds background rect when requested', () => {
    const prepared = prepareSvgForExport(SVG, 200, 100, '#ffffff')
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    expect(prepared.value.svg).toContain('<rect')
    expect(prepared.value.svg).toContain('fill="#ffffff"')
    expect(prepared.value.svg.indexOf('<rect')).toBeLessThan(prepared.value.svg.indexOf('<g'))
  })

  it('falls back to viewBox dimensions', () => {
    const prepared = prepareSvgForExport(SVG, 0, 0, null)
    expect(prepared.ok).toBe(true)
    if (!prepared.ok) return
    expect(prepared.value.width).toBe(200)
    expect(prepared.value.height).toBe(100)
  })

  it('limits png scale by 16384 px', () => {
    const limited = effectiveScale(10000, 100, 3)
    expect(limited.limited).toBe(true)
    expect(limited.scale).toBeLessThan(3)
    const fine = effectiveScale(100, 100, 2)
    expect(fine.limited).toBe(false)
    expect(fine.scale).toBe(2)
  })

  it('maps backgrounds', () => {
    expect(backgroundFor('transparent', 'dark')).toBeNull()
    expect(backgroundFor('white', 'dark')).toBe('#ffffff')
    expect(backgroundFor('theme', 'dark')).toBe('#0f172a')
  })

  it('builds export file names', () => {
    expect(exportFileName('diagram.mmd', 'svg')).toBe('diagram.svg')
    expect(exportFileName('Без имени-1', 'png')).toBe('Без имени-1.png')
    expect(exportFileName('', 'svg')).toBe('diagram.svg')
  })
})
