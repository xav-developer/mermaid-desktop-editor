import { spawn } from 'node:child_process'
import { once } from 'node:events'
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

  // Без FileShare.Read второе открытие для чтения завершится с EBUSY.
  // Дескриптор живёт до EOF на stdin; ACL файла не меняется.
  const script = `
    $ErrorActionPreference = 'Stop'
    $share = [IO.FileShare]::Write -bor [IO.FileShare]::Delete
    $stream = [IO.File]::Open($env:MDE_TEST_FILE, 'Open', 'Read', $share)
    try {
      [Console]::WriteLine('ready')
      [void][Console]::ReadLine()
    } finally {
      $stream.Dispose()
    }`
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
    env: { ...process.env, MDE_TEST_FILE: file },
    stdio: ['pipe', 'pipe', 'inherit'],
    windowsHide: true,
    timeout: 10_000
  })
  const closed = once(child, 'close').then(([code]) => {
    if (code !== 0) throw new Error(`Ошибка ограничения чтения в PowerShell: ${code}`)
  })
  try {
    await Promise.race([once(child.stdout, 'data'), closed])
    await check('EBUSY', mode)
  } finally {
    child.stdin.end()
    await closed
  }
}
