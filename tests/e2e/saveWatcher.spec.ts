import { test, expect } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { messages } from '../../src/shared/i18n'
import { launchApp, activeTab, quitApp, type AppState, type LaunchedApp } from './helpers'

type Hooks = {
  openPath: (path: string) => Promise<{ docId: string } | null>
  getState: () => AppState
  save: () => Promise<boolean>
  saveAs: () => Promise<boolean>
}
type RendererProbe = {
  __MDE_TEST__: Hooks
  saveResult?: boolean | 'rejected'
  canceledSaveAs?: boolean
  reservationResult?: boolean
  missingReason?: string
}
type RenameProbe = { reached: boolean; release: () => void; restore: () => void }
type SaveBarrier = RenameProbe & {
  io: {
    targetOpens: number
    temp: 'not-started' | 'opening' | 'opened' | 'failed'
    rename: 'not-started' | 'pending' | 'succeeded' | 'failed'
    mismatch?: { sameDirectory: boolean; sameName: boolean; equivalent: boolean }
    targetOpenError?: string
    tempOpenError?: string
    renameError?: string
  }
}
type WatcherProbe = { watcher?: import('chokidar').FSWatcher; ready?: Promise<void> }

async function installBarrier(
  run: LaunchedApp,
  target: string,
  fail = false,
  watchError = false
): Promise<void> {
  await run.app.evaluate(
    (_electron, { target, fail, watchError }) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const path = process.getBuiltinModule('node:path') as typeof import('node:path')
      const open = fs.promises.open
      const original = fs.promises.rename
      const stat = fs.promises.stat
      const io: SaveBarrier['io'] = { targetOpens: 0, temp: 'not-started', rename: 'not-started' }
      const errorCode = (error: unknown) => {
        const code = (error as NodeJS.ErrnoException)?.code
        return code && /^E[A-Z0-9_]{1,32}$/.test(code) ? code : 'UNKNOWN'
      }
      let release!: () => void
      const completion = new Promise<void>((resolve) => {
        release = resolve
      })
      const probe: SaveBarrier = {
        io,
        reached: false,
        release,
        restore: () => {
          fs.promises.open = open
          fs.promises.rename = original
          fs.promises.stat = stat
        }
      }
      ;(globalThis as unknown as { renameProbe: SaveBarrier }).renameProbe = probe
      const tempPrefix = path.join(path.dirname(target), `.${path.basename(target)}.`)
      fs.promises.open = async (...args) => {
        const file = String(args[0])
        const temp = file.startsWith(tempPrefix) && file.endsWith('.tmp')
        if (!temp && file !== target) return open(...args)
        if (temp) io.temp = 'opening'
        else io.targetOpens++ // Включая чтения watcher.
        try {
          const handle = await open(...args)
          if (temp) io.temp = 'opened'
          return handle
        } catch (error) {
          if (temp) io.temp = 'failed'
          io[temp ? 'tempOpenError' : 'targetOpenError'] = errorCode(error)
          throw error
        }
      }
      fs.promises.rename = async (...args) => {
        const dest = String(args[1])
        // Не смешиваем запись документа с фоновыми rename recovery и settings.
        if (dest !== target && !/\.(mmd|mermaid)$/i.test(dest)) return original(...args)
        if (dest !== target) {
          io.mismatch = {
            sameDirectory: path.dirname(dest) === path.dirname(target),
            sameName: path.basename(dest) === path.basename(target),
            equivalent: path.relative(target, dest) === ''
          }
        }
        if (watchError && dest === target) {
          const watcher = (globalThis as unknown as { watcherProbe: WatcherProbe }).watcherProbe.watcher
          if (!watcher) throw new Error('Не найден настоящий FSWatcher')
          watcher.emit('error', Object.assign(new Error('ENOSPC watcher repair1'), { code: 'ENOSPC' }))
        }
        io.rename = 'pending'
        try {
          await original(...args)
          io.rename = 'succeeded'
        } catch (error) {
          io.rename = 'failed'
          io.renameError = errorCode(error)
          throw error
        }
        if (dest !== target) return
        const pause = async () => {
          probe.reached = true
          await completion
          if (fail) throw Object.assign(new Error('post-rename fault'), { code: 'EACCES' })
        }
        // На Windows очередь watcher защищает сам rename. Удерживаем Save на следующем
        // stat документа, когда замена завершена и watcher снова может читать цель.
        if (process.platform !== 'win32' || dest.endsWith('.json')) return pause()
        fs.promises.stat = (async (...args: Parameters<typeof stat>) => {
          if (String(args[0]) === target) {
            fs.promises.stat = stat
            await pause()
          }
          return stat(...args)
        }) as typeof stat
      }
      process.env['MDE_E2E_SAVE_PATH'] = target
    },
    { target, fail, watchError }
  )
}

