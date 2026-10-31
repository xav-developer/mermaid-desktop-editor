#!/usr/bin/env node
/**
 * Проверка релизных артефактов: магические байты, размеры и соответствие SHA256SUMS.txt.
 * Использование: node scripts/verify-artifacts.mjs [release-dir]
 */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

const releaseDir = path.resolve(process.argv[2] ?? 'release')
const ARTIFACT_RE = /\.(dmg|AppImage|exe|zip)$/i

const MAGIC = {
  AppImage: (buffer) => buffer.subarray(0, 4).toString('latin1') === '\x7fELF',
  exe: (buffer) => buffer.subarray(0, 2).toString('latin1') === 'MZ',
  zip: (buffer) => buffer.subarray(0, 2).toString('latin1') === 'PK',
  dmg: (buffer) =>
    buffer.length > 512 &&
    buffer.subarray(buffer.length - 512, buffer.length - 508).toString('latin1') === 'koly'
}

function extensionOf(name) {
  const extension = path.extname(name).slice(1)
  if (name.endsWith('.AppImage')) return 'AppImage'
  return extension.toLowerCase()
}

async function main() {
  const entries = await fs.readdir(releaseDir)
  const artifacts = entries.filter((name) => ARTIFACT_RE.test(name)).sort()
  if (artifacts.length === 0) {
    console.error(`В ${releaseDir} нет артефактов`)
    process.exit(1)
  }

  const problems = []
  const rows = []

  for (const name of artifacts) {
    const filePath = path.join(releaseDir, name)
    const buffer = await fs.readFile(filePath)
    const kind = extensionOf(name)
    const magic = MAGIC[kind]
    const magicOk = magic ? magic(buffer) : false
    if (!magicOk) problems.push(`${name}: неверная сигнатура файла (${kind})`)
    const hash = createHash('sha256').update(buffer).digest('hex')
    rows.push({ name, kind, size: buffer.length, hash, magicOk })
  }

  let sums = new Map()
  const sumsPath = path.join(releaseDir, 'SHA256SUMS.txt')
  try {
    const text = await fs.readFile(sumsPath, 'utf8')
    for (const line of text.split('\n')) {
      const match = /^([0-9a-f]{64})\s{2}(.+)$/.exec(line.trim())
      if (match) sums.set(match[2], match[1])
    }
  } catch {
    problems.push('SHA256SUMS.txt отсутствует')
  }

  for (const row of rows) {
    const expected = sums.get(row.name)
    if (!expected) {
      problems.push(`${row.name}: нет строки в SHA256SUMS.txt`)
    } else if (expected !== row.hash) {
      problems.push(`${row.name}: SHA-256 не совпадает`)
    }
  }

  const nameWidth = Math.max(8, ...rows.map((row) => row.name.length))
  console.log(`${'Артефакт'.padEnd(nameWidth)}  Тип          Размер      SHA-256`)
  for (const row of rows) {
    console.log(
      `${row.name.padEnd(nameWidth)}  ${row.kind.padEnd(10)}  ${String(row.size).padStart(10)}  ${row.hash.slice(0, 16)}…`
    )
  }

  if (problems.length > 0) {
    console.error('\nПроблемы:')
    for (const problem of problems) console.error(` - ${problem}`)
    process.exit(1)
  }
  console.log(`\nOK: ${rows.length} артефакт(ов), контрольные суммы совпадают.`)
}

await main()
