export function fitScale(
  viewport: { clientWidth: number; clientHeight: number },
  size: { width: number; height: number },
  shared: boolean
): number {
  const width = Math.max(1, viewport.clientWidth - 32)
  const height = Math.max(1, viewport.clientHeight - 32)
  const scale = Math.min(width / size.width, height / size.height, 1)
  return shared ? scale : Math.max(0.1, scale)
}