async function captureWatcher(run: LaunchedApp): Promise<void> {
  await run.app.evaluate(() => {
    const { EventEmitter } = process.getBuiltinModule('node:events') as typeof import('node:events')
    const original = EventEmitter.prototype.on
    const probe: WatcherProbe = {}
    ;(globalThis as unknown as { watcherProbe: WatcherProbe }).watcherProbe = probe
    EventEmitter.prototype.on = function (...args) {
      const result = original.apply(this, args)
      if (args[0] === 'error' && 'getWatched' in this && typeof this.getWatched === 'function') {
        EventEmitter.prototype.on = original
        probe.watcher = this as import('chokidar').FSWatcher
        probe.ready = new Promise<void>((resolve) => this.once('ready', resolve))
      }
      return result
    }
  })
}

async function releaseBarrier(run: LaunchedApp, discard = false): Promise<void> {
  // Ограниченное и непадающее снятие: иначе finally не дойдёт до close() и
  // приложение останется жить, блокируя завершение воркера Playwright.
  await Promise.race([
    run.app
      .evaluate((_electron, discard) => {
        const probe = (globalThis as unknown as { renameProbe?: RenameProbe }).renameProbe
        probe?.release()
        probe?.restore()
        if (discard) process.env['MDE_E2E_CONFIRM'] = 'discard'
      }, discard)
      .catch(() => undefined),
    new Promise((resolve) => setTimeout(resolve, 5_000))
  ])
}

const saveErrors = Object.entries(messages).filter(
  ([key]) => key.startsWith('SAVE_') || ['INVALID_REQUEST', 'formatMismatch', 'targetBusy'].includes(key)
)

type SaveSnapshot = { id: string; source: string; sent: string; saveAll: boolean }

function readSaveState({ page }: LaunchedApp, snapshot: SaveSnapshot) {
  return page.evaluate(
    ({ id, source, sent, saveAll, saveErrors }) => {
      const probe = window as unknown as RendererProbe
      const { tabs, activeId } = probe.__MDE_TEST__.getState()
      const tab = tabs.find((item) => item.docId === id)
      const status = document.querySelector('[role="dialog"][aria-label="Статус"]')
      const alert = document.querySelector('.error-panel__text')?.textContent
      // Наружу не передаём ни tab, ни текст ошибки: это может быть ошибка разбора диаграммы.
      return {
        saveResult: saveAll ? (status ? 'status' : 'pending') : (probe.saveResult ?? 'pending'),
        active: activeId === id,
        sourceMatches: tab?.path === source,
        contentMatches: tab?.content === sent,
        saveState: tab?.saveState ?? null,
        diskState: tab?.diskState ?? null,
        errorKey: alert
          ? (saveErrors.find(([, pair]) => pair.some((text) => text === alert))?.[0] ?? 'other')
          : null
      }
    },
    { ...snapshot, saveErrors }
  )
}

async function waitForSaveBarrier(run: LaunchedApp, snapshot: SaveSnapshot): Promise<void> {
  const started = Date.now()
  const readMain = () =>
    run.app.evaluate(() => {
      const { reached, io } = (globalThis as unknown as { renameProbe: SaveBarrier }).renameProbe
      return { reached, io }
    })
  // Сохраняем ответы независимо: зависший процесс не должен скрыть состояние второго.
  const last: {
    main?: Awaited<ReturnType<typeof readMain>> & { atMs: number }
    renderer?: Awaited<ReturnType<typeof readSaveState>> & { atMs: number }
  } = {}
  const sample = () => [
    readMain().then((state) => {
      last.main = { ...state, atMs: Date.now() - started }
    }),
    readSaveState(run, snapshot).then((state) => {
      last.renderer = { ...state, atMs: Date.now() - started }
    })
  ]
  try {
    await expect
      .poll(
        async () => {
          await Promise.all(sample())
          if (last.renderer?.saveResult !== 'pending') {
            throw new Error('Сохранение завершилось до снятия post-rename барьера')
          }
          return last.main?.reached
        },
        { timeout: 45_000 }
      )
      .toBe(true)
  } catch (error) {
    // Ответ Main мог предшествовать ошибке, которую уже увидел Renderer в том же цикле.
    await Promise.race([Promise.allSettled(sample()), new Promise((resolve) => setTimeout(resolve, 1_000))])
    const body = JSON.stringify({ elapsedMs: Date.now() - started, ...last })
    console.error('post-rename barrier:', body)
    await test
      .info()
      .attach('save-barrier', { body, contentType: 'application/json' })
      .catch(() => {
        console.error('Не удалось приложить save-barrier к отчёту')
      })
    throw error
  }
}

async function classified(run: LaunchedApp, docId: string, size: number): Promise<void> {
  // Запись лога выполняется после синхронной классификации уже прочитанного snapshot.
  await expect
    .poll(async () => {
      const text = await fs.readFile(path.join(run.userData, 'logs', 'main.log'), 'utf8').catch(() => '')
      return text
        .split('\n')
        .filter(Boolean)
        .map((line) => JSON.parse(line) as { event: string; data?: { docId: string; size: number } })
        .some(
          (entry) =>
            entry.event === 'watch.changed' &&
            entry.data?.docId === docId.slice(0, 8) &&
            entry.data.size === size
        )
    })
    .toBe(true)
}

