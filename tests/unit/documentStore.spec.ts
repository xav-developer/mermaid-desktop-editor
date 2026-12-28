// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DiskSnapshot,
  DocumentSnapshot,
  SaveResult,
  RecoveryEntry,
  RecoveryWriteResult,
  RecoveryWriteRequest,
  SaveRequest,
  FileChangedEvent
} from '@shared/ipc'
import { MAX_RECOVERY_BYTES, RECOVERY_DEBOUNCE_MS } from '@shared/constants'
import { defaultBlockView } from '@shared/documentView'
import { createDocumentStore, type DocumentStore } from '@renderer/stores/documentStore'

const HASH = 'a'.repeat(64)

describe('Mermaid admission и recovery ownership', () => {
  it.each([
    { format: 'markdown', path: null },
    { format: undefined, path: '/legacy.MD' },
    { format: 'future', path: null },
    { format: 'mermaid', path: null, restorable: false }
  ])('unsupported recovery не получает live ownership или drop: $format/$path', async (extra) => {
    const api = createFakeApi()
    const store = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    await expect(
      store.restoreRecovery({
        docId: 'legacy',
        displayName: 'legacy',
        content: '# prose\n```mermaid\nA-->B\n```',
        eol: 'lf',
        bom: false,
        savedAt: 1,
        size: 20,
        sequence: 2,
        baseHash: null,
        mtimeMs: null,
        ...extra
      })
    ).rejects.toThrow()
    expect(api.doc.create).not.toHaveBeenCalled()
    expect(api.recovery.write).not.toHaveBeenCalled()
    expect(api.recovery.drop).not.toHaveBeenCalled()
    expect(store.state.tabs).toEqual([])
  })
  it.each(['changed', 'missing', 'rebound'] as const)(
    'repair4: batch владеет B до завершения A, watcher %s не теряется',
    async (event) => {
      const api = createFakeApi(),
        content = 'flowchart LR\nA-->B\n'
      const a = snapshot({ docId: 'a', path: '/a.mmd', content })
      const b = snapshot({ docId: 'b', path: '/b.mmd', content })
      api.doc.openPath.mockResolvedValue(a)
      api.doc.openDialog.mockResolvedValue([a, b, b])
      const store = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
      {
        const first = store.openPath('/a.mmd', true, defaultBlockView())
        const batch = store.openDialog()
        await Promise.resolve()
        const changed = {
          docId: b.docId,
          path: '/b.mmd',
          content: content.replace('B', 'NEW'),
          eol: 'lf' as const,
          bom: false,
          mtimeMs: 2,
          size: 20,
          hash: 'b'.repeat(64)
        }
        if (event === 'changed') {
          await store.handleChanged(changed)
          await store.handleChanged({
            ...changed,
            content: content.replace('B', 'LATEST'),
            hash: 'c'.repeat(64)
          })
        } else if (event === 'missing')
          store.handleMissing({ docId: b.docId, path: b.path!, reason: 'deleted' })
        else {
          store.handleRebound({
            docId: b.docId,
            oldPath: b.path!,
            disk: disk({ path: '/moved.mmd', content: changed.content })
          })
          await store.handleChanged({ ...changed, path: '/moved.mmd' })
          store.handleMissing({ docId: b.docId, path: b.path!, reason: 'deleted' })
        }
        api.doc.openPath.mockResolvedValue(b)
        const duplicate = store.openPath('/b.mmd')
        const [, , admitted] = await Promise.all([first, batch, duplicate])
        expect(store.state.tabs.map((tab) => tab.docId)).toEqual(['a', 'b'])
        expect(store.state.activeId).toBe('b')
        expect(admitted).toBe(store.findTab('b'))
        expect(store.dirtyCount.value).toBe(event === 'missing' ? 1 : 0)
        expect(admitted).toMatchObject({
          path: event === 'rebound' ? '/moved.mmd' : b.path,
          content:
            event === 'missing'
              ? content
              : event === 'changed'
                ? content.replace('B', 'LATEST')
                : changed.content,
          diskState: event === 'missing' ? 'deleted' : 'ok',
          saveState: 'clean'
        })
        expect(api.doc.close).not.toHaveBeenCalled()
      }
    }
  )

  it('до ответа OpenDialog применяет версии A по порядку и только к актуальной привязке', async () => {
    const api = createFakeApi()
    const gate = deferred<DocumentSnapshot[]>()
    api.doc.openDialog.mockReturnValueOnce(gate.promise)
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const a = snapshot({ docId: 'a', path: '/a.mmd', content: 'old' })
    const b = snapshot({ docId: 'b', path: '/b.mmd', content: 'second' })
    const opening = documents.openDialog()
    await documents.handleChanged(changed('a', 4, 'latest', '/moved.mmd', 2))
    await documents.handleChanged(changed('a', 1, 'first', '/a.mmd'))
    documents.handleMissing({
      docId: 'a',
      path: '/a.mmd',
      reason: 'deleted',
      observation: { binding: 1, version: 2 }
    })
    documents.handleRebound({
      docId: 'a',
      oldPath: '/a.mmd',
      disk: disk({ path: '/moved.mmd', content: 'moved' }),
      observation: { binding: 2, version: 3 }
    })
    await documents.handleChanged(changed('a', 5, 'wrong path', '/a.mmd', 2))
    await documents.handleChanged(changed('a', 6, 'wrong binding', '/moved.mmd', 1))
    expect(documents.state.tabs).toHaveLength(0)
    gate.resolve([a, b, b])
    await opening
    expect(documents.state.tabs.map((tab) => tab.docId)).toEqual(['a', 'b'])
    expect(documents.findTab('a')).toMatchObject({
      path: '/moved.mmd',
      content: 'latest',
      savedContent: 'latest',
      observation: { binding: 2, version: 4 },
      diskState: 'ok',
      saveState: 'clean'
    })
    expect(await documents.sessionPaths()).toMatchObject({
      openPaths: ['/moved.mmd', '/b.mmd'],
      activePath: '/b.mmd'
    })
  })

  it.each(['cancel', 'error'] as const)(
    'ранние события не переходят в следующее открытие после %s, параллельный OpenPath их не теряет',
    async (result) => {
      const api = createFakeApi()
      const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
      const dialog = deferred<DocumentSnapshot[]>()
      const path = deferred<DocumentSnapshot | null>()
      api.doc.openDialog.mockReturnValueOnce(dialog.promise)
      api.doc.openPath.mockReturnValueOnce(path.promise)
      const opening = documents.openDialog()
      await documents.handleChanged(changed('unused', 1, 'stale', '/unused.mmd'))
      const concurrent = documents.openPath('/a.mmd', true, defaultBlockView())
      documents.handleMissing({ docId: 'a', path: '/a.mmd', reason: 'deleted' })
      await documents.handleAppeared({ docId: 'a', ...disk({ path: '/a.mmd', content: 'appeared' }) })
      if (result === 'error') {
        dialog.reject(new Error('IPC failed'))
        await expect(opening).rejects.toThrow('IPC failed')
      } else {
        dialog.resolve([])
        await opening
      }
      api.doc.openPath.mockResolvedValueOnce(
        snapshot({ docId: 'unused', path: '/unused.mmd', content: 'new' })
      )
      expect((await documents.openPath('/unused.mmd'))?.content).toBe('new')
      path.resolve(snapshot({ docId: 'a', path: '/a.mmd', content: 'old' }))
      expect(await concurrent).toMatchObject({ content: 'appeared', diskState: 'ok', saveState: 'clean' })
    }
  )

  it('batch сохраняет dirty existing tab и порядок публикации', async () => {
    const api = createFakeApi(),
      content = 'flowchart LR\nA-->B\n'
    const a = snapshot({ docId: 'a', path: '/a.mmd', content })
    const b = snapshot({ docId: 'b', path: '/b.mmd', content })
    const c = snapshot({ docId: 'c', path: '/c.mmd', content })
    api.doc.openPath.mockResolvedValue(b)
    const store = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const existing = (await store.openPath('/b.mmd'))!
    store.setContent(existing.docId, content + 'dirty')
    existing.view.preview.zoom = 3
    api.doc.openPath.mockResolvedValue(a)
    api.doc.openDialog.mockResolvedValue([a, b, c, c])
    {
      const first = store.openPath('/a.mmd', true, defaultBlockView())
      const batch = store.openDialog()
      await Promise.all([first, batch])
      expect(store.findTab('b')).toBe(existing)
      expect(existing).toMatchObject({
        content: content + 'dirty',
        saveState: 'dirty',
        view: { preview: { zoom: 3 } }
      })
      expect(store.state.tabs.map((tab) => tab.docId)).toEqual(['b', 'a', 'c'])
      expect(store.state.activeId).toBe('c')
      expect(api.doc.close).not.toHaveBeenCalled()
    }
  })
  it('pending admission принимает ordered watcher events', async () => {
    const api = createFakeApi(),
      content = 'flowchart LR\nA-->B\n'
    const snap = snapshot({ path: '/race.mmd', content })
    api.doc.openPath.mockResolvedValue(snap)
    const store = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    {
      const opening = store.openPath('/race.mmd', true, defaultBlockView())
      await Promise.resolve()
      const concurrent = store.openPath('/race.mmd')
      expect(store.state.tabs).toHaveLength(0)
      const changed = store.handleChanged({
        docId: snap.docId,
        path: '/race.mmd',
        content: content.replace('B', 'NEW'),
        eol: 'lf',
        bom: false,
        mtimeMs: 2,
        size: 20,
        hash: 'b'.repeat(64)
      })
      store.handleMissing({ docId: snap.docId, path: '/race.mmd', reason: 'deleted' })
      const latest = disk({
        path: '/moved.mmd',
        content: content.replace('B', 'LATEST'),
        hash: 'c'.repeat(64)
      })
      store.handleRebound({ docId: snap.docId, oldPath: '/race.mmd', disk: latest })
      store.handleMissing({ docId: snap.docId, path: '/race.mmd', reason: 'deleted' })
      const [tab, duplicate] = await Promise.all([opening, concurrent, changed])
      expect(tab).toBe(duplicate)
      expect(store.state.tabs).toHaveLength(1)
      expect(tab).toMatchObject({
        path: '/moved.mmd',
        content: latest.content,
        baseHash: latest.hash,
        diskState: 'ok',
        saveState: 'clean',
        view: { preview: defaultBlockView().preview }
      })
      expect(api.doc.stat).not.toHaveBeenCalled()
    }
  })
  it('openPath/session/OpenDialog разделяют admission по Main docId', async () => {
    const api = createFakeApi(),
      content = 'flowchart LR\nA-->B\n'
    const snap = snapshot({ path: '/race.mmd', content })
    api.doc.openPath.mockResolvedValue(snap)
    api.doc.openDialog.mockResolvedValue([snap])
    const store = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    {
      const session = store.openPath('/race.mmd', true, defaultBlockView())
      const recent = store.openPath('/race.mmd'),
        dialog = store.openDialog()
      const [first, second] = await Promise.all([session, recent, dialog])
      expect(first).toBe(second)
      expect(store.state.tabs).toHaveLength(1)
      store.setContent(first!.docId, 'dirty')
      expect((await store.openPath('/race.mmd'))!.content).toBe('dirty')
      expect(api.doc.close).not.toHaveBeenCalled()
    }
  })
  it('recovery ownership failure не публикует вкладку и не удаляет исходный recovery', async () => {
    const api = createFakeApi(),
      content = 'flowchart LR\nA-->B\n'
    const snap = snapshot({ content })
    api.doc.create.mockResolvedValueOnce(snap)
    api.doc.setDirty.mockRejectedValueOnce(new Error('ownership failed'))
    const store = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    {
      await expect(
        store.restoreRecovery({
          docId: 'old',
          content,
          format: 'mermaid',
          path: null,
          displayName: 'recovered.mmd',
          eol: 'lf',
          bom: false,
          baseHash: null,
          mtimeMs: null,
          savedAt: 123,
          sequence: 1,
          size: content.length,
          view: defaultBlockView()
        })
      ).rejects.toThrow('ownership failed')
      expect(store.state.tabs).toHaveLength(0)
      expect(api.recovery.drop).not.toHaveBeenCalled()
      expect(api.recovery.write).not.toHaveBeenCalled()
      expect(api.doc.close).toHaveBeenCalledWith({ docId: snap.docId, discard: true })
    }
  })
  it('recovery write задерживается: snapshot не смешивается с новым text/view, Close ждёт ACK', async () => {
    const api = createFakeApi(),
      content = 'flowchart LR\nA-->B\n'
    api.doc.openPath.mockResolvedValue(snapshot({ path: '/work.mmd', content }))
    const store = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = (await store.openPath('/work.mmd'))!
    const gate = deferred<RecoveryWriteResult>()
    api.recovery.write.mockReturnValueOnce(gate.promise)
    {
      store.setContent(tab.docId, content + 'old')
      tab.view.preview = { mode: 'manual', zoom: 2, x: 1, y: 2 }
      await vi.advanceTimersByTimeAsync(RECOVERY_DEBOUNCE_MS)
      expect(api.recovery.write).toHaveBeenCalledTimes(1)
      store.setContent(tab.docId, content + 'new')
      tab.view.preview.zoom = 3
      const closing = store.close(tab.docId)
      await Promise.resolve()
      await Promise.resolve()
      expect(api.doc.close).not.toHaveBeenCalled()
      gate.resolve({ ok: true })
      expect(await closing).toBe(true)
      expect(api.recovery.write).toHaveBeenCalledWith(
        expect.objectContaining({
          content: content + 'old',
          view: expect.objectContaining({
            preview: expect.objectContaining({ zoom: 2 })
          })
        })
      )
      expect(api.recovery.write.mock.invocationCallOrder[0]).toBeLessThan(
        api.doc.close.mock.invocationCallOrder[0]!
      )
      await vi.advanceTimersByTimeAsync(10000)
      expect(api.recovery.write).toHaveBeenCalledTimes(1)
    }
  })
  it('session view не сохраняет legacy block metadata', async () => {
    const api = createFakeApi()
    api.doc.openPath.mockResolvedValue(snapshot({ path: '/work.mmd', content: 'flowchart LR\nA-->B' }))
    const store = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = (await store.openPath('/work.mmd', false, {
      ...defaultBlockView(),
      blockIndex: 1,
      preview: { mode: 'manual', zoom: 2, x: 3, y: 4 }
    }))!
    expect(tab.view.blockIndex).toBeUndefined()
    expect(tab.view.preview.mode).toBe('manual')
  })

  it('session сохраняет immutable view snapshot при следующем изменении', async () => {
    const api = createFakeApi(),
      content = 'flowchart LR\nA[Юникод]-->B\n'
    api.doc.openPath.mockResolvedValue(snapshot({ path: '/work.mmd', content }))
    const store = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = (await store.openPath('/work.mmd'))!
    {
      tab.view.preview = { mode: 'manual', zoom: 2, x: 1, y: 2 }
      const first = store.sessionPaths()
      store.setContent(tab.docId, content + 'new')
      tab.view.preview.zoom = 3
      const second = store.sessionPaths()
      const latest = (await second).views![0]!.view
      const old = (await first).views![0]!.view
      expect(old.preview.zoom).toBe(2)
      expect(latest.preview.zoom).toBe(3)
      expect(old.blocks).toBeUndefined()
      expect(latest.blocks).toBeUndefined()
      tab.view.preview.zoom = 4
      expect((await store.sessionPaths()).views![0]!.view.preview.zoom).toBe(4)
      await store.close(tab.docId)
    }
  })
})

