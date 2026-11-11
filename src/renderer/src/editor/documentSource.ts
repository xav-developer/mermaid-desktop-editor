import { blockSource, mermaidBlocks } from '@shared/markdown'
import type { DocumentTab } from '../stores/documentStore'

export function documentSource(tab: DocumentTab): string {
  return tab.format === 'markdown'
    ? blockSource(tab.content, mermaidBlocks(tab.content)[tab.selectedBlock])
    : tab.content
}
