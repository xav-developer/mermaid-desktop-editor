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
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab,
  redo,
  undo,
  isolateHistory
} from '@codemirror/commands'
import { historyTokens, historyToken, type HistoryToken } from './historyToken'
import { highlightSelectionMatches, openSearchPanel, search, searchKeymap } from '@codemirror/search'
import { bracketMatching, indentOnInput, indentUnit } from '@codemirror/language'
import {
  autocompletion,
  closeBrackets,
  closeBracketsKeymap,
  completionKeymap,
  snippetCompletion,
  type CompletionContext,
  type CompletionResult
} from '@codemirror/autocomplete'
import type { ResolvedTheme, Settings } from '@shared/ipc'
import { DEFAULT_SETTINGS } from '@shared/settings'
import { mermaidStreamLanguage } from './mermaidLanguage'
import { completionWords, identifierContext } from './completionContext'
import { editorTheme } from './editorTheme'
import { t, language } from '../i18n'
import { CODEMIRROR_RU } from './phrases'

function mermaidCompletions(context: CompletionContext): CompletionResult | null {
  const before = context.state.sliceDoc(0, context.pos)
  const result = completionWords(before, context.explicit)
  const identifiers = identifierContext(before)
  const options = result?.words.map((label) => ({ label, type: 'keyword' })) ?? []
  if (identifiers && (context.explicit || /[\w-]$/.test(before))) {
    const snippets =
      identifiers.type === 'sequenceDiagram'
        ? [
            snippetCompletion('participant ${name}\n${name}->>${other}: ${message}', {
              label: 'participant-message',
              type: 'text'
            })
          ]
        : identifiers.type === 'classDiagram'
          ? [snippetCompletion('class ${Name} {\n  ${member}\n}', { label: 'class-body', type: 'text' })]
          : [snippetCompletion('${from}[${label}] --> ${to}', { label: 'node-link', type: 'text' })]
    return {
      from: identifiers.from,
      options: [
        ...options,
        ...identifiers.identifiers.map((label) => ({ label, type: 'variable' })),
        ...(result ? snippets : [])
      ]
    }
  }
  return result ? { from: result.from, options } : null
}

export interface EditorOptions {
  parent: HTMLElement
  theme: ResolvedTheme
  initialDoc: string
  preferences?: Settings['editor']
  onChange: (content: string) => void
  afterChange?: (before: EditorState, after: EditorState, action: 'undo' | 'redo' | null) => void
  allowRedo?: (token: HistoryToken) => boolean
  undoRouter?: (redo: boolean) => boolean
  onCursor: (line: number, column: number) => void
  acceptChange?: (content: string) => boolean
}

export interface EditorHandle {
  view: EditorView
  createState: (doc: string) => EditorState
  getState: () => EditorState
  setState: (state: EditorState) => void
  isolate: () => void
  setTheme: (theme: ResolvedTheme) => void
  setPreferences: (preferences: Settings['editor']) => void
  applyPreferencesToState: (state: EditorState) => EditorState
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
  const preferencesCompartment = new Compartment()
  let preferences = options.preferences ?? DEFAULT_SETTINGS.editor
  const preferenceExtensions = (): Extension[] => [
    ...(preferences.wrap ? [EditorView.lineWrapping] : []),
    EditorState.tabSize.of(preferences.indent),
    indentUnit.of(' '.repeat(preferences.indent)),
    EditorView.theme({ '&': { fontSize: `${preferences.fontSize}px` } })
  ]
  const uiExtensions = (readOnly: boolean): Extension[] => [
    EditorState.readOnly.of(readOnly),
    EditorView.editable.of(!readOnly),
    EditorState.phrases.of(language.value === 'ru' ? CODEMIRROR_RU : {}),
    placeholder(t('editorPlaceholder'))
  ]
  let currentTheme = options.theme
  let currentReadOnly = false

  const baseExtensions = (): Extension[] => [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    EditorView.domEventHandlers({
      focus: (event, view) => {
        // Native input может прийти до отложенной синхронизации DOM selection в CodeMirror.
        if (event.target === view.contentDOM && view.root.activeElement === view.contentDOM) view.focus()
        return false
      },
      beforeinput: (event) => {
        if (
          (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') &&
          options.undoRouter?.(event.inputType === 'historyRedo')
        ) {
          event.preventDefault()
          return true
        }
        return false
      }
    }),
    history(),
    historyTokens,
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
    preferencesCompartment.of(preferenceExtensions()),
    mermaidStreamLanguage,
    uiCompartment.of(uiExtensions(false)),
    themeCompartment.of(editorTheme(currentTheme)),
    keymap.of([
      {
        key: 'Mod-z',
        run: () => options.undoRouter?.(false) ?? false,
        shift: (view) => options.undoRouter?.(true) || redo(view)
      },
      {
        key: 'Ctrl-y',
        run: (view) => {
          if (!options.undoRouter?.(true)) redo(view)
          // Ctrl+Y принадлежит приложению даже без Redo: macOS иначе выполняет native yank.
          return true
        }
      },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...completionKeymap,
      indentWithTab
    ]),
    EditorView.updateListener.of((update) => {
      if (update.docChanged) {
        options.onChange(update.state.doc.toString())
        options.afterChange?.(
          update.startState,
          update.state,
          update.transactions.some((tr) => tr.isUserEvent('undo'))
            ? 'undo'
            : update.transactions.some((tr) => tr.isUserEvent('redo'))
              ? 'redo'
              : null
        )
      }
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
    dispatchTransactions: (transactions, view) => {
      // Native history использует filter:false. Проверяем переход до view.update,
      // включая commands, keymaps и beforeinput, не полагаясь на transactionFilter.
      if (
        transactions.some(
          (transaction) =>
            transaction.isUserEvent('redo') &&
            options.allowRedo &&
            !options.allowRedo(transaction.state.field(historyToken))
        )
      )
        return
      view.update(transactions)
    },
    parent: options.parent
  })

  return {
    view,
    createState,
    setPreferences: (value) => {
      preferences = value
      view.dispatch({ effects: preferencesCompartment.reconfigure(preferenceExtensions()) })
    },
    applyPreferencesToState: (state) =>
      state.update({ effects: preferencesCompartment.reconfigure(preferenceExtensions()) }).state,
    configureUi: (readOnly) => {
      currentReadOnly = readOnly
      view.dispatch({ effects: uiCompartment.reconfigure(uiExtensions(readOnly)) })
    },
    applyUiToState: (state, readOnly) =>
      state.update({ effects: uiCompartment.reconfigure(uiExtensions(readOnly)) }).state,
    getState: () => view.state,
    setState: (state) =>
      view.setState(
        state.update({
          effects: [
            preferencesCompartment.reconfigure(preferenceExtensions()),
            themeCompartment.reconfigure(editorTheme(currentTheme)),
            uiCompartment.reconfigure(uiExtensions(currentReadOnly))
          ],
          annotations: Transaction.addToHistory.of(false)
        }).state
      ),
    isolate: () =>
      view.dispatch({ annotations: [isolateHistory.of('full'), Transaction.addToHistory.of(false)] }),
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
