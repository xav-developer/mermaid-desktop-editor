import type { PreloadApi } from '../../preload/index'

export function getApi(): PreloadApi {
  if (!window.api) throw new Error('Preload API is not available')
  return window.api
}
