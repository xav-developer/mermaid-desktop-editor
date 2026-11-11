import { pathToFileURL } from 'node:url'

export function signingProblems(platform, env = process.env) {
  if (!['mac', 'win'].includes(platform)) return ['Укажите mac или win.']
  const required = [
    'CSC_LINK',
    'CSC_KEY_PASSWORD',
    ...(platform === 'mac' ? ['CSC_NAME', 'APPLE_ID', 'APPLE_APP_SPECIFIC_PASSWORD', 'APPLE_TEAM_ID'] : [])
  ]
  const problems = required
    .filter((name) => !env[name]?.trim())
    .map((name) => `Не задана переменная ${name}.`)
  if (platform === 'mac' && env.CSC_NAME) {
    const qualifier = env.CSC_NAME.trim()
    if (qualifier === '-') problems.push('CSC_NAME не может обозначать ad-hoc подпись.')
    if (
      /^(Developer ID (Application|Installer)|3rd Party Mac Developer (Application|Installer)):/.test(
        qualifier
      )
    )
      problems.push(
        'CSC_NAME должна содержать имя или qualifier без префикса типа сертификата (electron-builder 26).'
      )
  }
  if (env.CSC_IDENTITY_AUTO_DISCOVERY === 'false')
    problems.push('CSC_IDENTITY_AUTO_DISCOVERY=false несовместимо с подписанным профилем.')
  return problems
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const problems = signingProblems(process.argv[2])
  if (problems.length) {
    console.error(problems.join('\n'))
    process.exitCode = 1
  } else console.log('Signing preflight: обязательные переменные заданы (значения не выводятся).')
}