if (process.platform === 'win32') {
  test('Windows: открытая цель, исчерпание попыток и освобождение после первого EPERM', async () => {
    const run = await launchApp()
    const { page, app } = run
    const target = path.join(await fs.realpath(run.workDir), 'blocked.mmd')
    const base = 'flowchart TD\n A-->BASE'
    const local = 'flowchart TD\n A-->LOCAL'
    const save = () => page.evaluate(() => (window as unknown as RendererProbe).__MDE_TEST__.save())
    try {
      await fs.writeFile(target, base)
      await page.evaluate((file) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(file), target)
      await page.locator('.cm-content').fill(local)
      // Внешний процесс удерживает файл на протяжении всей первой команды.
      const reader = await fs.open(target, 'r')
      try {
        expect(await save()).toBe(false)
        expect(await activeTab(page)).toMatchObject({ content: local, saveState: 'error' })
        expect(await fs.readFile(target, 'utf8')).toBe(base)
        expect(await fs.readdir(run.workDir)).toEqual(['blocked.mmd'])
        await expect
          .poll(async () => {
            const log = await fs.readFile(path.join(run.userData, 'logs', 'main.log'), 'utf8')
            return log
              .trim()
              .split('\n')
              .map((line) => JSON.parse(line))
              .filter((entry) => entry.event === 'doc.rename_failed')
              .map((entry) => [entry.data.attempt, entry.data.code])
          })
          .toEqual([1, 2, 3, 4, 5, 6].map((attempt) => [attempt, 'EPERM']))
      } finally {
        await reader.close()
      }
      // Перехват только наблюдает системную ошибку и закрывает реальный дескриптор.
      await app.evaluate(async (_, target) => {
        const fs = process.getBuiltinModule('node:fs')!.promises
        const original = fs.rename
        const handle = await fs.open(target, 'r')
        const attempts: string[] = []
        Object.assign(globalThis, { attempts })
        fs.rename = async (...args) => {
          if (String(args[1]) !== target) return original(...args)
          try {
            await original(...args)
            attempts.push('ok')
          } catch (error) {
            attempts.push((error as NodeJS.ErrnoException).code ?? 'unknown')
            throw error
          } finally {
            if (attempts.length === 1) await handle.close()
          }
        }
      }, target)
      expect(await save()).toBe(true)
      const attempts = await app.evaluate(() => (globalThis as unknown as { attempts: string[] }).attempts)
      expect(attempts[0]).toBe('EPERM')
      expect(attempts.at(-1)).toBe('ok')
      expect(attempts.length).toBeLessThanOrEqual(6)
      expect(await activeTab(page)).toMatchObject({ content: local, saveState: 'clean', diskState: 'ok' })
      expect(await fs.readFile(target, 'utf8')).toBe(local)
      expect(await fs.readdir(run.workDir)).toEqual(['blocked.mmd'])
    } finally {
      await run.close()
    }
  })
}

for (const external of [false, true]) {
  test(`repair1: настоящий watcher error перед own observation, external=${external}`, async () => {
    const run = await launchApp()
    const { page, app } = run
    try {
      const file = path.join(await fs.realpath(run.workDir), 'error.mmd')
      await fs.writeFile(file, 'flowchart TD\n A-->BASE')
      await captureWatcher(run)
      await page.evaluate((file) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(file), file)
      await app.evaluate(async () => {
        const probe = (globalThis as unknown as { watcherProbe: WatcherProbe }).watcherProbe
        if (!probe.watcher || !probe.ready) throw new Error('Не найден настоящий FSWatcher')
        await probe.ready
      })
      const id = (await activeTab(page)).docId
      const own = 'flowchart LR\n A-->OWN_SNAPSHOT'
      await page.locator('.cm-content').fill(own)
      await installBarrier(run, file, false, true)
      await page.evaluate(() => {
        const probe = window as unknown as RendererProbe
        void probe.__MDE_TEST__.save().then((result) => {
          probe.saveResult = result
        })
      })
      await expect
        .poll(
          () =>
            app.evaluate(() => (globalThis as unknown as { renameProbe: RenameProbe }).renameProbe.reached),
          { timeout: 45_000 }
        )
        .toBe(true)
      await classified(run, id, Buffer.byteLength(own))
      expect(await fs.readFile(file, 'utf8')).toBe(own)
      if (external) {
        await fs.writeFile(file, 'flowchart TD\n A-->EXTERNAL_D2')
        await classified(run, id, Buffer.byteLength('flowchart TD\n A-->EXTERNAL_D2'))
      }
      await releaseBarrier(run)
      await expect(
        page.locator('.toast').filter({ hasText: 'Не удалось отслеживать изменения файла' })
      ).toBeVisible()
      await expect.poll(() => page.evaluate(() => (window as unknown as RendererProbe).saveResult)).toBe(true)
      expect(await activeTab(page)).toMatchObject({
        content: own,
        saveState: external ? 'dirty' : 'clean',
        diskState: external ? 'external-change' : 'ok'
      })
      const conflict = page.getByRole('dialog', { name: 'Файл изменён на диске', exact: true })
      if (external) {
        await expect(conflict).toContainText('EXTERNAL_D2')
        await conflict.getByRole('button', { name: /Перезагрузить с диска/ }).click()
        await expect(page.locator('.cm-content')).toContainText('EXTERNAL_D2')
      }
      await expect(conflict).toHaveCount(0)
      await page.getByRole('button', { name: 'Настройки', exact: true }).click()
      await expect(page.locator('#font-size')).toBeVisible()
    } finally {
      await releaseBarrier(run)
      await run.close()
    }
  })
}

