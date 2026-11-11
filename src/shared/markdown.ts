export interface MermaidBlock {
  start: number
  end: number
  line: number
  marker: string
  eol: string
}

/** Только закрытые top-level fences; содержимое других fences не сканируется повторно. */
export function mermaidBlocks(raw: string): MermaidBlock[] {
  const blocks: MermaidBlock[] = []
  let open: { marker: string; mermaid: boolean; start: number; line: number; eol: string } | null = null
  const lines = raw.matchAll(/([^\r\n]*)(\r\n|\n|\r|$)/g)
  let line = 0
  for (const match of lines) {
    if (!match[0]) break
    line++
    const text = match[1] ?? ''
    const offset = match.index
    if (open) {
      const close = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(text)
      if (close?.[1] && close[1][0] === open.marker[0] && close[1].length >= open.marker.length) {
        if (open.mermaid)
          blocks.push({ start: open.start, end: offset, line: open.line, marker: open.marker, eol: open.eol })
        open = null
      }
      continue
    }
    const fence = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(text)
    if (!fence?.[1]) continue
    const info = fence[2]?.trim() ?? ''
    if (fence[1][0] === '`' && info.includes('`')) continue
    open = {
      marker: fence[1],
      mermaid: info.toLowerCase() === 'mermaid',
      start: offset + match[0].length,
      line: line + 1,
      eol: match[2] || '\n'
    }
  }
  return blocks
}

export function blockSource(raw: string, block: MermaidBlock | undefined): string {
  return block ? raw.slice(block.start, block.end).replace(/\r\n|\r/g, '\n') : ''
}

export function replaceBlock(raw: string, block: MermaidBlock, source: string): string | null {
  // Не разрешаем закрыть fence из редактора Mermaid и изменить окружающий Markdown.
  for (const line of source.split('\n')) {
    const fence = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line)
    if (fence?.[1] && fence[1][0] === block.marker[0] && fence[1].length >= block.marker.length) return null
  }
  const body = source.replace(/\r\n|\r/g, '\n').replace(/\n/g, block.eol)
  return (
    raw.slice(0, block.start) +
    body +
    (body && !body.endsWith(block.eol) ? block.eol : '') +
    raw.slice(block.end)
  )
}
