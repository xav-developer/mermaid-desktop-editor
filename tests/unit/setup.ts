/* Общие полифилы для jsdom-тестов Mermaid. */
const globalAny = globalThis as unknown as Record<string, unknown>

if (typeof globalAny['window'] !== 'undefined' && typeof globalAny['requestAnimationFrame'] === 'undefined') {
  globalAny['requestAnimationFrame'] = (callback: FrameRequestCallback): number =>
    setTimeout(() => callback(Date.now()), 0) as unknown as number
  globalAny['cancelAnimationFrame'] = (handle: number): void => clearTimeout(handle)
}

if (typeof globalAny['window'] !== 'undefined') {
  const win = globalAny['window'] as Window & { matchMedia?: unknown }
  if (typeof win.matchMedia !== 'function') {
    win.matchMedia = (query: string) =>
      ({
        matches: false,
        media: query,
        onchange: null,
        addListener: () => undefined,
        removeListener: () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        dispatchEvent: () => false
      }) as unknown as MediaQueryList
  }
}
