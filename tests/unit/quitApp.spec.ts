import { EventEmitter } from 'node:events'
import { promises as fs } from 'node:fs'
import { afterEach, expect, it, vi } from 'vitest'
import { launchApp, quitApp } from '../e2e/helpers'

const launch = vi.hoisted(() => vi.fn())
vi.mock('playwright', () => ({ _electron: { launch } }))
vi.mock('@playwright/test', () => ({
  expect: {
    poll: (read: () => unknown) => ({ toBe: async (value: unknown) => expect(await read()).toBe(value) })
  }
}))

async function fixture() {
  // Без pid даже на Windows вызов kill не затронет реальные процессы.
  const proc = Object.assign(new EventEmitter(), {
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
    kill: vi.fn()
  })
  function exit(code: number | null, signal: NodeJS.Signals | null = null): void {
    proc.exitCode = code
    proc.signalCode = signal
    proc.emit('exit', code, signal)
  }
  const close = vi.fn<() => Promise<void>>().mockResolvedValue(undefined)
  const page = Object.assign(new EventEmitter(), {
    url: () => '/index.html',
    waitForSelector: vi.fn(),
    waitForFunction: vi.fn()
  })
  launch.mockResolvedValueOnce({
    firstWindow: () => page,
    windows: () => [page],
    browserWindow: () => ({ evaluate: () => true, dispose: vi.fn() }),
    process: () => proc,
    close
  })
  const run = await launchApp()
  vi.useFakeTimers()
  return { run, proc, exit, close }
}

afterEach(() => {
  vi.useRealTimers()
})

it('штатный Quit ждёт exit с кодом 0 без сигнала и сохраняет профиль до очистки', async () => {
  const { run, proc, exit, close } = await fixture()
  try {
    const restart = vi.fn()
    const result = quitApp(run).then(restart)
    await vi.advanceTimersByTimeAsync(10)
    expect(restart).not.toHaveBeenCalled()
    exit(0)
    await result
    expect(restart).toHaveBeenCalledOnce()
    await fs.access(run.userData)
    await fs.access(run.workDir)
  } finally {
    await run.close()
  }
  expect(close).toHaveBeenCalledOnce()
  expect(proc.kill).not.toHaveBeenCalled()
  expect(vi.getTimerCount()).toBe(0)
})

it.each([
  [7, null],
  [null, 'SIGTERM']
] as const)(
  'код %s и сигнал %s прерывают перезапуск, очистка удаляет профиль и файлы',
  async (code, signal) => {
    const { run, proc, exit, close } = await fixture()
    close.mockImplementationOnce(async () => exit(code, signal))
    await expect(quitApp(run).finally(() => run.close())).rejects.toThrow(`code=${code}, signal=${signal}`)
    expect(proc.kill).not.toHaveBeenCalled()
    expect(close).toHaveBeenCalledOnce()
    await expect(fs.access(run.userData)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(fs.access(run.workDir)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(vi.getTimerCount()).toBe(0)
  }
)

it.each(['close', 'exit'])(
  'зависание %s: Quit принудительно завершает процесс и не допускает перезапуск',
  async (blocked) => {
    const { run, proc, exit, close } = await fixture()
    if (blocked === 'close') close.mockReturnValueOnce(new Promise(() => {}))
    proc.kill.mockImplementation(() => setTimeout(() => exit(null, 'SIGKILL'), 10))
    const result = expect(quitApp(run).finally(() => run.close())).rejects.toThrow('не завершилось')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(proc.kill).toHaveBeenCalledWith('SIGKILL')
    await vi.advanceTimersByTimeAsync(5_000)
    await result
    expect(close).toHaveBeenCalledOnce()
    expect(proc.listenerCount('exit')).toBe(0)
    await expect(fs.access(run.userData)).rejects.toMatchObject({ code: 'ENOENT' })
    await expect(fs.access(run.workDir)).rejects.toMatchObject({ code: 'ENOENT' })
    expect(vi.getTimerCount()).toBe(0)
  }
)