function snapshot(overrides: Partial<DocumentSnapshot> = {}): DocumentSnapshot {
  return {
    docId: overrides.docId ?? '123e4567-e89b-42d3-a456-426614174000',
    path: overrides.path ?? null,
    displayName: overrides.displayName ?? 'Без имени-1',
    content: overrides.content ?? '',
    format: overrides.format ?? 'mermaid',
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
      openDialog: vi.fn(async (): Promise<DocumentSnapshot[]> => []),
      openPath: vi.fn(async (): Promise<DocumentSnapshot | null> => null),
      save: vi.fn<(request: SaveRequest) => Promise<SaveResult>>(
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
      rebind: vi.fn(async (): Promise<DiskSnapshot | null> => null),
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
      write: vi.fn<(request: RecoveryWriteRequest) => Promise<RecoveryWriteResult>>(async () => ({
        ok: true
      })),
      clear: vi.fn(async () => undefined),
      drop: vi.fn(async () => undefined)
    },
    export: { svg: vi.fn() }
  }
  return api
}

let store: DocumentStore

beforeEach(() => {
  vi.useFakeTimers()
  store = createDocumentStore(createFakeApi() as unknown as Parameters<typeof createDocumentStore>[0])
})

afterEach(() => {
  vi.clearAllTimers()
  vi.useRealTimers()
})

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason: Error) => void
  const promise = new Promise<T>((done, fail) => {
    resolve = done
    reject = fail
  })
  return { promise, resolve, reject }
}