test('repair1: настоящий missing → rename сохраняет dirty текст, recovery, Undo и наблюдение нового пути', async () => {
  const run = await launchApp()
  const { page, app } = run
  try {
    const root = await fs.realpath(run.workDir)
    const watched = path.join(root, 'watched'),
      outside = path.join(root, 'outside')
    await fs.mkdir(watched)
    await fs.mkdir(outside)
    const source = path.join(watched, 'a.mmd'),
      intermediate = path.join(outside, 'a.mmd'),
      target = path.join(watched, 'b.mmd')
    const base = 'flowchart TD\n A-->BASE',
      local = 'flowchart LR\n A-->LOCAL'
    await fs.writeFile(source, base)
    const identity = await fs.stat(source)
    await page.evaluate((file) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(file), source)
    const id = (await activeTab(page)).docId
    await page.locator('.cm-content').fill(local)
    await fs.rename(source, intermediate)
    await expect.poll(async () => (await activeTab(page)).diskState).toBe('deleted')
    await expect(page.getByRole('button', { name: 'Указать перемещённый файл…', exact: true })).toBeVisible()
    await fs.rename(intermediate, target)
    expect((await fs.stat(target)).ino).toBe(identity.ino)
    await expect.poll(async () => (await activeTab(page)).path).toBe(target)
    expect(await activeTab(page)).toMatchObject({ content: local, saveState: 'dirty', diskState: 'ok' })
    await expect(page.locator('.cm-content')).toContainText('LOCAL')
    await expect(page.getByRole('button', { name: 'Указать перемещённый файл…', exact: true })).toHaveCount(0)
    await expect
      .poll(() => page.evaluate(async (id) => (await window.api.recovery.read(id))?.content, id))
      .toBe(local)
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.isVisible())!
        .webContents.send('menu:command', { command: 'edit.undo' })
    )
    await expect.poll(async () => (await activeTab(page)).content).toBe(base)
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.isVisible())!
        .webContents.send('menu:command', { command: 'edit.redo' })
    )
    await expect.poll(async () => (await activeTab(page)).content).toBe(local)
    await fs.writeFile(target, 'flowchart TD\n A-->AFTER_REBIND_D2')
    const conflict = page.getByRole('dialog', { name: 'Файл изменён на диске', exact: true })
    await expect(conflict).toContainText('AFTER_REBIND_D2')
    await conflict.getByRole('button', { name: /Перезагрузить с диска/ }).click()
    await expect(page.locator('.cm-content')).toContainText('AFTER_REBIND_D2')
    await expect(conflict).toHaveCount(0)
  } finally {
    await run.close()
  }
})

