import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import path from 'node:path'
import { promises as fs } from 'node:fs'

export async function withReadDenied(
  file: string,
  check: (code: 'EACCES' | 'EBUSY', mode: number) => Promise<void>
): Promise<void> {
  const mode = (await fs.stat(file)).mode & 0o777
  if (process.platform !== 'win32') {
    await fs.chmod(file, 0o200)
    try {
      await check('EACCES', 0o200)
    } finally {
      await fs.chmod(file, mode)
    }
    return
  }

  // На Windows блокируем первый байт тестового JSON до явного сигнала от теста.
  // ACL на runner не гарантирует отказ чтения из Electron.
  const script = `
    $ErrorActionPreference = 'Stop'
    $share = [IO.FileShare]::ReadWrite -bor [IO.FileShare]::Delete
    $stream = [IO.File]::Open($env:MDE_TEST_FILE, 'Open', 'ReadWrite', $share)
    try {
      $stream.Lock(0, 1)
      [Console]::WriteLine('locked')
      [Console]::Out.Flush()
      if ([Console]::OpenStandardInput().ReadByte() -ne 120) { throw 'Missing release signal' }
    } finally {
      $stream.Dispose()
    }`
  const child = spawn(
    path.join(process.env['SystemRoot']!, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoProfile', '-NonInteractive', '-Command', script],
    {
      env: { ...process.env, MDE_TEST_FILE: file },
      stdio: ['pipe', 'pipe', 'inherit'],
      windowsHide: true,
      timeout: 15000
    }
  )
  const output = createInterface({ input: child.stdout })
  const closed = once(child, 'close').then(([code]) => {
    if (code !== 0) throw new Error(`Ошибка блокировки временного файла: ${code}`)
  })
  try {
    const ready = await Promise.race([once(output, 'line'), closed])
    if (ready?.[0] !== 'locked') throw new Error('Блокировка временного файла не подтверждена')
    await check('EBUSY', mode)
  } finally {
    if (child.stdin.writable) child.stdin.end('x\n')
    await closed
  }
}
