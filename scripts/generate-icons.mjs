#!/usr/bin/env node
/**
 * Генерирует иконки приложения (build/icon.png, icon.icns, icon.ico) из SVG
 * средствами Chromium (Playwright) и системных утилит macOS (sips/iconutil).
 * Иконки коммитятся в репозиторий; скрипт нужен только для их обновления.
 */
import { chromium } from 'playwright'
import { promises as fs } from 'node:fs'
import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import path from 'node:path'
import os from 'node:os'

const run = promisify(execFile)
const root = process.cwd()
const buildDir = path.join(root, 'build')

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="0 0 1024 1024">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="#2563eb"/>
      <stop offset="1" stop-color="#111827"/>
    </linearGradient>
    <linearGradient id="node" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#ffffff" stop-opacity="0.98"/>
      <stop offset="1" stop-color="#dbeafe" stop-opacity="0.9"/>
    </linearGradient>
  </defs>
  <rect x="40" y="40" width="944" height="944" rx="210" fill="url(#bg)"/>
  <g stroke="#93c5fd" stroke-width="26" stroke-linecap="round" fill="none" opacity="0.95">
    <path d="M300 330 L512 512"/>
    <path d="M512 512 L724 330"/>
    <path d="M512 512 L300 730"/>
    <path d="M512 512 L724 730"/>
  </g>
  <g fill="url(#node)">
    <rect x="170" y="230" width="260" height="180" rx="44"/>
    <rect x="594" y="230" width="260" height="180" rx="44"/>
    <rect x="170" y="640" width="260" height="180" rx="44"/>
    <rect x="594" y="640" width="260" height="180" rx="44"/>
    <rect x="370" y="400" width="284" height="224" rx="60" transform="rotate(45 512 512)"/>
  </g>
  <g fill="#1e3a8a" opacity="0.85">
    <circle cx="300" cy="320" r="16"/>
    <circle cx="724" cy="320" r="16"/>
    <circle cx="300" cy="730" r="16"/>
    <circle cx="724" cy="730" r="16"/>
  </g>
</svg>`

async function launchBrowser() {
  try {
    return await chromium.launch()
  } catch {
    const base = path.join(os.homedir(), 'Library/Caches/ms-playwright')
    const dirs = await fs.readdir(base).catch(() => [])
    const chromiumDir = dirs.find((name) => name.startsWith('chromium-') && !name.includes('headless'))
    if (!chromiumDir) throw new Error('Chromium для генерации иконок не найден')
    const executablePath = path.join(
      base,
      chromiumDir,
      'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing'
    )
    return await chromium.launch({ executablePath })
  }
}

async function main() {
  await fs.mkdir(buildDir, { recursive: true })
  const browser = await launchBrowser()
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } })
    await page.setContent(
      `<!doctype html><html><body style="margin:0;background:transparent">${SVG}</body></html>`
    )
    await page.screenshot({
      path: path.join(buildDir, 'icon.png'),
      omitBackground: true,
      clip: { x: 0, y: 0, width: 1024, height: 1024 }
    })
  } finally {
    await browser.close()
  }

  if (process.platform !== 'darwin') {
    console.log('icon.png создан; icns/ico генерируются только на macOS')
    return
  }

  const iconset = path.join(buildDir, 'icon.iconset')
  await fs.rm(iconset, { recursive: true, force: true })
  await fs.mkdir(iconset, { recursive: true })
  const variants = [
    [16, 'icon_16x16.png'],
    [32, 'icon_16x16@2x.png'],
    [32, 'icon_32x32.png'],
    [64, 'icon_32x32@2x.png'],
    [128, 'icon_128x128.png'],
    [256, 'icon_128x128@2x.png'],
    [256, 'icon_256x256.png'],
    [512, 'icon_256x256@2x.png'],
    [512, 'icon_512x512.png'],
    [1024, 'icon_512x512@2x.png']
  ]
  for (const [size, name] of variants) {
    await run('sips', [
      '-z',
      String(size),
      String(size),
      path.join(buildDir, 'icon.png'),
      '--out',
      path.join(iconset, name)
    ])
  }
  await run('iconutil', ['-c', 'icns', iconset, '-o', path.join(buildDir, 'icon.icns')])
  await fs.rm(iconset, { recursive: true, force: true })

  // ICO: PNG-содержимое для каждого размера (поддерживается Windows Vista+).
  const sizes = [16, 24, 32, 48, 64, 128, 256]
  const pngs = []
  for (const size of sizes) {
    const tmp = path.join(buildDir, `ico-${size}.png`)
    await run('sips', ['-z', String(size), String(size), path.join(buildDir, 'icon.png'), '--out', tmp])
    pngs.push({ size, data: await fs.readFile(tmp) })
    await fs.rm(tmp, { force: true })
  }
  const headerSize = 6 + sizes.length * 16
  const total = headerSize + pngs.reduce((sum, item) => sum + item.data.length, 0)
  const buffer = Buffer.alloc(total)
  buffer.writeUInt16LE(0, 0)
  buffer.writeUInt16LE(1, 2)
  buffer.writeUInt16LE(sizes.length, 4)
  let offset = headerSize
  pngs.forEach((item, index) => {
    const entry = 6 + index * 16
    buffer.writeUInt8(item.size >= 256 ? 0 : item.size, entry)
    buffer.writeUInt8(item.size >= 256 ? 0 : item.size, entry + 1)
    buffer.writeUInt8(0, entry + 2)
    buffer.writeUInt8(0, entry + 3)
    buffer.writeUInt16LE(1, entry + 4)
    buffer.writeUInt16LE(32, entry + 6)
    buffer.writeUInt32LE(item.data.length, entry + 8)
    buffer.writeUInt32LE(offset, entry + 12)
    item.data.copy(buffer, offset)
    offset += item.data.length
  })
  await fs.writeFile(path.join(buildDir, 'icon.ico'), buffer)
  console.log('Созданы build/icon.png, build/icon.icns, build/icon.ico')
}

await main()
