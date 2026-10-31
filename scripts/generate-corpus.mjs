#!/usr/bin/env node
/**
 * Проверяет, что для каждого типа из матрицы есть фикстура, и печатает сводку.
 * Используется в CI/локально; рендер фикстур проверяется тестами.
 */
import { promises as fs } from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const matrixPath = path.join(root, 'src/shared/mermaidTypes.ts')
const fixturesDir = path.join(root, 'tests/fixtures/diagrams')

const source = await fs.readFile(matrixPath, 'utf8')
const fixtures = [...source.matchAll(/fixture: '([^']+)'/g)].map((match) => match[1])
const ids = [...source.matchAll(/id: '([^']+)'/g)].map((match) => match[1])
const files = new Set(await fs.readdir(fixturesDir).catch(() => []))

const missing = fixtures.filter((fixture) => !files.has(fixture))
const orphaned = [...files].filter((file) => !fixtures.includes(file))

console.log(`Типов в матрице: ${ids.length}`)
console.log(`Фикстур: ${fixtures.length}`)
console.log(`Отсутствуют: ${missing.length === 0 ? '—' : missing.join(', ')}`)
console.log(`Лишние файлы: ${orphaned.length === 0 ? '—' : orphaned.join(', ')}`)

if (missing.length > 0 || orphaned.length > 0) process.exit(1)
