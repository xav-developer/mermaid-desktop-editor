import { spawnSync } from 'node:child_process'
import { readdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { signingProblems } from './signing-preflight.mjs'

const problems = signingProblems('mac')
if (process.platform !== 'darwin' || problems.length)
  throw new Error('Проверка требует macOS и настроенные signing credentials.')
function run(command, args) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.status !== 0) throw new Error(`Не пройдена проверка ${command}, exit code ${result.status}.`)
  return `${result.stdout}${result.stderr}`
}
function verifyApp(app) {
  run('codesign', ['--verify', '--deep', '--strict', app])
  const details = run('codesign', ['-dv', '--verbose=4', app])
  if (!details.includes('Authority=Developer ID Application:') || !details.includes('runtime'))
    throw new Error('Нет Developer ID / hardened runtime.')
  run('xcrun', ['stapler', 'validate', app])
  run('spctl', ['--assess', '--type', 'execute', '--verbose=4', app])
}
const dmgs = readdirSync('release').filter((name) => name.endsWith('.dmg'))
if (!dmgs.length) throw new Error('DMG отсутствует.')
for (const name of dmgs) {
  const dmg = path.resolve('release', name)
  run('codesign', ['--verify', '--strict', dmg])
  // Notarization контейнера выполняется после окончательной подписи, до checksums.
  run('xcrun', [
    'notarytool',
    'submit',
    dmg,
    '--wait',
    '--apple-id',
    process.env.APPLE_ID,
    '--password',
    process.env.APPLE_APP_SPECIFIC_PASSWORD,
    '--team-id',
    process.env.APPLE_TEAM_ID
  ])
  run('xcrun', ['stapler', 'staple', dmg])
  run('xcrun', ['stapler', 'validate', dmg])
  run('spctl', ['--assess', '--type', 'open', '--context', 'context:primary-signature', dmg])
  const mount = mkdtempSync(path.join(tmpdir(), 'mde-signed-'))
  let mounted = false
  try {
    run('hdiutil', ['attach', dmg, '-readonly', '-nobrowse', '-mountpoint', mount])
    mounted = true
    const apps = readdirSync(mount).filter((entry) => entry.endsWith('.app'))
    if (apps.length !== 1) throw new Error('В DMG ожидается ровно одно приложение.')
    verifyApp(path.join(mount, apps[0]))
  } finally {
    if (mounted) run('hdiutil', ['detach', mount])
    rmSync(mount, { recursive: true, force: true })
  }
}
console.log('Developer ID, notarization, stapling и Gatekeeper проверены для содержимого DMG.')
