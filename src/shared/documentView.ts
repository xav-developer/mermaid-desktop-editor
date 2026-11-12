import { MAX_FILE_BYTES } from './constants'
import type { BlockViewState } from './ipc'

// Минимальный закрытый fence: ```mermaid\n``` (14 bytes), между fences нужен EOL.
export const MAX_MARKDOWN_BLOCKS = Math.floor((MAX_FILE_BYTES + 1) / 15)

export function defaultBlockView(): BlockViewState {
  return {
    cursor: { line: 1, column: 1 },
    scroll: { top: 0, left: 0 },
    preview: { mode: 'fit', zoom: 1, x: 0, y: 0 }
  }
}

export function copyBlockView(view: BlockViewState): BlockViewState {
  return { cursor: { ...view.cursor }, scroll: { ...view.scroll }, preview: { ...view.preview } }
}

export function isDefaultBlockView(view: BlockViewState): boolean {
  return (
    view.cursor.line === 1 &&
    view.cursor.column === 1 &&
    view.scroll.top === 0 &&
    view.scroll.left === 0 &&
    view.preview.mode === 'fit'
  )
}
