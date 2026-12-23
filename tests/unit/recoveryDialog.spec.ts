// @vitest-environment jsdom
import { mount } from '@vue/test-utils'
import { nextTick } from 'vue'
import { expect, it } from 'vitest'
import RecoveryDialog from '@renderer/components/RecoveryDialog.vue'

const entries = ['a', 'b', 'c'].map((docId) => ({
  docId,
  path: null,
  displayName: docId,
  savedAt: 0,
  size: 1
}))

it.each(['restore', 'discard'])('%s: не возвращает фокус, уже перенесённый до ответа IPC', async (action) => {
  const wrapper = mount(RecoveryDialog, { props: { entries }, attachTo: document.body })
  try {
    const [first, second] = wrapper.findAll('li')
    const button = first!.get(action === 'restore' ? 'button:first-child' : 'button:last-child')
    ;(button.element as HTMLButtonElement).focus()
    await button.trigger('click')
    expect(wrapper.emitted(action)).toEqual([[entries[0]]])
    const target = second!.get('button:last-child').element as HTMLButtonElement
    target.focus()
    await wrapper.setProps({ entries: entries.slice(1) })
    await nextTick()
    expect(document.activeElement).toBe(target)
  } finally {
    wrapper.unmount()
  }
})

it('после удаления нижней строки выбирает доступное действие предыдущей или закрытие пустого диалога', async () => {
  const legacy = { ...entries[0]!, restorable: false }
  const wrapper = mount(RecoveryDialog, {
    props: { entries: [legacy, entries[1]!] },
    attachTo: document.body
  })
  try {
    const remove = wrapper.get('li:last-child button:last-child').element as HTMLButtonElement
    remove.focus()
    await wrapper.setProps({ entries: [legacy] })
    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('li button:last-child').element)
    await wrapper.setProps({ entries: [] })
    await nextTick()
    expect(document.activeElement).toBe(wrapper.get('.dialog__close').element)
  } finally {
    wrapper.unmount()
  }
})