test('repair2: rename после временной reservation повторяется; Save пишет новый путь, не воссоздавая старый', async () => {
  const run = await launchApp()
  const { page, app } = run
  const release = () =>
    Promise.race([
      app
        .evaluate(() => {
          const probe = (globalThis as unknown as { reservationProbe?: RenameProbe }).reservationProbe
          probe?.release()
          probe?.restore()
        })
        .catch(() => undefined),
      new Promise((resolve) => setTimeout(resolve, 5_000))
    ])
  try {
    const root = await fs.realpath(run.workDir),
      watched = path.join(root, 'watched')
    await fs.mkdir(watched)
    const source = path.join(watched, 'a.mmd'),
      target = path.join(watched, 'b.mmd'),
      other = path.join(root, 'other.mmd')
    const base = 'flowchart TD\n A-->BASE',
      local = 'flowchart LR\n A-->LOCAL'
    await fs.writeFile(source, base)
    await fs.writeFile(other, 'flowchart TD\n A-->OTHER')
    await page.evaluate((file) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(file), other)
    const otherId = (await activeTab(page)).docId
    await page.evaluate((file) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(file), source)
    const id = (await activeTab(page)).docId
    await page.locator('.cm-content').fill(local)
    await app.evaluate((_electron, target) => {
      const fs = process.getBuiltinModule('node:fs') as typeof import('node:fs')
      const path = process.getBuiltinModule('node:path') as typeof import('node:path')
      const original = fs.promises.open
      let release!: () => void
      const completion = new Promise<void>((resolve) => {
        release = resolve
      })
      const probe: RenameProbe = {
        reached: false,
        release,
        restore: () => {
          fs.promises.open = original
        }
      }
      ;(globalThis as unknown as { reservationProbe: RenameProbe }).reservationProbe = probe
      // Настоящий Save As уже владеет reservation, но ещё не создал temp и не изменил target.
      fs.promises.open = async (...args) => {
        if (
          String(args[0]).startsWith(path.join(path.dirname(target), `.${path.basename(target)}.`)) &&
          String(args[0]).endsWith('.tmp')
        ) {
          probe.reached = true
          await completion
          throw Object.assign(new Error('repair2 release reservation'), { code: 'EACCES' })
        }
        return original(...args)
      }
      process.env['MDE_E2E_SAVE_PATH'] = target
    }, target)
    await page.evaluate(
      ({ id, otherId }) => {
        const probe = window as unknown as RendererProbe
        window.api.doc.onMissing((event) => {
          if (event.docId === id) probe.missingReason = event.reason
        })
        void window.api.doc
          .saveAs({
            docId: otherId,
            content: 'flowchart TD\n A-->OTHER',
            eol: 'lf',
            bom: false,
            format: 'mermaid'
          })
          .then((result) => {
            probe.reservationResult = result.ok
          })
      },
      { id, otherId }
    )
    await expect
      .poll(() =>
        app.evaluate(
          () => (globalThis as unknown as { reservationProbe: RenameProbe }).reservationProbe.reached
        )
      )
      .toBe(true)
    await fs.rename(source, target)
    const before = await fs.stat(target)
    await expect
      .poll(() => page.evaluate(() => (window as unknown as RendererProbe).missingReason))
      .toBe('renamed')
    await expect(page.getByRole('button', { name: 'Указать перемещённый файл…', exact: true })).toBeVisible()
    expect(await activeTab(page)).toMatchObject({
      path: source,
      content: local,
      saveState: 'dirty',
      diskState: 'deleted'
    })
    await release()
    await expect
      .poll(() => page.evaluate(() => (window as unknown as RendererProbe).reservationResult))
      .toBe(false)
    // Новое native событие, а не изменение candidate или искусственная публикация rebound.
    await fs.writeFile(path.join(watched, 'noise.mmd'), 'noise')
    await expect.poll(async () => (await activeTab(page)).path).toBe(target)
    expect(await activeTab(page)).toMatchObject({ content: local, saveState: 'dirty', diskState: 'ok' })
    expect(await fs.readFile(target, 'utf8')).toBe(base)
    const after = await fs.stat(target)
    expect({ ino: after.ino, mtimeMs: after.mtimeMs }).toEqual({ ino: before.ino, mtimeMs: before.mtimeMs })
    await expect(page.locator('.cm-content')).toContainText('LOCAL')
    await expect(page.getByRole('button', { name: 'Указать перемещённый файл…', exact: true })).toHaveCount(0)
    await expect
      .poll(() => page.evaluate(async (id) => (await window.api.recovery.read(id))?.content, id))
      .toBe(local)
    expect(await page.evaluate(() => (window as unknown as RendererProbe).__MDE_TEST__.save())).toBe(true)
    expect(await fs.readFile(target, 'utf8')).toBe(local)
    await expect(fs.stat(source)).rejects.toMatchObject({ code: 'ENOENT' })
    await page.locator('.cm-content').fill('flowchart LR\n A-->LOCAL_AFTER_SAVE')
    await fs.writeFile(target, 'flowchart TD\n A-->EXTERNAL_AFTER_RETRY')
    const conflict = page.getByRole('dialog', { name: 'Файл изменён на диске', exact: true })
    await expect(conflict).toContainText('EXTERNAL_AFTER_RETRY')
    await conflict.getByRole('button', { name: /Перезагрузить с диска/ }).click()
    await expect(page.locator('.cm-content')).toContainText('EXTERNAL_AFTER_RETRY')
    await expect(conflict).toHaveCount(0)
  } finally {
    await release()
    await run.close()
  }
})

