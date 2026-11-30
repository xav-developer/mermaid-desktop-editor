/** Сохраняет конечные компоненты пути для различения одноимённых корней. */
export function shortenExplorerRootPath(path: string, platform: NodeJS.Platform): string {
  const windows = platform === 'win32'
  const separator = windows && path.includes('\\') ? '\\' : '/'
  const parts = path.split(windows ? /[\\/]+/ : /\/+/).filter(Boolean)
  const rootParts = windows ? (/^[A-Za-z]:$/.test(parts[0] ?? '') ? 1 : 2) : 0
  if (parts.length - rootParts <= 2) return path
  return `...${separator}${parts.slice(-2).join(separator)}`
}
