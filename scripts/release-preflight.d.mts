type Command = (file: string, args: string[]) => string
export function validateTag(tag: string): void
export function resolveRelease(tag: string, run?: Command): { tag: string; sha: string }
export function requireSuccessfulCi(
  repository: string,
  sha: string,
  run?: Command,
  wait?: (ms: number) => Promise<unknown>
): Promise<void>
