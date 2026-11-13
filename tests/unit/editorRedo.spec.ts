// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createEditor } from '../../src/renderer/src/editor/createEditor'

// В Windows historyKeymap не содержит fallback Ctrl+Shift+Z.
vi.hoisted(() => Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true }))

describe('Ctrl+Shift+Z', () => {
  it.each([false, true])('router handled=%s определяет fallback Redo', (handled) => {
    const undoRouter = vi.fn(() => handled)
    const editor = createEditor({
      parent: document.body,
      theme: 'light',
      initialDoc: '',
      onChange: vi.fn(),
      onCursor: vi.fn(),
      undoRouter
    })
    try {
      editor.view.dispatch({ changes: { from: 0, insert: 'flowchart TD' } })
      editor.undo()
      editor.view.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Z',
          code: 'KeyZ',
          keyCode: 90,
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      )
      expect(undoRouter).toHaveBeenCalledWith(true)
      expect(editor.getState().doc.toString()).toBe(handled ? '' : 'flowchart TD')
    } finally {
      editor.view.destroy()
    }
  })

  it('fallback не обходит allowRedo', () => {
    const editor = createEditor({
      parent: document.body,
      theme: 'light',
      initialDoc: '',
      onChange: vi.fn(),
      onCursor: vi.fn(),
      undoRouter: () => false,
      allowRedo: () => false
    })
    try {
      editor.view.dispatch({ changes: { from: 0, insert: 'недопустимая ветвь' } })
      editor.undo()
      editor.view.contentDOM.dispatchEvent(
        new KeyboardEvent('keydown', {
          key: 'Z',
          code: 'KeyZ',
          keyCode: 90,
          ctrlKey: true,
          shiftKey: true,
          bubbles: true,
          cancelable: true
        })
      )
      expect(editor.getState().doc.toString()).toBe('')
    } finally {
      editor.view.destroy()
    }
  })
})
