import type { DocumentTab } from '../stores/documentStore'

export function documentSource(tab: DocumentTab): string {
  return tab.content
}
