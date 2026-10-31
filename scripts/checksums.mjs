#!/usr/bin/env node
/**
 * Формирует SHA256SUMS.txt по релизным артефактам (спецификация §15.3).
 * Формат: "<64 hex>  <artifact-name>" (POSIX, сортировка по имени).
 */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'

const releaseDir = path.resolve(process.argv[2] ?? 'release')
const outputFile = path.join(releaseDir, 'SHA256SUMS.txt')
const ARTIFACT_RE = /\.(dmg|AppImage|exe|zip|tar\.gz)$/i

async function main() {
  let names
  try {
    names = await fs.readdir(releaseDir)
  } catch {
    console.error(`Каталог релиза не найден: ${releaseDir}`)
    process.exit(1)
  }
  const artifacts = names.filter((name) => ARTIFACT_RE.test(name)).sort()
  if (artifacts.length === 0) {
    console.error(`В ${releaseDir} нет релизных артефактов`)
    process.exit(1)
  }
  const lines = []
  for (const name of artifacts) {
    const data = await fs.readFile(path.join(releaseDir, name))
    lines.push(`${createHash('sha256').update(data).digest('hex')}  ${name}`)
  }
  await fs.writeFile(outputFile, lines.join('\n') + '\n', 'utf8')
  console.log(`Записано ${lines.length} сумм в ${outputFile}`)
  for (const line of lines) console.log(line)
}

await main()
