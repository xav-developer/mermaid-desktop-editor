import { exportPath } from '@shared/export'
import { t } from '../i18n'

export interface PreparedSvg {
  svg: string
  width: number
  height: number
}

export type PrepareResult = { ok: true; value: PreparedSvg } | { ok: false; reason: string }

/**
 * Готовит SVG к экспорту: убирает max-width/width:100%, фиксирует размеры по viewBox,
 * сохраняет полную геометрию независимо от viewport предпросмотра.
 */
export function prepareSvgForExport(rawSvg: string, width: number, height: number): PrepareResult {
  if (!rawSvg.trim()) return { ok: false, reason: t('emptySvg') }
  let doc: Document
  try {
    doc = new DOMParser().parseFromString(rawSvg, 'image/svg+xml')
  } catch {
    return { ok: false, reason: t('parseSvg') }
  }
  if (doc.querySelector('parsererror')) return { ok: false, reason: t('parseSvg') }
  const root = doc.documentElement
  if (!root || root.localName.toLowerCase() !== 'svg') {
    return { ok: false, reason: t('svgRoot') }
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

  return {
    ok: true,
    value: {
      svg: new XMLSerializer().serializeToString(root),
      width: finalWidth,
      height: finalHeight
    }
  }
}

export function exportFileName(documentName: string, extension: 'svg' = 'svg'): string {
  return exportPath(documentName.trim() || 'diagram', extension)
}
