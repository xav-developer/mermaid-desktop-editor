export type RenderOutcome =
  | {
      kind: 'ok'
      svg: string
      width: number
      height: number
      diagramType: string | null
      ms: number
      parseMs?: number
    }
  | { kind: 'error'; message: string; line?: number }
  | { kind: 'timeout' }
  | { kind: 'empty' }

export const RENDER_IPC = {
  run: 'render:run',
  cancel: 'render:cancel',
  work: 'render:work',
  result: 'render:result'
} as const
export interface RenderRequest {
  id: number
  code: string
  theme: 'light' | 'dark'
  language: 'ru' | 'en'
  kind: 'preview' | 'export'
}
