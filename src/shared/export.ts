import { MAX_PNG_SIDE } from './constants'

export function exportPath(value: string, kind: 'svg' | 'png'): string {
  if (value.toLowerCase().endsWith(`.${kind}`)) return value
  return `${value.replace(/\.(?:svg|png|md|mmd|mermaid)$/i, '')}.${kind}`
}

export interface PngPlan {
  width: number
  height: number
  dipWidth: number
  dipHeight: number
  scale: number
  limited: boolean
}

export function validSourceDimension(value: unknown): value is number {
  return (
    typeof value === 'number' && Number.isFinite(value) && value > 0 && value <= Number.MAX_SAFE_INTEGER / 3
  )
}

/** Предел DIP относится к viewport Chromium, предел px — к записываемому PNG. */
export function pngPlan(width: number, height: number, requested: number, displayScale: number): PngPlan {
  if (![width, height, requested, displayScale].every((n) => Number.isFinite(n) && n > 0))
    throw new Error('Invalid PNG dimensions')
  const limit = Math.min(MAX_PNG_SIDE, Math.floor(12_000 * displayScale))
  const scale = Math.min(requested, limit / Math.max(width, height))
  const targetWidth = Math.max(1, Math.min(limit, Math.round(width * scale)))
  const targetHeight = Math.max(1, Math.min(limit, Math.round(height * scale)))
  return {
    width: targetWidth,
    height: targetHeight,
    dipWidth: Math.max(1, Math.min(12_000, Math.round(targetWidth / displayScale))),
    dipHeight: Math.max(1, Math.min(12_000, Math.round(targetHeight / displayScale))),
    scale,
    limited: scale < requested
  }
}
