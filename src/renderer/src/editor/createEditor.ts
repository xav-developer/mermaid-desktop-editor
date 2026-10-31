import { Compartment, EditorState, Transaction, type Extension } from '@codemirror/state'
import {
  EditorView,
  drawSelection,
  dropCursor,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
  placeholder
} from '@codemirror/view'
import { defaultKeymap, history, historyKeymap, indentWithTab, redo, undo } from '@codemirror/commands'
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { bracketMatching, indentOnInput, indentUnit } from '@codemirror/language'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  type CompletionContext,
  type CompletionResult
} from '@codemirror/autocomplete'
import type { ResolvedTheme } from '@shared/ipc'
import { MERMAID_COMPLETION_WORDS, mermaidStreamLanguage } from './mermaidLanguage'
import { editorTheme } from './editorTheme'

function mermaidCompletions(context: CompletionContext): CompletionResult | null {
  const word = context.matchBefore(/[A-Za-z][A-Za-z0-9-]*/)
  if (!word || (word.from === word.to && !context.explicit)) return null
  const options = MERMAID_COMPLETION_WORDS.map((label) => ({ label, type: 'keyword' as const }))
  return { from: word.from, options, validFor: /^[A-Za-z0-9-]*$/ }
}

export interface EditorOptions {
  parent: HTMLElement
  theme: ResolvedTheme
  initialDoc: string
  onChange: (content: string) => void
  onCursor: (line: number, column: number) => void
}

export interface EditorHandle {
  view: EditorView
  createState: (doc: string) => EditorState
  getState: () => EditorState
  setState: (state: EditorState) => void
  setTheme: (theme: ResolvedTheme) => void
  applyThemeToState: (state: EditorState, theme: ResolvedTheme) => EditorState
  focus: () => void
  undo: () => void
  redo: () => void
  openSearch: () => void
  openReplace: () => void
  selectAll: () => void
  getCursor: () => { line: number; column: number }
  setContent: (content: string, reset?: boolean) => void
}

export function createEditor(options: EditorOptions): EditorHandle {
  const themeCompartment = new Compartment()
  let currentTheme = options.theme

  const baseExtensions = (): Extension[] => [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ override: [mermaidCompletions] }),
    highlightActiveLine(),
    highlightSelectionMatches(),
    search({ top: true }),
    EditorView.lineWrapping,
    EditorState.tabSize.of(2),
    indentUnit.of('  '),
    mermaidStreamLanguage,
    placeholder('Введите Mermaid-код…'),
    themeCompartment.of(editorTheme(currentTheme)),
    keymap.of([
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...completionKeymap,
      indentWithTab
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) options.onChange(update.state.doc.toString())
      if (update.docChanged || update.selectionSet) {
        const head = update.state.selection.main.head
        const line = update.state.doc.lineAt(head)
        options.onCursor(line.number, head - line.from + 1)
      }
    })
  ]

  const createState = (doc: string): EditorState => EditorState.create({ doc, extensions: baseExtensions() })

  const view = new EditorView({
    state: createState(options.initialDoc),
    parent: options.parent
  })

  return {
    view,
    createState,
    getState: () => view.state,
    setState: (state) => view.setState(state),
    setTheme: (theme) => {
      currentTheme = theme
      view.dispatch({ effects: themeCompartment.reconfigure(editorTheme(theme)) })
    },
    applyThemeToState: (state, theme) =>
      state.update({ effects: themeCompartment.reconfigure(editorTheme(theme)) }).state,
    focus: () => view.focus(),
    undo: () => {
      undo(view)
    },
    redo: () => {
      redo(view)
    },
    openSearch: () => openSearchPanel(view),
    openReplace: () => openSearchPanel(view),
    selectAll: () => {
      view.dispatch({ selection: { anchor: 0, head: view.state.doc.length } })
      view.focus()
    },
    getCursor: () => {
      const head = view.state.selection.main.head
      const line = view.state.doc.lineAt(head)
      return { line: line.number, column: head - line.from + 1 }
    },
    setContent: (content, reset = false) => {
      if (view.state.doc.toString() === content) return
      if (reset) {
        view.setState(createState(content))
        return
      }
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: content },
        annotations: Transaction.addToHistory.of(false)
      })
    }
  }
}
