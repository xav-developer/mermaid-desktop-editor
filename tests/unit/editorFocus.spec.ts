// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEditor, type EditorHandle } from '../../src/renderer/src/editor/createEditor'

let editor: EditorHandle | undefined
afterEach(() => {
  editor?.view.destroy()
  editor = undefined
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

function setup() {
  const onChange = vi.fn(),
    onCursor = vi.fn()
  const parent = document.createElement('div')
  document.body.append(parent)
  const handle = createEditor({
    parent,
    theme: 'light',
    initialDoc: 'flowchart TD\n A-->B',
    onChange,
    onCursor
  })
  editor = handle
  return { handle, onChange, onCursor }
}

describe('native focus редактора', () => {
  it('синхронизирует текущий state без autofocus, рекурсии и изменения документа', () => {
    const { handle, onChange } = setup(),
      view = handle.view
    const focus = vi.spyOn(view, 'focus')
    const propagated = vi.fn()
    document.body.addEventListener('focus', propagated, { capture: true, once: true })
    handle.setState(handle.createState('новый документ').update({ selection: { anchor: 3, head: 8 } }).state)
    expect(document.activeElement).not.toBe(view.contentDOM)
    expect(focus).not.toHaveBeenCalled()
    const before = view.state
    view.contentDOM.focus()
    expect(focus).toHaveBeenCalledOnce()
    expect(propagated).toHaveBeenCalledOnce()
    expect(propagated.mock.calls[0]![0].defaultPrevented).toBe(false)
    expect(view.state).toBe(before)
    const selection = document.getSelection()!
    expect(view.posAtDOM(selection.anchorNode!, selection.anchorOffset)).toBe(3)
    expect(view.posAtDOM(selection.focusNode!, selection.focusOffset)).toBe(8)
    expect(onChange).not.toHaveBeenCalled()
    view.contentDOM.focus()
    expect(focus).toHaveBeenCalledOnce()
  })

  it('возврат из поиска использует новую selection, не сохранённую при первом focus', () => {
    const { handle, onChange } = setup(),
      view = handle.view
    view.contentDOM.focus()
    handle.openSearch()
    const input = view.dom.querySelector<HTMLInputElement>('input[name="search"]')!
    input.focus()
    expect(document.activeElement).toBe(input)
    const focus = vi.spyOn(view, 'focus')
    view.dispatch({ selection: { anchor: 7 } })
    expect(document.activeElement).toBe(input)
    const inactiveFocus = new FocusEvent('focus', { cancelable: true })
    view.contentDOM.dispatchEvent(inactiveFocus)
    expect(inactiveFocus.defaultPrevented).toBe(false)
    expect(focus).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(input)
    view.contentDOM.focus()
    expect(focus).toHaveBeenCalledOnce()
    expect(view.state.selection.main.head).toBe(7)
    const selection = document.getSelection()!
    expect(view.posAtDOM(selection.focusNode!, selection.focusOffset)).toBe(7)
    expect(onChange).not.toHaveBeenCalled()
  })

  it('не перехватывает synthetic composition events (не проверка native IME)', () => {
    const { handle, onChange } = setup(),
      view = handle.view
    view.contentDOM.focus()
    const focus = vi.spyOn(view, 'focus')
    const before = view.state
    for (const type of ['compositionstart', 'compositionupdate', 'compositionend']) {
      const event = new CompositionEvent(type, { bubbles: true, cancelable: true, data: 'あ' })
      const observed = vi.fn()
      view.dom.addEventListener(type, observed, { once: true })
      view.contentDOM.dispatchEvent(event)
      expect(observed).toHaveBeenCalledOnce()
      expect(event.defaultPrevented).toBe(false)
    }
    expect(focus).not.toHaveBeenCalled()
    expect(view.state).toBe(before)
    expect(onChange).not.toHaveBeenCalled()
  })
})