async function verifyKeptVersion(
  run: LaunchedApp,
  id: string,
  target: string,
  sent: string,
  saveAll: boolean
) {
  const { page, app } = run
  const recovery = () => page.evaluate(async (id) => (await window.api.recovery.read(id))?.content, id)
  await expect.poll(recovery).toBe(sent)
  await expect(page.locator('.tab__dirty')).toHaveCount(1)
  // Отменённый Save As в той же очереди завершается только после Close/Cancel.
  await page.evaluate(() => {
    const probe = window as unknown as RendererProbe
    const unsubscribe = window.api.app.onMenuCommand(({ command }) => {
      if (command !== 'file.closeTab') return
      unsubscribe()
      void probe.__MDE_TEST__.saveAs().then((result) => {
        probe.canceledSaveAs = !result
      })
    })
  })
  await app.evaluate(({ BrowserWindow }) => {
    process.env['MDE_E2E_CONFIRM'] = 'cancel'
    process.env['MDE_E2E_CANCEL_SAVE'] = '1'
    BrowserWindow.getAllWindows()
      .find((win) => win.isVisible())!
      .webContents.send('menu:command', { command: 'file.closeTab' })
  })
  await expect.poll(() => page.evaluate(() => (window as unknown as RendererProbe).canceledSaveAs)).toBe(true)
  expect(await activeTab(page)).toMatchObject({
    docId: id,
    path: target,
    content: sent,
    diskState: 'external-change',
    saveState: 'dirty'
  })
  expect(await recovery()).toBe(sent)
  expect(await fs.readFile(target, 'utf8')).toBe('flowchart TD\n A-->LATER_EXTERNAL_D3')
  await app.evaluate(() => {
    process.env['MDE_E2E_CONFIRM'] = 'save'
    delete process.env['MDE_E2E_CANCEL_SAVE']
  })
  await fs.writeFile(target, 'flowchart TD\n A-->AFTER_KEEP_D4')
  const conflict = page.getByRole('dialog', { name: 'Файл изменён на диске', exact: true })
  await expect(conflict).toContainText('AFTER_KEEP_D4')
  expect((await activeTab(page)).content).toBe(sent)
  await conflict.getByRole('button', { name: /Оставить мою версию/ }).click()
  await expect(conflict).toHaveCount(0)
  if (saveAll) {
    await app.evaluate(({ BrowserWindow }) =>
      BrowserWindow.getAllWindows()
        .find((win) => win.isVisible())!
        .webContents.send('menu:command', { command: 'file.saveAll' })
    )
    await expect(page.getByRole('dialog', { name: 'Статус', exact: true })).toBeVisible()
    expect(await activeTab(page)).toMatchObject({ content: sent, saveState: 'clean', diskState: 'ok' })
    expect(await fs.readFile(target, 'utf8')).toBe(sent)
    await expect.poll(recovery).toBeUndefined()
  }
  await quitApp(run)
  expect(await fs.readFile(target, 'utf8')).toBe(sent)
  const restarted = await launchApp({ userData: run.userData })
  try {
    expect(await activeTab(restarted.page)).toMatchObject({
      path: target,
      content: sent,
      saveState: 'clean',
      diskState: 'ok'
    })
    expect(await restarted.page.evaluate(() => window.api.recovery.list())).toEqual([])
  } finally {
    await restarted.close()
  }
}

