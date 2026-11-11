// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type {
  DiskSnapshot,
  DocumentSnapshot,
  SaveResult,
  RecoveryEntry,
  RecoveryWriteResult,
  RecoveryWriteRequest,
  SaveRequest
} from '@shared/ipc'
import { MAX_RECOVERY_BYTES } from '@shared/constants'
import { createDocumentStore, type DocumentStore } from '@renderer/stores/documentStore'

const HASH = 'a'.repeat(64)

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
      openDialog: vi.fn(async () => []),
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
    export: { svg: vi.fn(), png: vi.fn() }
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
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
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

describe('регрессии сохранения и recovery', () => {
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
  it.each([
    { content: '```mermaid\nflowchart TD\n```\n', index: 0 },
    { content: '```mermaid\nflowchart TD\n```\n```mermaid\nsequenceDiagram\n```\n', index: 1 },
    { content: '# No diagrams', index: 0 }
  ])('ограничивает session blockIndex числом реально открытых блоков: $index', async ({ content, index }) => {
    const api = createFakeApi()
    api.doc.openPath.mockResolvedValue(snapshot({ path: '/tmp/work.md', format: 'markdown', content }))
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = await documents.openPath('/tmp/work.md', true, {
      blockIndex: 5,
      cursor: { line: 1, column: 1 },
      scroll: { top: 0, left: 0 },
      preview: { mode: 'fit', zoom: 1, x: 0, y: 0 }
    })
    expect(tab?.selectedBlock).toBe(index)
    expect(tab?.view.blockIndex).toBe(index)
    expect(documents.sessionPaths().views?.[0]?.view.blockIndex).toBe(index)
  })

  it('external reload синхронно сбрасывает runtime и session blockIndex', async () => {
    const api = createFakeApi()
    api.doc.openPath.mockResolvedValue(
      snapshot({
        path: '/tmp/work.md',
        format: 'markdown',
        content: '```mermaid\nflowchart TD\n```\n```mermaid\nsequenceDiagram\n```\n'
      })
    )
    const documents = createDocumentStore(api as unknown as Parameters<typeof createDocumentStore>[0])
    const tab = (await documents.openPath('/tmp/work.md'))!
    tab.selectedBlock = tab.view.blockIndex = 1
    documents.applyExternalContent(tab.docId, disk({ content: '```mermaid\nflowchart LR\n```\n' }))
    expect(tab.selectedBlock).toBe(0)
    expect(tab.view.blockIndex).toBe(0)
    expect(documents.sessionPaths().views?.[0]?.view.blockIndex).toBe(0)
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
