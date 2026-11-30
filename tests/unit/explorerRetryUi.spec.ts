// @vitest-environment jsdom
import { flushPromises, mount } from '@vue/test-utils'
import { expect, it, vi } from 'vitest'
import FileExplorer from '../../src/renderer/src/components/FileExplorer.vue'
import { createExplorerStore } from '../../src/renderer/src/stores/explorerStore'
import type { PreloadApi } from '../../src/preload'
import type { ExplorerState } from '@shared/explorer'

it('retry alias обновляет видимое имя, title и accessible name', async () => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
  const initial: ExplorerState = {
    revision: 1,
    roots: [{ id: 'a', path: '/alias/link', error: 'unavailable' }],
    visible: true,
    width: 240
  }
  const canonical: ExplorerState = {
    ...initial,
    revision: 2,
    roots: [{ id: 'a', path: '/real/docs' }]
  }
  const api: PreloadApi['explorer'] = {
    state: async () => initial,
    read: async (request) => ({ ...request, ok: true, revision: 0, entries: [] }),
    subscribe: async () => {},
    choose: async () => ({ ok: false, canceled: true }),
    remove: async () => ({ ok: true, state: canonical }),
    retry: async () => ({ ok: true, rootId: 'a', state: canonical }),
    preferences: async () => canonical,
    external: async () => ({ files: [], folders: [], state: canonical }),
    classify: async () => false,
    addPath: async () => ({ ok: false, canceled: true }),
    identity: async () => null,
    onChanged: () => () => {}
  }
  const store = createExplorerStore(api)
  await store.init()
  const wrapper = mount(FileExplorer, { props: { store, activePath: null } })
  try {
    await store.retry('a')
    await wrapper.vm.$nextTick()
    const root = wrapper.get('[role="treeitem"]')
    expect(root.attributes('title')).toBe('/real/docs')
    expect(root.attributes('aria-label')).toBe('docs [ /real/docs ]')
    expect(root.get('.explorer__name').text()).toBe('docs')
  } finally {
    wrapper.unmount()
    store.dispose()
    vi.unstubAllGlobals()
  }
})

it.each(['editor', 'external', 'pointer', 'blur', 'unchanged', 'returned', 'rejected'] as const)(
  'отложенный API remove: focus %s',
  async (scenario) => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
    const initial: ExplorerState = {
      revision: 1,
      roots: [{ id: 'a', path: '/docs' }],
      visible: true,
      width: 240
    }
    let release!: () => void
    const gate = new Promise<void>((resolve) => (release = resolve))
    const api: PreloadApi['explorer'] = {
      state: async () => initial,
      read: async (request) => ({ ...request, ok: true, revision: 0, entries: [] }),
      subscribe: async () => {},
      choose: async () => ({ ok: false, canceled: true }),
      remove: async () => {
        await gate
        if (scenario === 'rejected') throw new Error('failure')
        if (scenario === 'returned') return { ok: false, error: 'limit', state: initial }
        return { ok: true, state: { ...initial, revision: 2, roots: [] } }
      },
      retry: async () => ({ ok: false, error: 'unavailable', state: initial }),
      preferences: async () => initial,
      external: async () => ({ files: [], folders: [], state: initial }),
      classify: async () => false,
      addPath: async () => ({ ok: false, canceled: true }),
      identity: async () => null,
      onChanged: () => () => {}
    }
    const store = createExplorerStore(api)
    await store.init()
    const wrapper = mount(FileExplorer, { props: { store, activePath: null }, attachTo: document.body })
    const target = document.createElement(scenario === 'editor' ? 'textarea' : 'button')
    document.body.append(target)
    try {
      const remove = wrapper.get('.explorer__remove')
      ;(remove.element as HTMLElement).focus()
      await remove.trigger('click')
      if (scenario === 'editor' || scenario === 'external') target.focus()
      if (scenario === 'pointer') document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }))
      if (scenario === 'blur') window.dispatchEvent(new Event('blur'))
      release()
      if (['editor', 'external', 'pointer', 'blur', 'unchanged'].includes(scenario)) {
        await vi.waitFor(() => expect(store.state.roots).toHaveLength(0))
        await vi.waitFor(() =>
          expect(document.activeElement).toBe(
            scenario === 'unchanged'
              ? wrapper.get('.explorer__choose').element
              : scenario === 'pointer' || scenario === 'blur'
                ? document.body
                : target
          )
        )
      } else {
        await vi.waitFor(() =>
          expect(wrapper.emitted('error')).toEqual([[scenario === 'returned' ? 'limit' : 'unavailable']])
        )
        await vi.waitFor(() => expect(document.activeElement).toBe(wrapper.get('[role="tree"]').element))
      }
    } finally {
      release()
      target.remove()
      wrapper.unmount()
      store.dispose()
      vi.unstubAllGlobals()
    }
  }
)