for (const mode of ['save', 'saveAll', 'saveAsSame', 'saveAsNew'] as const) {
  for (const scenario of ['own', 'external', 'newer', 'failure'] as const) {
    test(`${mode}: post-rename barrier, ${scenario}, конфликт и доступность UI`, async () => {
      const run = await launchApp()
      const { page, app } = run
      try {
        const file = path.join(run.workDir, 'source.mmd')
        await fs.writeFile(file, 'flowchart TD\n A-->BASE')
        // Как в FileService: для существующего файла realpath берётся от него, не только от каталога.
        const source = await fs.realpath(file)
        const target = mode === 'saveAsNew' ? path.join(path.dirname(source), 'target.mmd') : source
        const id = await page.evaluate(
          async (file) => (await (window as unknown as RendererProbe).__MDE_TEST__.openPath(file))?.docId,
          source
        )
        if (!id) throw new Error('Не удалось открыть исходный документ')
        const sent = 'flowchart LR\n A-->OWN_SNAPSHOT'
        const newer = 'flowchart LR\n A-->NEWER_EDITOR'
        const snapshot = { id, source, sent, saveAll: mode === 'saveAll' }
        await page.locator('.cm-content').fill(sent)
        await expect
          .poll(() => readSaveState(run, snapshot))
          .toMatchObject({
            active: true,
            sourceMatches: true,
            contentMatches: true,
            saveState: 'dirty',
            diskState: 'ok'
          })
        await installBarrier(run, target, scenario === 'failure')
        if (mode === 'saveAll') {
          await app.evaluate(({ Menu, BrowserWindow }) => {
            const item = Menu.getApplicationMenu()!
              .items.flatMap((item) => item.submenu?.items ?? [])
              .find((item) => item.accelerator === 'CmdOrCtrl+Alt+S')!
            item.click(
              item,
              BrowserWindow.getAllWindows().find((win) => win.isVisible())!,
              { triggeredByAccelerator: true }
            )
          })
        } else {
          await page.evaluate((as) => {
            const probe = window as unknown as RendererProbe
            void probe.__MDE_TEST__[as ? 'saveAs' : 'save']().then(
              (result) => {
                probe.saveResult = result
              },
              () => {
                probe.saveResult = 'rejected'
              }
            )
          }, mode.startsWith('saveAs'))
        }
        await waitForSaveBarrier(run, snapshot)
        await classified(run, id, Buffer.byteLength(sent))
        expect(await fs.readFile(target, 'utf8')).toBe(sent)
        const conflict = page.getByRole('dialog', { name: 'Файл изменён на диске', exact: true })
        await expect(conflict).toHaveCount(0)
        if (scenario === 'external') {
          await fs.writeFile(target, 'flowchart TD\n A-->D1')
          await classified(run, id, Buffer.byteLength('flowchart TD\n A-->D1'))
          await fs.writeFile(target, 'flowchart TD\n A-->EXTERNAL_D2')
          await classified(run, id, Buffer.byteLength('flowchart TD\n A-->EXTERNAL_D2'))
        }
        if (scenario === 'newer') {
          await page.locator('.cm-content').fill(newer)
          await expect
            .poll(async () => (await readSaveState(run, { ...snapshot, sent: newer })).contentMatches)
            .toBe(true)
        }
        await releaseBarrier(run)
        if (mode === 'saveAll') {
          const status = page.getByRole('dialog', { name: 'Статус', exact: true })
          await expect(status).toBeVisible()
          await status.getByRole('button', { name: 'Закрыть', exact: true }).click()
        } else {
          await expect
            .poll(() => page.evaluate(() => (window as unknown as RendererProbe).saveResult))
            .toBe(scenario !== 'failure')
        }
        expect((await activeTab(page)).content).toBe(scenario === 'newer' ? newer : sent)
        expect((await activeTab(page)).saveState).toBe(
          scenario === 'failure' ? 'error' : scenario === 'own' ? 'clean' : 'dirty'
        )
        if (scenario === 'failure') {
          expect((await readSaveState(run, snapshot)).errorKey).toBe('SAVE_EACCES')
          expect(await fs.readFile(target, 'utf8')).toBe(sent)
        }
        if (scenario === 'external' || (scenario === 'failure' && mode !== 'saveAsNew')) {
          await expect(conflict).toBeVisible()
          if (scenario === 'external') {
            await expect(conflict).toContainText('EXTERNAL_D2')
            await fs.writeFile(target, 'flowchart TD\n A-->LATER_EXTERNAL_D3')
            await expect(conflict).toContainText('LATER_EXTERNAL_D3')
            await expect(conflict.getByRole('button', { name: /Оставить мою версию/ })).toBeEnabled()
            expect((await activeTab(page)).content).toBe(sent)
            expect(await fs.readFile(target, 'utf8')).toBe('flowchart TD\n A-->LATER_EXTERNAL_D3')
          }
          await conflict.getByRole('button', { name: /Оставить мою версию/ }).click()
        } else {
          await expect(conflict).toHaveCount(0)
          expect((await activeTab(page)).diskState).toBe('ok')
          expect(await fs.readFile(target, 'utf8')).toBe(sent)
        }
        if (scenario === 'newer') {
          await expect
            .poll(async () => page.evaluate(async (id) => (await window.api.recovery.read(id))?.content, id))
            .toBe(newer)
        }
        await expect(conflict).toHaveCount(0)
        // Без Escape: stale overlay не должен перехватывать обычные действия.
        await page.getByRole('button', { name: 'Настройки', exact: true }).click()
        await expect(page.locator('#font-size')).toBeVisible()
        if (scenario === 'external') {
          await page.keyboard.press('Escape')
          await expect(page.locator('#font-size')).toHaveCount(0)
          await verifyKeptVersion(run, id, target, sent, mode === 'save' || mode === 'saveAsSame')
        }
      } finally {
        if (!page.isClosed()) await releaseBarrier(run, true)
        await run.close()
      }
    })
  }
}

test('D1 → D2 заменяет dialog; Dismiss одной вкладки не блокирует другую', async () => {
  const run = await launchApp()
  try {
    const files = ['first.mmd', 'second.mmd'].map((name) => path.join(run.workDir, name))
    for (const file of files) {
      await fs.writeFile(file, 'flowchart TD\n A-->BASE')
      await run.page.evaluate(
        (file) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(file),
        file
      )
      await run.page.locator('.cm-content').fill('flowchart LR\n A-->LOCAL')
    }
    const conflict = run.page.getByRole('dialog', { name: 'Файл изменён на диске', exact: true })
    await fs.writeFile(files[0]!, 'flowchart TD\n A-->D1')
    await expect(conflict).toContainText('D1')
    await fs.writeFile(files[0]!, 'flowchart TD\n A-->NEW_D2')
    await expect(conflict).toContainText('NEW_D2')
    await expect(conflict.getByRole('button', { name: /Перезагрузить с диска/ })).toBeEnabled()
    await fs.writeFile(files[1]!, 'flowchart TD\n A-->SECOND')
    await expect
      .poll(async () => {
        const tabs = await run.page.evaluate(
          () =>
            (
              window as unknown as { __MDE_TEST__: { getState: () => { tabs: { diskState: string }[] } } }
            ).__MDE_TEST__.getState().tabs
        )
        return tabs.filter((tab) => tab.diskState === 'external-change').length
      })
      .toBe(2)
    await conflict.getByRole('button', { name: 'Закрыть', exact: true }).click()
    await expect(conflict).toContainText('SECOND')
    await conflict.getByRole('button', { name: /Перезагрузить с диска/ }).click()
    await expect(conflict).toHaveCount(0)
    await run.page.getByRole('button', { name: 'Настройки', exact: true }).click()
    await expect(run.page.locator('#font-size')).toBeVisible()
  } finally {
    await run.close()
  }
})

