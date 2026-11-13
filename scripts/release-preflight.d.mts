type Command = (file: string, args: string[]) => string
export function resolveRelease(tag: string, run?: Command): { tag: string; sha: string }
export function requireSuccessfulCi(
  repository: string,
  sha: string,
  run?: Command,
  wait?: (ms: number) => Promise<unknown>
): Promise<void>