const savedResult: SaveResult = {
  ok: true,
  path: '/tmp/a.mmd',
  mtimeMs: 1,
  size: 10,
  hash: HASH,
  eol: 'lf',
  bom: false
}

function changed(
  docId: string,
  version: number,
  content: string,
  path = '/tmp/a.mmd',
  binding = 1
): FileChangedEvent {
  return {
    docId,
    path,
    content,
    eol: 'lf',
    bom: false,
    hash: content.padEnd(64, 'x'),
    mtimeMs: version,
    size: content.length,
    observation: { binding, version }
  }
}

describe('Save/watcher: порядок IPC и snapshot', () => {
  it.each(['keep', 'dismiss'] as const)(
    '%s: отмена Save As и Undo к отправленному тексту не разрешают потерю локальной версии',
    async (action) => {
      const api = createFakeApi({ confirmUnsaved: 'cancel' })
      const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
      const tab = await documents.createNew('base')
      tab.path = '/tmp/a.mmd'
      documents.setContent(tab.docId, 'sent')
      const external = changed(tab.docId, 2, 'external')
      api.doc.save.mockResolvedValueOnce({
        ...savedResult,
        watch: { binding: 1, version: 2, events: [{ type: 'changed', event: external }] }
      })
      expect(await documents.save(tab.docId)).toBe(true)
      expect(tab).toMatchObject({ savedContent: 'sent', saveState: 'dirty', diskState: 'external-change' })
      expect(api.doc.setDirty).toHaveBeenLastCalledWith(tab.docId, true)
      if (action === 'keep') expect(await documents.resolveConflict(tab.docId, 'keep')).toBe(true)
      documents.setContent(tab.docId, 'edit')
      documents.setContent(tab.docId, 'sent')
      expect(tab.saveState).toBe('dirty')
      expect(await documents.saveAs(tab.docId)).toBe(false)
      expect(tab.saveState).toBe('dirty')
      expect(documents.dirtyCount.value).toBe(1)
      expect(api.doc.setDirty).toHaveBeenLastCalledWith(tab.docId, true)
      await vi.advanceTimersByTimeAsync(RECOVERY_DEBOUNCE_MS)
      expect(api.recovery.write).toHaveBeenLastCalledWith(expect.objectContaining({ content: 'sent' }))
      expect(await documents.close(tab.docId)).toBe(false)
      expect(await documents.closeAll()).toBe(false)
      expect(api.dialog.confirmUnsaved).toHaveBeenCalledTimes(2)
      expect(api.doc.close).not.toHaveBeenCalled()
      expect(api.recovery.drop).not.toHaveBeenCalled()
      expect(documents.findTab(tab.docId)).toBe(tab)
      if (action === 'dismiss') {
        api.dialog.confirmUnsaved.mockResolvedValueOnce('discard')
        expect(await documents.close(tab.docId)).toBe(true)
        expect(api.doc.close).toHaveBeenCalledWith({ docId: tab.docId, discard: true })
      } else {
        expect(await documents.bulk('file.saveAll')).toEqual({ done: 1, total: 1, reason: null })
        expect(api.doc.save).toHaveBeenLastCalledWith(
          expect.objectContaining({ content: 'sent', expectedHash: external.hash, expectedMtimeMs: 2 })
        )
        expect(tab.saveState).toBe('clean')
        expect(api.doc.setDirty).toHaveBeenLastCalledWith(tab.docId, false)
        expect(api.recovery.drop).toHaveBeenCalledWith(tab.docId)
      }
    }
  )

  it('Quit не удаляет чистую вкладку при позднем конфликте без изменения текста во время flush', async () => {
    const api = createFakeApi({
      saveResult: { ...savedResult, watch: { binding: 1, version: 3, events: [] } }
    })
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew('base')
    tab.path = '/tmp/a.mmd'
    documents.setContent(tab.docId, 'sent')
    await documents.save(tab.docId)
    expect(await documents.closeAll(() => documents.handleChanged(changed(tab.docId, 2, 'external')))).toBe(
      false
    )
    expect(api.doc.close).not.toHaveBeenCalled()
    expect(tab).toMatchObject({ closing: false, saveState: 'dirty', content: 'sent' })
    expect(await documents.resolveConflict(tab.docId, 'keep')).toBe(true)
    await documents.handleChanged(changed(tab.docId, 4, 'next'))
    expect(tab).toMatchObject({ confirmedDisk: null, pendingDisk: { content: 'next' }, saveState: 'dirty' })
    expect(await documents.resolveConflict(tab.docId, 'keep')).toBe(true)
    api.dialog.confirmUnsaved.mockResolvedValueOnce('save')
    expect(await documents.closeAll()).toBe(true)
    expect(api.doc.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: 'sent', expectedMtimeMs: 4 })
    )
    expect(api.doc.close).toHaveBeenCalledWith({ docId: tab.docId, discard: true })
  })

  it('Close перепроверяет dirty после ожидания recovery и сохраняет только подтверждённую версию', async () => {
    const api = createFakeApi({ confirmUnsaved: 'save' })
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew('base')
    tab.path = '/tmp/a.mmd'
    const gate = deferred<RecoveryWriteResult>()
    api.recovery.write.mockReturnValueOnce(gate.promise)
    documents.setContent(tab.docId, 'sent')
    await vi.advanceTimersByTimeAsync(RECOVERY_DEBOUNCE_MS)
    api.doc.save.mockResolvedValueOnce({ ...savedResult, watch: { binding: 1, version: 2, events: [] } })
    await documents.save(tab.docId)
    const closing = documents.close(tab.docId)
    await vi.advanceTimersByTimeAsync(0)
    expect(tab.closing).toBe(true)
    const external = changed(tab.docId, 2, 'external')
    await documents.handleChanged(external)
    gate.resolve({ ok: true })
    expect(await closing).toBe(false)
    expect(api.doc.close).not.toHaveBeenCalled()
    expect(api.recovery.drop).not.toHaveBeenCalled()
    expect(tab).toMatchObject({ closing: false, saveState: 'dirty', content: 'sent' })
    expect(await documents.resolveConflict(tab.docId, 'keep')).toBe(true)
    expect(await documents.close(tab.docId)).toBe(true)
    expect(api.dialog.confirmUnsaved).toHaveBeenCalledOnce()
    expect(api.doc.save).toHaveBeenLastCalledWith(
      expect.objectContaining({ content: 'sent', expectedHash: external.hash, expectedMtimeMs: 2 })
    )
    expect(api.doc.close).toHaveBeenCalledWith({ docId: tab.docId, discard: true })
  })

  it('appeared после missing во время Save не заменяет успешно сохранённую локальную копию', async () => {
    const api = createFakeApi()
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew('base')
    tab.path = '/tmp/a.mmd'
    documents.setContent(tab.docId, 'sent')
    api.doc.save.mockResolvedValueOnce({
      ...savedResult,
      watch: {
        binding: 1,
        version: 2,
        events: [
          {
            type: 'missing',
            event: {
              docId: tab.docId,
              path: tab.path,
              reason: 'deleted',
              observation: { binding: 1, version: 2 }
            }
          }
        ]
      }
    })
    expect(await documents.save(tab.docId)).toBe(true)
    expect(tab.diskState).toBe('deleted')
    await documents.handleAppeared({
      ...disk({ content: 'D2', hash: 'b'.repeat(64), observation: { binding: 1, version: 3 } }),
      docId: tab.docId
    })
    expect(tab).toMatchObject({
      content: 'sent',
      savedContent: 'sent',
      diskState: 'external-change',
      pendingDisk: { content: 'D2' }
    })
    await vi.advanceTimersByTimeAsync(1500)
    expect(api.recovery.drop).not.toHaveBeenCalled()
    expect(api.recovery.write).toHaveBeenLastCalledWith(expect.objectContaining({ content: 'sent' }))
  })
  it.each(['save', 'saveAs', 'bulk'] as const)(
    '%s сохраняет snapshot, D2 и новые правки при событии до/после response',
    async (mode) => {
      const api = createFakeApi()
      const gate = deferred<SaveResult>()
      api.doc.save.mockReturnValueOnce(gate.promise)
      api.doc.saveAs.mockReturnValueOnce(gate.promise)
      const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
      const tab = await documents.createNew('base')
      tab.path = '/tmp/a.mmd'
      documents.setContent(tab.docId, 'sent')
      const operation = mode === 'bulk' ? documents.bulk('file.saveAll') : documents[mode](tab.docId)
      await vi.advanceTimersByTimeAsync(0)
      const target = mode === 'saveAs' ? '/tmp/new.mmd' : tab.path
      const d1 = changed(tab.docId, 2, 'D1', target)
      const d2 = changed(tab.docId, 3, 'D2', target)
      if (mode === 'saveAs') await documents.handleChanged(changed(tab.docId, 1, 'old binding', tab.path!, 9))
      await documents.handleChanged(d1)
      if (mode === 'saveAs')
        documents.handleMissing({
          docId: tab.docId,
          path: '/tmp/a.mmd',
          reason: 'deleted',
          observation: { binding: 9, version: 100 }
        })
      documents.setContent(tab.docId, 'newer')
      gate.resolve({
        ...savedResult,
        path: target,
        watch: {
          binding: 1,
          version: 3,
          events: [
            { type: 'changed', event: d1 },
            { type: 'changed', event: d2 }
          ]
        }
      })
      const result = await operation
      if (mode === 'bulk') expect(result).toMatchObject({ reason: 'bulkConflict', done: 0 })
      else expect(result).toBe(true)
      await documents.handleChanged(d2)
      await documents.handleChanged(d1)
      expect(tab).toMatchObject({
        content: 'newer',
        savedContent: 'sent',
        saveState: 'dirty',
        diskState: 'external-change',
        pendingDisk: { content: 'D2' },
        path: target
      })
      await vi.advanceTimersByTimeAsync(1500)
      expect(api.recovery.drop).not.toHaveBeenCalled()
      expect(api.recovery.write).toHaveBeenLastCalledWith(expect.objectContaining({ content: 'newer' }))
      expect(await documents.resolveConflict(tab.docId, 'keep')).toBe(true)
      expect(tab.confirmedDisk?.content).toBe('D2')
    }
  )

  it.each(['missing', 'rebound', 'changed'] as const)(
    'поздний %s в watermark не теряет сохранённую локальную копию',
    async (kind) => {
      const api = createFakeApi({
        saveResult: { ...savedResult, watch: { binding: 1, version: 5, events: [] } }
      })
      const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
      const tab = await documents.createNew('base')
      tab.path = '/tmp/a.mmd'
      documents.setContent(tab.docId, 'sent')
      await documents.save(tab.docId)
      if (kind === 'missing')
        documents.handleMissing({
          docId: tab.docId,
          path: tab.path,
          reason: 'deleted',
          observation: { binding: 1, version: 4 }
        })
      else if (kind === 'rebound')
        documents.handleRebound({
          docId: tab.docId,
          oldPath: tab.path,
          disk: disk({ path: '/tmp/moved.mmd', content: 'D2', hash: 'b'.repeat(64) }),
          observation: { binding: 2, version: 4 }
        })
      else await documents.handleChanged(changed(tab.docId, 4, 'D2'))
      expect(tab.content).toBe('sent')
      expect(tab.diskState).toBe(kind === 'missing' ? 'deleted' : 'external-change')
      documents.setContent(tab.docId, 'temporary edit')
      documents.setContent(tab.docId, 'sent')
      await vi.advanceTimersByTimeAsync(1500)
      expect(api.recovery.write).toHaveBeenLastCalledWith(expect.objectContaining({ content: 'sent' }))
    }
  )

  it('старый CONFLICT response не заменяет D2, cancel сохраняет события старой привязки', async () => {
    const api = createFakeApi()
    const gate = deferred<SaveResult>()
    api.doc.save.mockReturnValueOnce(gate.promise)
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew('base')
    tab.path = '/tmp/a.mmd'
    documents.setContent(tab.docId, 'local')
    const saving = documents.save(tab.docId)
    await vi.advanceTimersByTimeAsync(0)
    await documents.handleChanged(changed(tab.docId, 3, 'D2'))
    gate.resolve({
      ok: false,
      code: 'CONFLICT',
      message: 'D1',
      conflict: disk({ content: 'D1', observation: { binding: 1, version: 2 } })
    })
    expect(await saving).toBe(false)
    expect(tab.pendingDisk?.content).toBe('D2')
    const cancel = deferred<SaveResult>()
    api.doc.saveAs.mockReturnValueOnce(cancel.promise)
    const savingAs = documents.saveAs(tab.docId)
    await vi.advanceTimersByTimeAsync(0)
    await documents.handleChanged(changed(tab.docId, 4, 'D3'))
    cancel.resolve({ ok: false, canceled: true })
    expect(await savingAs).toBe(false)
    expect(tab).toMatchObject({ path: '/tmp/a.mmd', content: 'local', pendingDisk: { content: 'D3' } })
  })

  it.each(['reload', 'openCopy'] as const)(
    'D2 во время async %s оставляет текущий конфликт actionable',
    async (action) => {
      const api = createFakeApi()
      const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
      const tab = await documents.createNew('base')
      tab.path = '/tmp/a.mmd'
      documents.setContent(tab.docId, 'local')
      await documents.handleChanged(changed(tab.docId, 1, 'D1'))
      const gate = deferred<void>()
      api.recovery.write.mockImplementationOnce(async () => {
        await gate.promise
        return { ok: true }
      })
      const originalCreate = api.doc.create.getMockImplementation()!
      api.doc.create.mockImplementationOnce(async (opts) => {
        await gate.promise
        return originalCreate(opts)
      })
      const resolving = documents.resolveConflict(tab.docId, action)
      await vi.advanceTimersByTimeAsync(0)
      await documents.handleChanged(changed(tab.docId, 2, 'D2'))
      gate.resolve()
      expect(await resolving).toBe(false)
      expect(tab).toMatchObject({ content: 'local', pendingDisk: { content: 'D2' } })
      expect(await documents.resolveConflict(tab.docId, 'keep')).toBe(true)
      expect(tab.confirmedDisk?.content).toBe('D2')
    }
  )
})

