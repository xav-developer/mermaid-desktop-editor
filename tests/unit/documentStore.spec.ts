// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { DiskSnapshot, DocumentSnapshot, SaveResult } from '@shared/ipc'
import { createDocumentStore, type DocumentStore } from '@renderer/stores/documentStore'

const HASH = 'a'.repeat(64)

function snapshot(overrides: Partial<DocumentSnapshot> = {}): DocumentSnapshot {
  return {
    docId: overrides.docId ?? '123e4567-e89b-42d3-a456-426614174000',
    path: overrides.path ?? null,
    displayName: overrides.displayName ?? 'Без имени-1',
    content: overrides.content ?? '',
    eol: overrides.eol ?? 'lf',
    bom: overrides.bom ?? false,
    mtimeMs: overrides.mtimeMs ?? null,
    size: overrides.size ?? null,
    hash: overrides.hash ?? null,
    readOnly: overrides.readOnly ?? false
  }
}

function disk(overrides: Partial<DiskSnapshot> = {}): DiskSnapshot {
  return {
    exists: true,
    path: '/tmp/a.mmd',
    content: 'disk content',
    eol: 'lf',
    bom: false,
    mtimeMs: 2,
    size: 12,
    hash: HASH,
    readOnly: false,
    ...overrides
  }
}

function createFakeApi(
  options: {
    saveResult?: SaveResult
    confirmUnsaved?: 'save' | 'discard' | 'cancel'
  } = {}
) {
  let seq = 0
  const api = {
    app: {
      getInfo: vi.fn(),
      getSettings: vi.fn(),
      updateSettings: vi.fn(async (patch) => patch),
      getSession: vi.fn(async () => ({ openPaths: [], activePath: null })),
      setSession: vi.fn(async () => undefined),
      setDirtyCount: vi.fn(async () => undefined),
      respondClose: vi.fn(),
      showAbout: vi.fn(),
      onMenuCommand: vi.fn(() => () => undefined),
      onCloseRequest: vi.fn(() => () => undefined),
      onThemeChanged: vi.fn(() => () => undefined)
    },
    doc: {
      create: vi.fn(async (opts?: { content?: string }) => {
        seq += 1
        return snapshot({
          docId: `123e4567-e89b-42d3-a456-42661417400${seq}`,
          displayName: `Без имени-${seq}`,
          content: opts?.content ?? ''
        })
      }),
      openDialog: vi.fn(async () => []),
      openPath: vi.fn(async () => null),
      save: vi.fn(
        async () =>
          options.saveResult ??
          ({
            ok: true,
            path: '/tmp/a.mmd',
            mtimeMs: 1,
            size: 10,
            hash: HASH,
            eol: 'lf',
            bom: false
          } as SaveResult)
      ),
      saveAs: vi.fn(async () => ({ ok: false, canceled: true }) as SaveResult),
      readDisk: vi.fn(async () => disk()),
      close: vi.fn(async () => undefined),
      setDirty: vi.fn(async () => undefined),
      stat: vi.fn(async () => ({ exists: true, mtimeMs: 1, size: 10, hash: HASH })),
      onChanged: vi.fn(() => () => undefined),
      onMissing: vi.fn(() => () => undefined),
      onAppeared: vi.fn(() => () => undefined),
      onWatchError: vi.fn(() => () => undefined)
    },
    dialog: {
      confirmUnsaved: vi.fn(async () => options.confirmUnsaved ?? 'discard'),
      conflict: vi.fn(async () => 'openCopy'),
      confirmDiscard: vi.fn(async () => true),
      error: vi.fn(async () => undefined)
    },
    recovery: {
      list: vi.fn(async () => []),
      read: vi.fn(async () => null),
      write: vi.fn(async () => undefined),
      clear: vi.fn(async () => undefined),
      drop: vi.fn(async () => undefined)
    },
    export: { svg: vi.fn(), png: vi.fn() }
  }
  return api
}

let store: DocumentStore

beforeEach(() => {
  store = createDocumentStore(createFakeApi() as unknown as Parameters<typeof createDocumentStore>[0])
})

