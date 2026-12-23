export function runDraft(
  action: 'prepare' | 'build' | 'finalize' | 'publish',
  env: NodeJS.ProcessEnv,
  request?: (url: string, options: RequestInit) => Promise<Response>,
  git?: (args: string[]) => string,
  directory?: string
): Promise<void>
