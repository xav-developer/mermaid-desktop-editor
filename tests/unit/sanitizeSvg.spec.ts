// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { hasExternalResources, sanitizeSvg } from '@renderer/mermaid/sanitizeSvg'

function sanitize(svg: string) {
  const result = sanitizeSvg(svg)
  if (!result.ok) throw new Error(result.reason)
  return result.value
}

describe('sanitizeSvg', () => {
  it('removes script elements and event handlers', () => {
    const result = sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><script>alert(1)</script><rect width="10" height="10" onload="alert(2)"/></svg>'
    )
    expect(result.svg).not.toContain('<script')
    expect(result.svg).not.toContain('onload')
  })

  it('removes javascript and external links', () => {
    const result = sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" viewBox="0 0 10 10"><a href="javascript:alert(1)"><text>x</text></a><image href="https://evil.example/x.png"/></svg>'
    )
    expect(result.svg).not.toContain('javascript:')
    expect(result.svg).not.toContain('evil.example')
  })

  it('оставляет только внутренние ссылки и встроенные растровые изображения', () => {
    const result = sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg"><use href="#node"/><image href="data:image/png;base64,AA"/>' +
        '<a href="data:image/png;base64,AA"/><image href="picture.png"/><image href="data:image/svg+xml,svg"/>' +
        '<foreignObject><section xmlns="http://www.w3.org/1999/xhtml"><a href="data:text/plain,link">текст</a></section></foreignObject></svg>'
    )
    expect(result.svg.match(/href="[^"]*"/g)).toEqual(['href="#node"', 'href="data:image/png;base64,AA"'])
    expect(result.svg).toContain('текст')
    expect(hasExternalResources(result.svg)).toBe(false)
    expect(hasExternalResources('<svg><image href="picture.png"/></svg>')).toBe(true)
  })

  it('keeps safe foreignObject content and drops scripts inside it', () => {
    const result = sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 50"><foreignObject width="100" height="50"><div xmlns="http://www.w3.org/1999/xhtml"><script>alert(1)</script><span>Метка</span></div></foreignObject></svg>'
    )
    expect(result.svg).toContain('foreignObject')
    expect(result.svg).toContain('Метка')
    expect(result.svg).not.toContain('<script')
  })

  it('strips @import and external url() from styles', () => {
    const result = sanitize(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><style>@import url("https://evil.example/x.css"); .a{fill:red}</style><rect class="a" width="10" height="10"/></svg>'
    )
    expect(result.svg).not.toContain('@import')
    expect(result.svg).not.toContain('evil.example')
    expect(result.svg).toContain('.a{fill:red}')
  })

  it('computes dimensions from viewBox', () => {
    const result = sanitize('<svg xmlns="http://www.w3.org/2000/svg" viewBox="-10 -20 300 150"><g/></svg>')
    expect(result.width).toBe(300)
    expect(result.height).toBe(150)
  })

  it('rejects entities and malformed svg', () => {
    expect(sanitizeSvg('<!DOCTYPE svg [<!ENTITY x "y">]><svg/>').ok).toBe(false)
    expect(sanitizeSvg('<not-svg/>').ok).toBe(false)
    expect(sanitizeSvg('<svg><g>').ok).toBe(false)
  })

  it('detects external resources', () => {
    expect(hasExternalResources('<svg><image href="https://x/y.png"/></svg>')).toBe(true)
    expect(hasExternalResources('<svg><image href="data:image/png;base64,AA"/></svg>')).toBe(false)
  })
})
