#!/usr/bin/env node
/** Лицензии модулей, попавших в chunks, включая код внутри готовых сборок npm. */
import { createHash } from 'node:crypto'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

const output = 'THIRD-PARTY.txt'
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })
const licenseFile = /^(?:licen[cs]e|copying)(?:\.(?:txt|md))?$/i
const otherNotices =
  /^(?:licen[cs]es?-\w+|copyright|notices?|third[- ]?party[- ]?(?:license|notices?)(?:text)?)(?:\.txt|\.md)?$/i
const requiredFiles = new Map([
  ['es-toolkit', ['NOTICE']],
  ['dompurify', ['LICENSE', 'LICENSE-MPL']],
  ['rolldown', ['THIRD-PARTY-LICENSE']]
])

async function read(file) {
  const text = utf8.decode(await fs.readFile(file))
  if (!text.trim()) throw new Error(`Пустой файл: ${file}`)
  return text
}

function requireText(text, file, markers) {
  for (const marker of markers) {
    if (!text.includes(marker)) throw new Error(`${file}: отсутствует «${marker}»`)
  }
}

function collectNotices(source, notices) {
  for (const [comment] of source.matchAll(/\/\*[\s\S]*?\*\//g)) {
    if (/copyright|@license|SPDX-License-Identifier|MIT license|JamaJS/i.test(comment)) notices.add(comment)
  }
}

async function inlineNotices(root, files) {
  const notices = new Set()
  for (const file of files) {
    const source = await read(path.join(root, file))
    collectNotices(source, notices)
    // У parser исходные уведомления сохранились только в sourcesContent опубликованной карты.
    if (file.includes('/@mermaid-js/parser/') && source.includes('/.pnpm/langium@')) {
      const map = JSON.parse(await read(path.join(root, `${file}.map`)))
      for (const [i, id] of map.sources.entries()) {
        const text = map.sourcesContent[i]
        if (id.endsWith('/path-browserify/index.js')) {
          notices.add(`path-browserify\n${text.split("'use strict'")[0]}`)
        }
        collectNotices(text, notices)
      }
    }
  }
  return [...notices].join('\n\n')
}

export async function packageNotices(root, dir, locked, files) {
  const folder = path.join(root, dir)
  const pkg = JSON.parse(await read(path.join(folder, 'package.json')))
  const id = `${pkg.name}@${pkg.version}`
  if (!pkg.version || pkg.version !== locked?.version || pkg.name !== dir.split('node_modules/').at(-1)) {
    throw new Error(`${dir}: ${id} не соответствует package-lock.json`)
  }
  // khroma не объявляет SPDX в package.json; проверяем его исходный файл ниже.
  const license = pkg.license ?? (id === 'khroma@2.1.0' ? 'MIT' : undefined)
  if (typeof license !== 'string' || !license.trim() || (locked.license && locked.license !== license)) {
    throw new Error(`${id}: отсутствует или изменилась лицензия`)
  }
  const names = (await fs.readdir(folder))
    .filter((name) => licenseFile.test(name) || otherNotices.test(name))
    .sort()
  if (!names.some((name) => licenseFile.test(name))) {
    throw new Error(`${id}: не найден LICENSE или COPYING`)
  }
  for (const name of requiredFiles.get(pkg.name) ?? []) {
    if (!names.includes(name)) throw new Error(`${id}: не найден ${name}`)
  }
  const sections = []
  for (const name of names) {
    const text = await read(path.join(folder, name))
    if (licenseFile.test(name) && /^(MIT|ISC|BSD-)/.test(license)) {
      if (
        !/^(?:copyright[ \t]+(?!notice\b)|©)\S+/im.test(text) ||
        !/permission|redistribution/i.test(text) ||
        !/warrant/i.test(text)
      ) {
        throw new Error(`${id}: неполный текст ${name}`)
      }
    }
    if (licenseFile.test(name) && license.includes('Apache-2.0')) {
      requireText(text, `${id}/${name}`, ['Apache License', 'END OF TERMS AND CONDITIONS'])
    }
    if (name === 'LICENSE-MPL') {
      requireText(text, `${id}/${name}`, ['Mozilla Public License Version 2.0', 'Exhibit B'])
    }
    if (licenseFile.test(name) && license.includes('EPL-2.0')) {
      requireText(text, `${id}/${name}`, ['Eclipse Public License - v 2.0'])
      // В §3.2 есть ссылка на Exhibit A даже при утрате самого приложения.
      const exhibit = text.split(/^## Exhibit A\b/m)[1]?.split(/^## /m)[0] ?? ''
      requireText(exhibit, `${id}/${name}: Exhibit A`, [
        'You may add additional accurate notices of copyright ownership.',
        ...(license.includes('GPL-3.0-or-later') ? ['GNU General Public License v3.0 or later'] : [])
      ])
    }
    sections.push(`${name}\n${text}`)
  }
  const inline = await inlineNotices(root, files)
  if (inline) sections.push(`Уведомления из исходного кода\n${inline}`)
  return { id, title: `${id} — ${license}`, text: sections.join('\n\n') }
}

async function bundleInputs(root, packages) {
  const inputs = new Map()
  for (const target of ['main', 'preload', 'renderer']) {
    const file = path.join(root, 'out', target, 'license-inputs.json')
    const files = JSON.parse(await read(file))
    if (!Array.isArray(files) || (!files.length && target !== 'preload')) {
      throw new Error(`Нет списка модулей: ${file}`)
    }
    for (const input of files) {
      const dir = input.match(/^(?:node_modules\/(?:@[^/]+\/)?[^/]+\/)+/)?.[0].slice(0, -1)
      if (!dir || !packages[dir] || input.includes('\\') || path.posix.normalize(input) !== input) {
        throw new Error(`Неизвестный модуль: ${input}`)
      }
      if (!inputs.has(dir)) inputs.set(dir, new Set())
      inputs.get(dir).add(input)
    }
  }
  return inputs
}

export async function buildNotices(root) {
  const { packages } = JSON.parse(await read(path.join(root, 'package-lock.json')))
  const inputs = await bundleInputs(root, packages)
  const bundled = []
  const additional = []
  // Vue реэкспортирует runtime; RoughJS уже содержит свои зависимости, Vite и Rolldown
  // добавляют виртуальные модули. У них нет отдельных путей в chunk.moduleIds.
  const dependency = (parent, name) => {
    const nested = `node_modules/${parent}/node_modules/${name}`
    return packages[nested] ? nested : `node_modules/${name}`
  }
  const extra = [
    'node_modules/vue',
    'node_modules/vite',
    dependency('vite', 'rolldown'),
    ...Object.keys(packages['node_modules/roughjs'].dependencies).map((name) => dependency('roughjs', name))
  ]
  for (const dir of [...new Set([...inputs.keys(), ...extra])].sort()) {
    const item = await packageNotices(root, dir, packages[dir], inputs.get(dir) ?? [])
    const group = inputs.has(dir) ? bundled : additional
    group.push(item)
  }

  // Эти npm-архивы включают чужой код без отдельных записей в lockfile.
  // При смене версии нужно повторить сверку с embedded.txt и указателями на исходники ELK.
  for (const id of ['mermaid@12.4.1', '@mermaid-js/parser@2.0.1', 'elkjs@0.12.2', 'roughjs@4.6.6']) {
    if (!bundled.some((item) => item.id === id)) throw new Error(`Нужна сверка встроенных лицензий: ${id}`)
  }
  const embedded = await read(path.join(root, 'scripts/licenses/embedded.txt'))
  if (
    createHash('sha256').update(embedded).digest('hex') !==
    '84c7886c057e46759c1253b14dd6c913c9f206048dc72e1c455db14dc88ccefe'
  ) {
    throw new Error('Изменён комплект исходных уведомлений scripts/licenses/embedded.txt')
  }
  const sections = [...bundled, ...additional].map(({ title, text }) => `=== ${title} ===\n\n${text}`)
  const content = [
    'Модули из chunks main, preload и renderer',
    bundled.map(({ title }) => title).join('\n'),
    'Реэкспорты, вспомогательный код сборки и зависимости внутри RoughJS',
    additional.map(({ title }) => title).join('\n'),
    ...sections,
    embedded
  ].join('\n\n')
  requireText(content, output, [
    'Knut Sveidqvist',
    'Marijn Haverbeke',
    'Copyright Joyent, Inc.',
    'Copyright 2024 TypeFox GmbH',
    '2017 Kiel University',
    '2021 Kiel University',
    'Copyright 2020 Google LLC',
    'TERMS AND CONDITIONS FOR USE, REPRODUCTION, AND DISTRIBUTION'
  ])
  await fs.writeFile(path.join(root, 'out', output), content)
}

export async function beforePack({ packager }) {
  await buildNotices(packager.projectDir)
}

// Используем дистрибутив целевой платформы, а не Electron хоста кросс-сборки.
export async function afterPack({ packager, appOutDir, electronPlatformName }) {
  const root = packager.projectDir
  const resources = packager.getResourcesDir(appOutDir)
  for (const file of ['LICENSE', 'LICENSES.md', output]) {
    const expected = await read(path.join(root, file === output ? 'out' : '', file))
    if ((await read(path.join(resources, file))) !== expected) throw new Error(`Повреждён ресурс ${file}`)
  }
  const mac = electronPlatformName === 'darwin'
  // При -c.electronDist=<каталог> macPackager копирует только Electron.app, без соседних лицензий.
  const local = mac && typeof packager.config.electronDist === 'string'
  const source = local ? path.resolve(root, packager.config.electronDist) : mac ? resources : appOutDir
  const electron = await read(path.join(source, local ? 'LICENSE' : 'LICENSE.electron.txt'))
  if (electron !== (await read(path.join(root, 'node_modules/electron/LICENSE')))) {
    throw new Error('LICENSE целевого Electron не совпадает с установленным пакетом')
  }
  const credits = await read(path.join(source, 'LICENSES.chromium.html'))
  requireText(credits, 'LICENSES.chromium.html', [
    'The Chromium Project',
    'The Chromium Authors',
    'Node.js is licensed for use as follows:',
    'Copyright Node.js contributors.',
    'Copyright Joyent, Inc.',
    'The externally maintained libraries used by Node.js'
  ])
  if (source !== resources) {
    await fs.writeFile(path.join(resources, 'LICENSE.electron.txt'), electron)
    await fs.writeFile(path.join(resources, 'LICENSES.chromium.html'), credits)
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await buildNotices(process.cwd())
}
