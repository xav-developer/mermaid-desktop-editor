export interface DiffHunk {
  localStart: number
  localEnd: number
  diskStart: number
  diskEnd: number
  local: string
  disk: string
}

/** Ограничения применяются до split, поиска anchors и формирования суммарного вывода. */
export function multiLineDiff(local: string, disk: string): { hunks: DiffHunk[]; truncated: boolean } {
  const maxInput = 1_000_000
  let truncated = local.length > maxInput || disk.length > maxInput
  const a = local.slice(0, maxInput).split('\n'),
    b = disk.slice(0, maxInput).split('\n')
  const hunks: DiffHunk[] = []
  let i = 0,
    j = 0,
    steps = 0,
    budget = 40_000,
    lines = 200
  while (i < a.length || j < b.length) {
    if (++steps > 250_000 || hunks.length >= 50 || budget <= 0 || lines <= 0) {
      truncated = true
      break
    }
    if (i < a.length && j < b.length && a[i] === b[j]) {
      i++
      j++
      continue
    }
    const ai = i,
      bj = j
    let found = false
    for (let distance = 1; distance <= 80 && !found && steps < 250_000; distance++) {
      for (let da = 0; da <= distance; da++) {
        steps++
        const db = distance - da
        if (i + da < a.length && j + db < b.length && a[i + da] === b[j + db]) {
          i += da
          j += db
          found = true
          break
        }
      }
    }
    if (!found) {
      i = a.length
      j = b.length
      truncated = true
    }
    const take = (source: string[], from: number, to: number): string => {
      const count = Math.min(to - from, lines)
      const value = source.slice(from, from + count).join('\n')
      const result = value.slice(0, budget)
      if (count < to - from || result.length < value.length) truncated = true
      lines -= count
      budget -= result.length
      return result
    }
    hunks.push({
      localStart: ai + 1,
      localEnd: i,
      diskStart: bj + 1,
      diskEnd: j,
      local: take(a, ai, i),
      disk: take(b, bj, j)
    })
  }
  return { hunks, truncated }
}
