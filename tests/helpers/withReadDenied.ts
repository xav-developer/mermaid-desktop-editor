import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import { promises as fs } from 'node:fs'

export async function withReadDenied(
  file: string,
  check: (code: 'EACCES' | 'EPERM', mode: number) => Promise<void>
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

  // У нового тестового файла только унаследованные права. Запрещаем текущему
  // пользователю лишь чтение данных; возможность заменить файл остаётся.
  const exec = promisify(execFile)
  const system = path.join(process.env['SystemRoot']!, 'System32')
  const { stdout } = await exec(path.join(system, 'whoami.exe'), ['/user', '/fo', 'csv', '/nh'])
  const sid = stdout.match(/S-1-\d+(?:-\d+)+/)?.[0]
  if (!sid) throw new Error('Не удалось определить SID пользователя теста')
  const acl = path.join(system, 'icacls.exe')
  await exec(acl, [file, '/deny', `*${sid}:(RD)`, '/L'])
  try {
    await check('EPERM', mode)
  } finally {
    await exec(acl, [file, '/remove:d', `*${sid}`, '/L'])
  }
}
