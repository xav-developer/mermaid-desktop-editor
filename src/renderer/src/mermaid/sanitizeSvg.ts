/**
 * Пост-санитизация SVG (спецификация §9.3).
 * Не заменяет DOMPurify внутри Mermaid, а гарантирует инварианты приложения:
 * отсутствие скриптов, обработчиков событий и внешних ресурсов.
 */

const FORBIDDEN_ELEMENTS = new Set([
  'script',
  'iframe',
  'object',
  'embed',
  'audio',
  'video',
  'link',
  'meta',
  'base',
  'frame',
  'frameset'
])

const FOREIGN_OBJECT_ALLOWED = new Set([
  'div',
  'span',
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'ul',
  'ol',
  'li',
  'table',
  'thead',
  'tbody',
  'tr',
  'td',
  'th',
  'code',
  'pre',
  'svg',
  'text',
  'tspan',
  'a'
])

export interface SanitizedSvg {
  svg: string
  width: number
  height: number
  viewBox: string | null
}

export type SanitizeResult = { ok: true; value: SanitizedSvg } | { ok: false; reason: string }

function isDangerousUrl(value: string): boolean {
  const trimmed = value.trim().toLowerCase()
  if (trimmed.startsWith('javascript:')) return true
  if (trimmed.startsWith('vbscript:')) return true
  if (trimmed.startsWith('data:text/html')) return true
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return true
  if (trimmed.startsWith('file:')) return true
  if (trimmed.startsWith('//')) return true
  return false
}

function sanitizeStyleText(text: string): string {
  return text.replace(/@import[^;]*;?/gi, '').replace(/url\(\s*['"]?\s*(?:https?:)?\/\/[^)]*\)/gi, 'none')
}

function cleanAttributes(element: Element): void {
  for (const attribute of [...element.attributes]) {
    const name = attribute.name.toLowerCase()
    const value = attribute.value
    if (name.startsWith('on')) {
      element.removeAttribute(attribute.name)
      continue
    }
    if (name === 'style' && /expression\s*\(|-moz-binding|url\(\s*['"]?\s*(?:https?:)?\/\//i.test(value)) {
      element.removeAttribute(attribute.name)
      continue
    }
    if (name === 'href' || name === 'xlink:href' || name === 'src') {
      if (isDangerousUrl(value)) {
        element.removeAttribute(attribute.name)
      }
    }
  }
}

function unwrap(element: Element): void {
  const parent = element.parentNode
  if (!parent) return
  while (element.firstChild) parent.insertBefore(element.firstChild, element)
  parent.removeChild(element)
}

function sanitizeElement(element: Element, insideForeignObject: boolean): void {
  const tag = element.localName?.toLowerCase() ?? ''
  if (FORBIDDEN_ELEMENTS.has(tag)) {
    element.remove()
    return
  }

  if (tag === 'foreignobject') {
    cleanAttributes(element)
    for (const child of [...element.children]) sanitizeElement(child, true)
    return
  }

  if (insideForeignObject) {
    if (element.namespaceURI === 'http://www.w3.org/1999/xhtml' && !FOREIGN_OBJECT_ALLOWED.has(tag)) {
      unwrap(element)
      return
    }
    if (tag === 'img') {
      const src = element.getAttribute('src') ?? ''
      if (!src.startsWith('data:image/')) {
        element.remove()
        return
      }
    }
  }

  cleanAttributes(element)

  if (tag === 'style') {
    const cleaned = sanitizeStyleText(element.textContent ?? '')
    if (cleaned.trim() === '') {
      element.remove()
      return
    }
    element.textContent = cleaned
    return
  }

  for (const child of [...element.children]) sanitizeElement(child, insideForeignObject)
}

function parseLength(value: string | null): number | null {
  if (!value) return null
  const match = /^\s*([0-9]*\.?[0-9]+)/.exec(value)
  if (!match) return null
  const parsed = Number(match[1])
  return Number.isFinite(parsed) && parsed > 0 ? parsed : null
}

function dimensionsFromSvg(root: Element): { width: number; height: number } {
  const viewBox = root.getAttribute('viewBox')
  if (viewBox) {
    const parts = viewBox.split(/[\s,]+/).map(Number)
    if (parts.length === 4 && Number.isFinite(parts[2]) && Number.isFinite(parts[3])) {
      return { width: parts[2] ?? 0, height: parts[3] ?? 0 }
    }
  }
  return {
    width: parseLength(root.getAttribute('width')) ?? 800,
    height: parseLength(root.getAttribute('height')) ?? 600
  }
}

export function sanitizeSvg(raw: string): SanitizeResult {
  if (!raw || raw.length > 20 * 1024 * 1024) return { ok: false, reason: 'SVG слишком большой' }
  if (/<!ENTITY/i.test(raw)) return { ok: false, reason: 'SVG содержит ENTITY' }

  // Mermaid иногда генерирует xlink:href без объявления xmlns:xlink (например, kanban),
  // из-за чего строгий XML-парсер падает. Нормализуем к SVG2-атрибуту href.
  let input = raw.replace(/\sxlink:href=/g, ' href=')
  if (/\sxlink:/.test(input) && !input.includes('xmlns:xlink')) {
    input = input.replace('<svg', '<svg xmlns:xlink="http://www.w3.org/1999/xlink"')
  }

  let doc: Document
  try {
    doc = new DOMParser().parseFromString(input, 'image/svg+xml')
  } catch {
    return { ok: false, reason: 'Не удалось разобрать SVG' }
  }
  if (doc.querySelector('parsererror')) return { ok: false, reason: 'Не удалось разобрать SVG' }
  const root = doc.documentElement
  if (!root || root.localName.toLowerCase() !== 'svg') {
    return { ok: false, reason: 'SVG не содержит корневого элемента' }
  }

  for (const child of [...root.children]) sanitizeElement(child, false)

  // Внешние ссылки могли остаться в атрибутах корня.
  cleanAttributes(root)

  const { width, height } = dimensionsFromSvg(root)
  if (!root.getAttribute('xmlns')) {
    root.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  }
  const svg = new XMLSerializer().serializeToString(root)
  return { ok: true, value: { svg, width, height, viewBox: root.getAttribute('viewBox') } }
}

/** Проверка, что в SVG нет внешних ресурсов (для экспорта). */
export function hasExternalResources(svg: string): boolean {
  for (const match of svg.matchAll(/(?:href|src)\s*=\s*"([^"]*)"/gi)) {
    const value = match[1] ?? ''
    if (/^(?:https?:)?\/\//i.test(value)) return true
  }
  return /url\(\s*['"]?\s*(?:https?:)?\/\//i.test(svg)
}
