import { MAX_PNG_SIDE } from '@shared/constants'
import type { PngBackground } from '@shared/ipc'

export interface PreparedSvg {
  svg: string
  width: number
  height: number
}

export type PrepareResult = { ok: true; value: PreparedSvg } | { ok: false; reason: string }

const THEME_BACKGROUND: Record<'light' | 'dark', string> = {
  light: '#ffffff',
  dark: '#0f172a'
}

export function backgroundFor(mode: PngBackground, theme: 'light' | 'dark'): string | null {
  if (mode === 'transparent') return null
  if (mode === 'white') return '#ffffff'
  return THEME_BACKGROUND[theme]
}

/**
 * Готовит SVG к экспорту: убирает max-width/width:100%, фиксирует размеры по viewBox,
 * при необходимости добавляет фон (спецификация §10.2).
 */
export function prepareSvgForExport(
  rawSvg: string,
  width: number,
  height: number,
  background: string | null
): PrepareResult {
  if (!rawSvg.trim()) return { ok: false, reason: 'Пустой SVG' }
  let doc: Document
  try {
    doc = new DOMParser().parseFromString(rawSvg, 'image/svg+xml')
  } catch {
    return { ok: false, reason: 'Не удалось разобрать SVG' }
  }
  if (doc.querySelector('parsererror')) return { ok: false, reason: 'Не удалось разобрать SVG' }
  const root = doc.documentElement
  if (!root || root.localName.toLowerCase() !== 'svg') {
    return { ok: false, reason: 'SVG не содержит корневого элемента' }
  }

  const viewBox = (root.getAttribute('viewBox') ?? '').split(/[\s,]+/).map(Number)
  const hasViewBox = viewBox.length === 4 && viewBox.every((value) => Number.isFinite(value))
  const finalWidth = width > 0 ? width : hasViewBox ? (viewBox[2] as number) : 800
  const finalHeight = height > 0 ? height : hasViewBox ? (viewBox[3] as number) : 600

  root.setAttribute('width', String(Math.max(1, Math.ceil(finalWidth))))
  root.setAttribute('height', String(Math.max(1, Math.ceil(finalHeight))))

  const style = root.getAttribute('style')
  if (style) {
    const cleaned = style
      .replace(/max-width\s*:[^;]*;?/gi, '')
      .replace(/width\s*:\s*100%\s*;?/gi, '')
      .trim()
    if (cleaned) root.setAttribute('style', cleaned)
    else root.removeAttribute('style')
  }
  if (!root.getAttribute('xmlns')) root.setAttribute('xmlns', 'http://www.w3.org/2000/svg')

  if (background) {
    const rect = doc.createElementNS('http://www.w3.org/2000/svg', 'rect')
    if (hasViewBox) {
      rect.setAttribute('x', String(viewBox[0]))
      rect.setAttribute('y', String(viewBox[1]))
    } else {
      rect.setAttribute('x', '0')
      rect.setAttribute('y', '0')
    }
    rect.setAttribute('width', String(finalWidth))
    rect.setAttribute('height', String(finalHeight))
    rect.setAttribute('fill', background)
    root.insertBefore(rect, root.firstChild)
  }

  return {
    ok: true,
    value: {
      svg: new XMLSerializer().serializeToString(root),
      width: finalWidth,
      height: finalHeight
    }
  }
}

export function effectiveScale(
  width: number,
  height: number,
  requested: number
): { scale: number; limited: boolean } {
  const maxSide = Math.max(width, height)
  if (maxSide <= 0) return { scale: requested, limited: false }
  const maxAllowed = MAX_PNG_SIDE / maxSide
  if (requested <= maxAllowed) return { scale: requested, limited: false }
  return { scale: Math.max(0.05, maxAllowed), limited: true }
}

export function exportFileName(documentName: string, extension: 'svg' | 'png'): string {
  const withoutExt = documentName.replace(/\.(mmd|mermaid)$/i, '').trim()
  const base = withoutExt.length > 0 ? withoutExt : 'diagram'
  return `${base}.${extension}`
}