describe('регрессии сохранения и recovery', () => {
  it.each(['cancel', 'conflict'] as const)(
    'Close Others: %s останавливает batch, активная вкладка сохранена',
    async (reason) => {
      const api = createFakeApi({ confirmUnsaved: reason === 'cancel' ? 'cancel' : 'save' })
      const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
      const clean = await documents.createNew(),
        dirty = await documents.createNew(),
        active = await documents.createNew()
      documents.setContent(dirty.docId, 'dirty')
      documents.setContent(active.docId, 'active')
      api.doc.saveAs.mockResolvedValue({ ok: false, code: 'CONFLICT', message: 'conflict', conflict: disk() })
      expect(await documents.bulk('file.closeOthers')).toEqual({
        done: 1,
        total: 2,
        reason: reason === 'cancel' ? 'bulkCanceled' : 'bulkConflict'
      })
      expect(documents.state.tabs.map((tab) => tab.docId)).toEqual([dirty.docId, active.docId])
      expect(documents.state.activeId).toBe(active.docId)
      expect(api.doc.close).toHaveBeenCalledTimes(1)
      expect(api.doc.close).toHaveBeenCalledWith({ docId: clean.docId, discard: true })
      expect(dirty.content).toBe('dirty')
      expect(active.content).toBe('active')
    }
  )
  it('Save All останавливается на cancel и сообщает уже обработанную часть', async () => {
    const api = createFakeApi()
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tabs = await Promise.all([documents.createNew(), documents.createNew(), documents.createNew()])
    for (const tab of tabs) documents.setContent(tab.docId, tab.docId)
    api.doc.saveAs.mockResolvedValueOnce(savedResult).mockResolvedValueOnce({ ok: false, canceled: true })
    expect(await documents.bulk('file.saveAll')).toEqual({ done: 1, total: 3, reason: 'bulkCanceled' })
    expect(tabs.map((tab) => tab.saveState)).toEqual(['clean', 'dirty', 'dirty'])
    expect(api.doc.saveAs).toHaveBeenCalledTimes(2)
  })
  it('Save All защищает новый ввод и не продолжает следующий документ', async () => {
    const api = createFakeApi()
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const first = await documents.createNew(),
      second = await documents.createNew()
    documents.setContent(first.docId, 'first')
    documents.setContent(second.docId, 'second')
    const writing = deferred<SaveResult>()
    api.doc.saveAs.mockReturnValueOnce(writing.promise)
    const pending = documents.bulk('file.saveAll')
    await Promise.resolve()
    await Promise.resolve()
    documents.setContent(first.docId, 'newer')
    writing.resolve(savedResult)
    expect(await pending).toMatchObject({ done: 0, reason: 'bulkNewerSaved' })
    expect(first.savedContent).toBe('first')
    expect(first.content).toBe('newer')
    expect(first.saveState).toBe('dirty')
    expect(api.doc.saveAs).toHaveBeenCalledTimes(1)
  })
  it('Close Saved повторно проверяет disk version, не закрывает изменившуюся цель', async () => {
    const api = createFakeApi()
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const first = await documents.createNew()
    Object.assign(first, { path: '/tmp/a.mmd', baseHash: HASH, mtimeMs: 1 })
    api.doc.stat.mockResolvedValue({ exists: true, mtimeMs: 2, size: 10, hash: 'b'.repeat(64) })
    expect(await documents.bulk('file.closeSaved')).toMatchObject({ done: 0, reason: 'bulkChanged' })
    expect(api.doc.close).not.toHaveBeenCalled()
  })
  it('Mermaid session сохраняет view без копии исходного текста', async () => {
    const api = createFakeApi()
    const raw = 'flowchart TD\n A-->B\n'
    api.doc.openPath.mockResolvedValue(snapshot({ path: '/tmp/diagram.mmd', content: raw }))
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = (await documents.openPath('/tmp/diagram.mmd'))!
    tab.view.preview = { mode: 'manual', zoom: 2, x: 40, y: 50 }
    tab.view.scroll.top = 200
    expect(tab.view.preview.zoom).toBe(2)
    expect(tab.view.scroll.top).toBe(200)
    documents.setSource(tab.docId, 'flowchart LR\n C-->D')
    const persisted = (await documents.sessionPaths()).views![0]!.view
    expect(persisted.blocks).toBeUndefined()
    expect(JSON.stringify(persisted)).not.toContain(tab.content)
    const restored = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    api.doc.openPath.mockResolvedValue(snapshot({ path: '/tmp/diagram.mmd', content: tab.content }))
    const reopened = (await restored.openPath('/tmp/diagram.mmd', false, persisted))!
    expect(reopened.view).toEqual(persisted)
    restored.applyExternalContent(reopened.docId, disk({ content: raw }))
    expect(reopened.view.preview.mode).toBe('manual')
  })
  it.each(['close', 'closeAll', 'chooseFile'] as const)(
    '%s публикует каждую одинаковую ошибку без изменения pending',
    async (operation) => {
      const api = createFakeApi()
      const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
      const tab = await documents.createNew('flowchart TD')
      api.doc.close.mockRejectedValue(new Error('EACCES'))
      let message: string | null = null
      for (let occurrence = 1; occurrence <= 2; occurrence++) {
        if (operation === 'closeAll') await documents.closeAll()
        else await documents[operation](tab.docId)
        expect(tab.errorMessage).toBeTruthy()
        if (message) expect(tab.errorMessage).toBe(message)
        message = tab.errorMessage
        expect(tab.errorRevision).toBe(occurrence)
        expect(tab.pending).toBe(false)
        expect(tab.closing).toBe(false)
      }
      documents.setContent(tab.docId, 'flowchart LR')
      expect(tab.content).toBe('flowchart LR')
    }
  )

  it.each(['create', 'open'] as const)(
    'отменяет closeAll при %s во время session flush',
    async (operation) => {
      const api = createFakeApi()
      const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
      const original = await documents.createNew('original')
      const flush = deferred<void>()
      const flushing = vi.fn(() => flush.promise)
      const closing = documents.closeAll(flushing)
      await vi.advanceTimersByTimeAsync(0)
      expect(flushing).toHaveBeenCalledOnce()
      api.doc.openPath.mockResolvedValue(
        snapshot({ docId: '123e4567-e89b-42d3-a456-426614174099', path: '/tmp/new.mmd' })
      )
      const added =
        operation === 'create' ? await documents.createNew() : (await documents.openPath('/tmp/new.mmd'))!
      documents.setContent(added.docId, 'flowchart TD\n A-->LOST')
      flush.resolve()
      expect(await closing).toBe(false)
      expect(api.doc.close).not.toHaveBeenCalled()
      expect(original.closing).toBe(false)
      expect(added.content).toContain('LOST')
      expect(added.saveState).toBe('dirty')
      await vi.advanceTimersByTimeAsync(1500)
      expect(api.recovery.write).toHaveBeenCalledWith(
        expect.objectContaining({ docId: added.docId, content: added.content })
      )
    }
  )

  it('ожидающее открытие также отменяет closeAll до появления вкладки', async () => {
    const api = createFakeApi()
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    await documents.createNew()
    const flush = deferred<void>(),
      opened = deferred<DocumentSnapshot | null>()
    const closing = documents.closeAll(() => flush.promise)
    await vi.advanceTimersByTimeAsync(0)
    api.doc.openPath.mockReturnValue(opened.promise)
    const opening = documents.openPath('/tmp/new.mmd')
    flush.resolve()
    expect(await closing).toBe(false)
    expect(api.doc.close).not.toHaveBeenCalled()
    opened.resolve(snapshot({ path: '/tmp/new.mmd' }))
    expect(await opening).not.toBeNull()
  })

  it('ошибка первого close разблокирует обе вкладки, recovery и Save второй работают', async () => {
    const api = createFakeApi()
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const first = await documents.createNew(),
      second = await documents.createNew()
    second.path = '/tmp/a.mmd'
    documents.setContent(first.docId, 'first dirty')
    documents.setContent(second.docId, 'second dirty')
    api.doc.close.mockRejectedValueOnce(new Error('recovery drop EACCES'))
    expect(await documents.closeAll()).toBe(false)
    expect(documents.state.tabs).toHaveLength(2)
    for (const tab of documents.state.tabs) {
      expect(tab.closing).toBe(false)
      expect(tab.errorMessage).toBeTruthy()
    }
    documents.setContent(second.docId, 'editable after failure')
    expect(second.content).toBe('editable after failure')
    await vi.advanceTimersByTimeAsync(1500)
    expect(api.recovery.write).toHaveBeenCalledWith(
      expect.objectContaining({ docId: first.docId, content: 'first dirty' })
    )
    expect(await documents.save(second.docId)).toBe(true)
    expect(second.savedContent).toBe('editable after failure')
  })

  it('ошибка удаления исходного recovery видна и не отклоняет успешное восстановление', async () => {
    const api = createFakeApi()
    const copies = new Map<string, string>([['123e4567-e89b-42d3-a456-426614174099', 'recovered']])
    api.recovery.write.mockImplementation(async (request: { docId: string; content: string }) => {
      copies.set(request.docId, request.content)
      return { ok: true }
    })
    api.recovery.drop.mockRejectedValue(new Error('EACCES'))
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.restoreRecovery({
      docId: '123e4567-e89b-42d3-a456-426614174099',
      path: null,
      displayName: 'Recovered',
      content: 'recovered',
      baseHash: null,
      mtimeMs: null,
      eol: 'lf',
      bom: false,
      savedAt: 1,
      size: 9,
      sequence: 1
    })
    expect(tab.recoveryError).toBe('recoveryDropFailed')
    expect(tab.saveState).toBe('dirty')
    expect(tab.content).toBe('recovered')
    expect(copies.size).toBe(2)
  })
  it('подтверждает отправленный снимок, не новые правки', async () => {
    const api = createFakeApi()
    const write = deferred<SaveResult>()
    api.doc.save.mockImplementationOnce(() => write.promise)
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew('base')
    tab.path = '/tmp/a.mmd'
    documents.setContent(tab.docId, 'sent')
    const saving = documents.save(tab.docId)
    await vi.advanceTimersByTimeAsync(0)
    documents.setContent(tab.docId, 'newer')
    write.resolve(savedResult)
    expect(await saving).toBe(true)
    expect(tab.savedContent).toBe('sent')
    expect(tab.content).toBe('newer')
    expect(tab.saveState).toBe('dirty')
    expect(api.recovery.drop).not.toHaveBeenCalled()
    expect(api.doc.setDirty).toHaveBeenLastCalledWith(tab.docId, true)
  })

  it('не переносит deadline при непрерывном вводе', async () => {
    const api = createFakeApi()
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew()
    for (let index = 0; index < 20; index++) {
      documents.setContent(tab.docId, `edit-${index}`)
      await vi.advanceTimersByTimeAsync(500)
    }
    expect(api.recovery.write).toHaveBeenCalledTimes(1)
    expect(api.recovery.write).toHaveBeenCalledWith(expect.objectContaining({ content: 'edit-19' }))
  })

  it('переносит recovery только после подтверждения новой копии', async () => {
    const api = createFakeApi()
    const write = deferred<RecoveryWriteResult>()
    api.recovery.write.mockImplementationOnce(() => write.promise)
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const entry: RecoveryEntry = {
      docId: '123e4567-e89b-42d3-a456-426614174000',
      path: null,
      displayName: 'Recovered',
      savedAt: 1,
      size: 4,
      content: 'text',
      baseHash: null,
      mtimeMs: null,
      eol: 'lf',
      bom: false,
      sequence: 1
    }
    const restoring = documents.restoreRecovery(entry)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.recovery.drop).not.toHaveBeenCalled()
    write.resolve({ ok: true })
    const tab = await restoring
    expect(tab.saveState).toBe('dirty')
    expect(api.recovery.write).toHaveBeenCalledWith(
      expect.objectContaining({ docId: tab.docId, content: entry.content })
    )
    expect(api.recovery.drop).toHaveBeenCalledWith(entry.docId)
  })

  it('сохраняет исходный recovery и локальный текст при ошибке', async () => {
    const api = createFakeApi()
    api.recovery.write.mockResolvedValue({ ok: false, code: 'WRITE_FAILED' })
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew('base')
    documents.setContent(tab.docId, 'local')
    tab.pendingDisk = disk()
    await documents.resolveConflict(tab.docId, 'reload')
    expect(tab.content).toBe('local')
    expect(tab.recoveryError).toBeTruthy()
    expect(api.recovery.drop).not.toHaveBeenCalled()
  })

  it('применяет UTF-8 byte limit и не удаляет последнюю копию', async () => {
    const api = createFakeApi()
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew()
    documents.setContent(tab.docId, 'small')
    await vi.advanceTimersByTimeAsync(1500)
    documents.setContent(tab.docId, 'я'.repeat(MAX_RECOVERY_BYTES / 2 + 1))
    await vi.advanceTimersByTimeAsync(1500)
    expect(api.recovery.write).toHaveBeenCalledTimes(1)
    expect(api.recovery.drop).not.toHaveBeenCalled()
    expect(tab.recoveryError).toBe('recoveryOversize')
  })

  it('последовательно выполняет Save, Save As, Close; закрытие проверяет новые правки', async () => {
    const api = createFakeApi({ confirmUnsaved: 'save' })
    const write = deferred<SaveResult>()
    api.doc.save.mockImplementationOnce(() => write.promise)
    api.doc.saveAs.mockResolvedValue({ ...savedResult, path: '/tmp/b.mmd' } as SaveResult)
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew('base')
    tab.path = '/tmp/a.mmd'
    documents.setContent(tab.docId, 'sent')
    const saving = documents.save(tab.docId)
    const saveAs = documents.saveAs(tab.docId)
    await vi.advanceTimersByTimeAsync(0)
    expect(api.doc.saveAs).not.toHaveBeenCalled()
    documents.setContent(tab.docId, 'newer')
    write.resolve(savedResult)
    await saving
    await saveAs
    expect(tab.path).toBe('/tmp/b.mmd')
    expect(tab.savedContent).toBe('newer')
    expect(await documents.close(tab.docId)).toBe(true)
    expect(api.doc.close).toHaveBeenCalledTimes(1)
  })

  it('не закрывает документ с правками, появившимися во время Save из Close', async () => {
    const api = createFakeApi({ confirmUnsaved: 'save' })
    const write = deferred<SaveResult>()
    api.doc.save.mockImplementationOnce(() => write.promise)
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew('base')
    tab.path = '/tmp/a.mmd'
    documents.setContent(tab.docId, 'sent')
    const closing = documents.close(tab.docId)
    await vi.advanceTimersByTimeAsync(0)
    documents.setContent(tab.docId, 'newer')
    write.resolve(savedResult)
    expect(await closing).toBe(false)
    expect(api.doc.close).not.toHaveBeenCalled()
  })

  it('подтверждение keep относится к D1, а не к новой D2', async () => {
    const api = createFakeApi({
      saveResult: {
        ok: false,
        code: 'CONFLICT',
        message: 'D2',
        conflict: disk({ hash: 'c'.repeat(64), mtimeMs: 3 })
      }
    })
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.createNew('base')
    tab.path = '/tmp/a.mmd'
    documents.setContent(tab.docId, 'local')
    tab.pendingDisk = disk({ hash: 'b'.repeat(64), mtimeMs: 2 })
    await documents.resolveConflict(tab.docId, 'keep')
    tab.pendingDisk = disk({ hash: 'c'.repeat(64), mtimeMs: 3 })
    expect(await documents.save(tab.docId)).toBe(false)
    expect(api.doc.save).toHaveBeenCalledWith(
      expect.objectContaining({ expectedHash: 'b'.repeat(64), expectedMtimeMs: 2 })
    )
    expect(api.doc.save.mock.calls[0]?.[0]).not.toHaveProperty('force')
    expect(tab.content).toBe('local')
    expect(tab.confirmedDisk).toBeNull()
  })
})

