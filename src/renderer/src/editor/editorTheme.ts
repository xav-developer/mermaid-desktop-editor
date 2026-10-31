import { EditorView } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'
import { oneDark } from '@codemirror/theme-one-dark'
import type { ResolvedTheme } from '@shared/ipc'

const lightHighlight = HighlightStyle.define([
  { tag: tags.typeName, color: '#7c3aed', fontWeight: '600' },
  { tag: tags.keyword, color: '#2563eb', fontWeight: '600' },
  { tag: tags.controlKeyword, color: '#0f766e' },
  { tag: tags.lineComment, color: '#94a3b8', fontStyle: 'italic' },
  { tag: tags.string, color: '#b45309' },
  { tag: tags.number, color: '#be123c' },
  { tag: tags.operator, color: '#475569', fontWeight: '600' },
  { tag: tags.variableName, color: '#0f172a' },
  { tag: tags.propertyName, color: '#7e22ce' },
  { tag: tags.meta, color: '#64748b' },
  { tag: tags.punctuation, color: '#64748b' },
  { tag: tags.invalid, color: '#dc2626' }
])

const lightTheme = EditorView.theme(
  {
    '&': {
      color: '#0f172a',
      backgroundColor: '#ffffff',
      height: '100%'
    },
    '.cm-content': { caretColor: '#0f172a', padding: '8px 0' },
    '.cm-cursor, .cm-dropCursor': { borderLeftColor: '#0f172a' },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: '#dbeafe'
    },
    '.cm-gutters': {
      backgroundColor: '#f8fafc',
      color: '#94a3b8',
      border: 'none',
      borderRight: '1px solid #e2e8f0'
    },
    '.cm-activeLineGutter': { backgroundColor: '#f1f5f9', color: '#475569' },
    '.cm-activeLine': { backgroundColor: '#f8fafc' },
    '.cm-selectionMatch': { backgroundColor: '#e0f2fe' },
    '.cm-searchMatch': { backgroundColor: '#fef08a' },
    '.cm-searchMatch.cm-searchMatch-selected': { backgroundColor: '#fde047' },
    '.cm-panels': { backgroundColor: '#f8fafc', color: '#0f172a' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid #e2e8f0' },
    '.cm-panel input, .cm-panel button': { fontSize: '12px' },
    '.cm-tooltip': { border: '1px solid #e2e8f0', backgroundColor: '#ffffff' }
  },
  { dark: false }
)

const darkTheme = EditorView.theme(
  {
    '&': { height: '100%' },
    '.cm-content': { padding: '8px 0' },
    '.cm-gutters': { border: 'none', borderRight: '1px solid #2b2b33' },
    '.cm-panels': { backgroundColor: '#1c1c22' },
    '.cm-panels.cm-panels-top': { borderBottom: '1px solid #2b2b33' },
    '.cm-panel input, .cm-panel button': { fontSize: '12px' }
  },
  { dark: true }
)

export function editorTheme(theme: ResolvedTheme): ReturnType<typeof EditorView.theme>[] {
  if (theme === 'dark') return [oneDark, darkTheme]
  return [lightTheme, syntaxHighlighting(lightHighlight)]
}
