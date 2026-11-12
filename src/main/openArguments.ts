import path from 'node:path'

/** Chromium/service switches не являются документами; относительные пути принадлежат caller cwd. */
export function openArguments(argv: string[], cwd: string, defaultApp: boolean): string[] {
  return (
    argv
      .slice(1)
      .filter((value) => value && !value.startsWith('-'))
      // second-instance вставляет Chromium switches перед entry point.
      .slice(defaultApp ? 1 : 0)
      .map((value) => path.resolve(cwd, value))
  )
}