describe('documentStore', () => {
  it('creates a tab and marks it dirty on edit', async () => {
    const tab = await store.createNew('')
    expect(store.state.tabs).toHaveLength(1)
    store.setContent(tab.docId, 'flowchart TD\n A-->B')
    expect(tab.saveState).toBe('dirty')
    expect(store.dirtyCount.value).toBe(1)
    store.setContent(tab.docId, '')
    expect(tab.saveState).toBe('clean')
  })

  it('saves and clears dirty state', async () => {
    const tab = await store.createNew('flowchart TD')
    tab.path = '/tmp/a.mmd'
    store.setContent(tab.docId, 'flowchart LR')
    const saved = await store.save(tab.docId)
    expect(saved).toBe(true)
    expect(tab.saveState).toBe('clean')
    expect(tab.path).toBe('/tmp/a.mmd')
    expect(tab.baseHash).toBe(HASH)
  })

  it('uses Save As for documents without a path', async () => {
    const fake = createFakeApi()
    store = createDocumentStore(fake as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await store.createNew('a')
    store.setContent(tab.docId, 'b')
    const saved = await store.save(tab.docId)
    expect(saved).toBe(false)
    expect(fake.doc.saveAs).toHaveBeenCalled()
    expect(fake.doc.save).not.toHaveBeenCalled()
  })

  it('keeps local content on save conflict', async () => {
    const fake = createFakeApi({
      saveResult: { ok: false, code: 'CONFLICT', message: 'conflict', conflict: disk() }
    })
    store = createDocumentStore(fake as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await store.createNew('a')
    tab.path = '/tmp/a.mmd'
    store.setContent(tab.docId, 'b')
    const saved = await store.save(tab.docId)
    expect(saved).toBe(false)
    expect(tab.saveState).toBe('dirty')
    expect(tab.content).toBe('b')
    expect(tab.pendingDisk?.content).toBe('disk content')
  })

  it('applies external change when clean and defers when dirty', async () => {
    const tab = await store.createNew('a')
    tab.path = '/tmp/a.mmd'
    await store.handleChanged({
      docId: tab.docId,
      content: 'external',
      eol: 'lf',
      bom: false,
      mtimeMs: 5,
      size: 8,
      hash: HASH
    })
    expect(tab.content).toBe('external')
    expect(tab.saveState).toBe('clean')

    store.setContent(tab.docId, 'local edit')
    await store.handleChanged({
      docId: tab.docId,
      content: 'external 2',
      eol: 'lf',
      bom: false,
      mtimeMs: 6,
      size: 10,
      hash: 'b'.repeat(64)
    })
    expect(tab.content).toBe('local edit')
    expect(tab.diskState).toBe('external-change')
    expect(tab.pendingDisk?.content).toBe('external 2')
  })

  it('opens disk copy in a new tab without losing local edits', async () => {
    const tab = await store.createNew('local')
    tab.path = '/tmp/a.mmd'
    store.setContent(tab.docId, 'local edit')
    await store.handleChanged({
      docId: tab.docId,
      content: 'disk version',
      eol: 'lf',
      bom: false,
      mtimeMs: 7,
      size: 12,
      hash: 'c'.repeat(64)
    })
    await store.resolveConflict(tab.docId, 'openCopy')
    expect(store.state.tabs).toHaveLength(2)
    expect(store.state.tabs[1]?.content).toBe('disk version')
    expect(tab.content).toBe('local edit')
  })

  it('closes a dirty tab only after confirmation', async () => {
    const tab = await store.createNew('a')
    store.setContent(tab.docId, 'b')
    const closed = await store.close(tab.docId)
    expect(closed).toBe(true)
    expect(store.state.tabs).toHaveLength(0)
  })

  it('cancels closing when user chooses cancel', async () => {
    const fake = createFakeApi({ confirmUnsaved: 'cancel' })
    store = createDocumentStore(fake as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await store.createNew('a')
    store.setContent(tab.docId, 'b')
    const closed = await store.close(tab.docId)
    expect(closed).toBe(false)
    expect(store.state.tabs).toHaveLength(1)
  })

  it('returns open paths for session restore', async () => {
    const tab = await store.createNew('a')
    tab.path = '/tmp/a.mmd'
    const session = store.sessionPaths()
    expect(session.openPaths).toEqual(['/tmp/a.mmd'])
    expect(session.activePath).toBe('/tmp/a.mmd')
  })
})
