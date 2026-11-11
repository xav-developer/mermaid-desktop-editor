/** Линейный diff одного изменённого диапазона; вывод ограничен независимо от размера входа. */
export function lineDiff(
  local: string,
  disk: string,
  limit = 100
): { prefix: number; suffix: number; local: string; disk: string; truncated: boolean } {
  const a = local.split('\n')
  const b = disk.split('\n')
  let prefix = 0
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++
  let suffix = 0
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  )
    suffix++
  const part = (lines: string[]): string =>
    lines
      .slice(prefix, Math.min(lines.length - suffix, prefix + limit))
      .join('\n')
      .slice(0, 20000)
  return {
    prefix,
    suffix,
    local: part(a),
    disk: part(b),
    truncated:
      a.length - prefix - suffix > limit ||
      b.length - prefix - suffix > limit ||
      part(a).length === 20000 ||
      part(b).length === 20000
  }
}
