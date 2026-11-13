export function exportPath(value: string, kind: 'svg' = 'svg'): string {
  if (value.toLowerCase().endsWith(`.${kind}`)) return value
  return `${value.replace(/\.(?:svg|png|md|mmd|mermaid)$/i, '')}.${kind}`
}