describe('documentStore', () => {
  it('не возвращает legacy blockIndex в live session', async () => {
    const api = createFakeApi()
    api.doc.openPath.mockResolvedValue(snapshot({ path: '/tmp/work.mmd', content: 'flowchart TD' }))
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.openPath('/tmp/work.mmd', true, {
      blockIndex: 5,
      cursor: { line: 1, column: 1 },
      scroll: { top: 0, left: 0 },
      preview: { mode: 'fit', zoom: 1, x: 0, y: 0 }
    })
    expect(tab?.view.blockIndex).toBeUndefined()
    expect((await documents.sessionPaths()).views?.[0]?.view.blockIndex).toBeUndefined()
  })

  it('external reload обновляет content/revision, сохраняя Mermaid view', async () => {
    const api = createFakeApi()
    api.doc.openPath.mockResolvedValue(
      snapshot({
        path: '/tmp/work.mmd',
        content: 'flowchart TD'
      })
    )
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = (await documents.openPath('/tmp/work.mmd'))!
    tab.view.scroll.top = 100
    documents.applyExternalContent(tab.docId, disk({ content: 'flowchart LR' }))
    expect(tab.content).toBe('flowchart LR')
    expect(tab.editorRevision).toBe(1)
    expect(tab.view.scroll.top).toBe(100)
    expect((await documents.sessionPaths()).views?.[0]?.view.blockIndex).toBeUndefined()
  })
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

  it('конфликт новой цели Save As не помечает исходный файл изменённым на диске', async () => {
    const fake = createFakeApi()
    fake.doc.saveAs.mockResolvedValueOnce({ ok: false, code: 'CONFLICT', message: 'conflict' })
    store = createDocumentStore(fake as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await store.createNew('base')
    tab.path = '/tmp/a.mmd'
    store.setContent(tab.docId, 'local')
    expect(await store.saveAs(tab.docId)).toBe(false)
    expect(tab).toMatchObject({
      path: '/tmp/a.mmd',
      content: 'local',
      saveState: 'dirty',
      diskState: 'ok',
      pendingDisk: null,
      errorMessage: 'conflict'
    })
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
    const session = await store.sessionPaths()
    expect(session.openPaths).toEqual(['/tmp/a.mmd'])
    expect(session.activePath).toBe('/tmp/a.mmd')
  })
})
