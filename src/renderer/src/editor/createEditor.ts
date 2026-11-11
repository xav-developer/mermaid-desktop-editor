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
import { mermaidStreamLanguage } from './mermaidLanguage'
import { completionWords } from './completionContext'
import { editorTheme } from './editorTheme'
import { t, language } from '../i18n'
import { CODEMIRROR_RU } from './phrases'

function mermaidCompletions(context: CompletionContext): CompletionResult | null {
  const result = completionWords(context.state.sliceDoc(0, context.pos), context.explicit)
  if (!result) return null
  return { from: result.from, options: result.words.map((label) => ({ label, type: 'keyword' })) }
}

export interface EditorOptions {
  parent: HTMLElement
  theme: ResolvedTheme
  initialDoc: string
  onChange: (content: string) => void
  onCursor: (line: number, column: number) => void
  acceptChange?: (content: string) => boolean
}

export interface EditorHandle {
  view: EditorView
  createState: (doc: string) => EditorState
  getState: () => EditorState
  setState: (state: EditorState) => void
  setTheme: (theme: ResolvedTheme) => void
  configureUi: (readOnly: boolean) => void
  applyUiToState: (state: EditorState, readOnly: boolean) => EditorState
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
  const uiCompartment = new Compartment()
  const uiExtensions = (readOnly: boolean): Extension[] => [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorState.phrases.of(language.value === 'ru' ? CODEMIRROR_RU : {}),
    placeholder(t('editorPlaceholder'))
  ]
  let currentTheme = options.theme

  const baseExtensions = (): Extension[] => [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    EditorState.transactionFilter.of((transaction) =>
      transaction.docChanged && options.acceptChange && !options.acceptChange(transaction.newDoc.toString())
        ? []
        : transaction
    ),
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
    uiCompartment.of(uiExtensions(false)),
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
    configureUi: (readOnly) => view.dispatch({ effects: uiCompartment.reconfigure(uiExtensions(readOnly)) }),
    applyUiToState: (state, readOnly) =>
      state.update({ effects: uiCompartment.reconfigure(uiExtensions(readOnly)) }).state,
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