it.each([
  ['retry', 'returned'],
  ['retry', 'rejected'],
  ['remove', 'returned'],
  ['remove', 'rejected']
] as const)('%s сообщает %s ошибку и сохраняет focus', async (action, failure) => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      disconnect() {}
    }
  )
  const initial: ExplorerState = {
    revision: 1,
    roots: [{ id: 'a', path: '/docs', error: 'unavailable' }],
    visible: true,
    width: 240
  }
  const api: PreloadApi['explorer'] = {
    state: async () => initial,
    read: async (request) => ({ ...request, ok: true, revision: 0, entries: [] }),
    subscribe: async () => {},
    choose: async () => ({ ok: false, canceled: true }),
    remove: async () => ({ ok: true, state: initial }),
    retry: async () => ({ ok: false, error: 'limit', state: initial }),
    preferences: async () => initial,
    external: async () => ({ files: [], folders: [], state: initial }),
    classify: async () => false,
    addPath: async () => ({ ok: false, canceled: true }),
    identity: async () => null,
    onChanged: () => () => {}
  }
  const store = createExplorerStore(api)
  await store.init()
  const spy = vi.spyOn(store, action)
  spy.mockImplementation(async () => {
    if (action === 'remove') store.state.roots = []
    if (failure === 'rejected') throw new Error('failure')
    return 'limit'
  })
  const wrapper = mount(FileExplorer, { props: { store, activePath: null }, attachTo: document.body })
  try {
    const button =
      action === 'retry' ? wrapper.get('.explorer__detail button') : wrapper.get('.explorer__remove')
    await button.trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.emitted('error')).toEqual([[failure === 'returned' ? 'limit' : 'unavailable']])
    )
    if (action === 'remove')
      await vi.waitFor(() => expect(document.activeElement).toBe(wrapper.get('.explorer__choose').element))
    else expect(document.activeElement).toBe(wrapper.get('[role="tree"]').element)
  } finally {
    wrapper.unmount()
    store.dispose()
    vi.unstubAllGlobals()
  }
})

it.each(['overlap', 'unmount'] as const)(
  'отложенный remove: %s не возвращает устаревший focus',
  async (scenario) => {
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        disconnect() {}
      }
    )
    const initial: ExplorerState = {
      revision: 1,
      roots: [
        { id: 'a', path: '/a' },
        { id: 'b', path: '/b' }
      ],
      visible: true,
      width: 240
    }
    const releases: Array<() => void> = []
    const api: PreloadApi['explorer'] = {
      state: async () => initial,
      read: async (request) => ({ ...request, ok: true, revision: 0, entries: [] }),
      subscribe: async () => {},
      choose: async () => ({ ok: false, canceled: true }),
      remove: async () => {
        await new Promise<void>((resolve) => releases.push(resolve))
        return { ok: false, error: 'limit', state: initial }
      },
      retry: async () => ({ ok: false, error: 'unavailable', state: initial }),
      preferences: async () => initial,
      external: async () => ({ files: [], folders: [], state: initial }),
      classify: async () => false,
      addPath: async () => ({ ok: false, canceled: true }),
      identity: async () => null,
      onChanged: () => () => {}
    }
    const store = createExplorerStore(api)
    await store.init()
    const wrapper = mount(FileExplorer, { props: { store, activePath: null }, attachTo: document.body })
    const outside = document.createElement('button')
    document.body.append(outside)
    try {
      const buttons = wrapper.findAll('.explorer__remove')
      ;(buttons[0]!.element as HTMLElement).focus()
      await buttons[0]!.trigger('click')
      if (scenario === 'overlap') {
        ;(buttons[1]!.element as HTMLElement).focus()
        await buttons[1]!.trigger('click')
        releases[0]!()
        await vi.waitFor(() => expect(wrapper.emitted('error')).toHaveLength(1))
        expect(document.activeElement).toBe(buttons[1]!.element)
        releases[1]!()
        await vi.waitFor(() => expect(document.activeElement).toBe(wrapper.get('[role="tree"]').element))
      } else {
        wrapper.unmount()
        outside.focus()
        releases[0]!()
        await flushPromises()
        expect(document.activeElement).toBe(outside)
      }
    } finally {
      releases.forEach((release) => release())
      if (scenario !== 'unmount') wrapper.unmount()
      outside.remove()
      store.dispose()
      vi.unstubAllGlobals()
    }
  }
)