for (const failure of [false, true]) {
  test(`Reload: async recovery, failure=${failure}, старое действие не закрывает текущий dialog`, async () => {
    const run = await launchApp()
    try {
      const file = path.join(run.workDir, 'reload.mmd')
      await fs.writeFile(file, 'flowchart TD\n A-->BASE')
      await run.page.evaluate(
        (file) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(file),
        file
      )
      const id = (await activeTab(run.page)).docId
      await run.page.locator('.cm-content').fill('flowchart TD\n A-->LOCAL')
      await fs.writeFile(file, 'flowchart TD\n A-->D1')
      const conflict = run.page.getByRole('dialog', { name: 'Файл изменён на диске', exact: true })
      await expect(conflict).toContainText('D1')
      await installBarrier(run, path.join(run.userData, 'recovery', `${id}.json`), failure)
      await conflict.getByRole('button', { name: /Перезагрузить с диска/ }).click()
      await expect
        .poll(
          () =>
            run.app.evaluate(
              () => (globalThis as unknown as { renameProbe: RenameProbe }).renameProbe.reached
            ),
          { timeout: 45_000 }
        )
        .toBe(true)
      if (!failure) {
        await fs.writeFile(file, 'flowchart TD\n A-->LATEST_D2')
        await expect(conflict).toContainText('LATEST_D2')
      }
      await releaseBarrier(run)
      // Очередь recovery завершилась; новый вызов read проходит Main после записи.
      await expect
        .poll(() => run.page.evaluate(async (id) => Boolean(await window.api.recovery.read(id)), id))
        .toBe(true)
      await expect(conflict).toBeVisible()
      await expect(conflict.getByRole('button', { name: /Перезагрузить с диска/ })).toBeEnabled()
      expect((await activeTab(run.page)).content).toContain('LOCAL')
      await expect(run.page.locator('.toast').filter({ hasText: 'Загружена версия с диска' })).toHaveCount(0)
      await conflict.getByRole('button', { name: /Перезагрузить с диска/ }).click()
      await expect(conflict).toHaveCount(0)
      expect((await activeTab(run.page)).content).toContain(failure ? 'D1' : 'LATEST_D2')
    } finally {
      await releaseBarrier(run)
      await run.close()
    }
  })
}

for (const format of ['mmd', 'mermaid']) {
  test(`BOM и EOL ${format}: actual rename не создаёт собственный конфликт`, async () => {
    const run = await launchApp()
    try {
      const file = path.join(await fs.realpath(run.workDir), `encoded.${format}`)
      const raw = '\uFEFFflowchart TD\r\n A-->BASE\r\n'
      await fs.writeFile(file, raw)
      await run.page.evaluate(
        (file) => (window as unknown as RendererProbe).__MDE_TEST__.openPath(file),
        file
      )
      await run.page.locator('.cm-content').fill('flowchart LR\n A-->ENCODED\n')
      const tab = await activeTab(run.page)
      const bytes = '\uFEFFflowchart LR\r\n A-->ENCODED\r\n'
      await installBarrier(run, file)
      await run.page.evaluate(() => {
        const probe = window as unknown as RendererProbe
        void probe.__MDE_TEST__.save().then((result) => {
          probe.saveResult = result
        })
      })
      await expect
        .poll(
          () =>
            run.app.evaluate(
              () => (globalThis as unknown as { renameProbe: RenameProbe }).renameProbe.reached
            ),
          { timeout: 45_000 }
        )
        .toBe(true)
      await classified(run, tab.docId, Buffer.byteLength(bytes))
      await expect(run.page.getByRole('dialog', { name: 'Файл изменён на диске', exact: true })).toHaveCount(
        0
      )
      await releaseBarrier(run)
      await expect
        .poll(() => run.page.evaluate(() => (window as unknown as RendererProbe).saveResult))
        .toBe(true)
      expect(await fs.readFile(file, 'utf8')).toBe(bytes)
      expect(await activeTab(run.page)).toMatchObject({
        content: tab.content,
        saveState: 'clean',
        diskState: 'ok'
      })
      await run.page.getByRole('button', { name: 'Настройки', exact: true }).click()
      await expect(run.page.locator('#font-size')).toBeVisible()
    } finally {
      await releaseBarrier(run)
      await run.close()
    }
  })
}
