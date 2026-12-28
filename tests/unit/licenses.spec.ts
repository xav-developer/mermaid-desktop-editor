import { promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { afterPack, buildNotices, packageNotices } from '../../scripts/licenses.mjs'

let root: string
const dir = 'node_modules/parent/node_modules/es-toolkit'
const pkg = { name: 'es-toolkit', version: '1.0.0', license: 'MIT' }

async function write(file: string, contents: string) {
  const target = path.join(root, file)
  await fs.mkdir(path.dirname(target), { recursive: true })
  await fs.writeFile(target, contents)
}

beforeEach(async () => {
  root = await fs.mkdtemp(path.join(os.tmpdir(), 'mde-notices-'))
})

afterEach(async () => {
  await fs.rm(root, { recursive: true, force: true })
})

describe('лицензии модулей', () => {
  beforeEach(async () => {
    await write(`${dir}/package.json`, JSON.stringify(pkg))
    await write(`${dir}/LICENSE`, await fs.readFile('LICENSE', 'utf8'))
    await write(`${dir}/NOTICE`, 'Original notice\r\n')
  })

  it('сохраняет исходные тексты вложенной версии пакета и уведомления внутри модуля', async () => {
    const notice = '/* Copyright 2020 Example */'
    await write(`${dir}/index.js`, `${notice}\nexport const example = 1`)
    const item = await packageNotices(root, dir, pkg, [`${dir}/index.js`])
    expect(item.title).toBe('es-toolkit@1.0.0 — MIT')
    expect(item.text).toContain(await fs.readFile('LICENSE', 'utf8'))
    expect(item.text).toContain('Original notice\r\n')
    expect(item.text).toContain(notice)
    expect(item.text).not.toContain('export const')
  })

  it.each(['LICENSE', 'NOTICE'])('не допускает пропуск %s', async (file) => {
    await fs.unlink(path.join(root, dir, file))
    await expect(packageNotices(root, dir, pkg, [])).rejects.toThrow(file)
  })

  it.each(['   ', 'MIT', 'Permission is hereby granted without warranty'])(
    'отклоняет неполный текст: %s',
    async (text) => {
      await write(`${dir}/LICENSE`, text)
      await expect(packageNotices(root, dir, pkg, [])).rejects.toThrow('LICENSE')
    }
  )

  it('не принимает упоминание copyright notice в условиях MIT за исходный copyright', async () => {
    const text = await fs.readFile('LICENSE', 'utf8')
    await write(`${dir}/LICENSE`, text.replace(/^Copyright .+$/m, ''))
    await expect(packageNotices(root, dir, pkg, [])).rejects.toThrow('неполный текст')
  })

  it('не подставляет версию или лицензию из lockfile вместо метаданных модуля', async () => {
    await expect(packageNotices(root, dir, { ...pkg, version: '2.0.0' }, [])).rejects.toThrow('package-lock')
    await write(`${dir}/package.json`, JSON.stringify({ name: pkg.name, version: pkg.version }))
    await expect(packageNotices(root, dir, pkg, [])).rejects.toThrow('лицензия')
  })

  it('не игнорирует отсутствующие списки chunks и неизвестные lockfile модули', async () => {
    await write('package-lock.json', JSON.stringify({ packages: {} }))
    await expect(buildNotices(root)).rejects.toThrow('license-inputs.json')
    await write('out/main/license-inputs.json', JSON.stringify([`${dir}/index.js`]))
    await expect(buildNotices(root)).rejects.toThrow('Неизвестный модуль')
  })
})

describe('лицензия elkjs', () => {
  const dir = 'node_modules/elkjs'
  const dual = 'EPL-2.0 OR GPL-3.0-or-later'
  const secondary = 'GNU General Public License v3.0 or later'
  const lastLine = 'You may add additional accurate notices of copyright ownership.'

  async function check(license: string, text: string) {
    const pkg = { name: 'elkjs', version: '0.12.2', license }
    await write(`${dir}/package.json`, JSON.stringify(pkg))
    await write(`${dir}/LICENSE.md`, text)
    return packageNotices(root, dir, pkg, [])
  }

  it.each(['EPL-2.0', dual])('%s: требует раздел Exhibit A до последней строки', async (license) => {
    const original = await fs.readFile(`${dir}/LICENSE.md`, 'utf8')
    const text =
      license === dual
        ? original
        : original.replace(
            secondary,
            '{name license(s),\nversion(s), and exceptions or additional permissions here}.'
          )
    expect((await check(license, text)).text).toContain(text)
    await expect(check(license, text.replace(/^## Exhibit A[\s\S]*/m, ''))).rejects.toThrow('Exhibit A')
    await expect(check(license, text.replace(lastLine, ''))).rejects.toThrow('Exhibit A')
  })

  it('требует указания вторичной лицензии именно в Exhibit A', async () => {
    const text = await fs.readFile(`${dir}/LICENSE.md`, 'utf8')
    await expect(check(dual, `${secondary}\n${text.replace(secondary, '')}`)).rejects.toThrow(secondary)
  })
})

describe('ресурсы целевого Electron', () => {
  const credits = [
    'The Chromium Project',
    'The Chromium Authors',
    'Node.js is licensed for use as follows:',
    'Copyright Node.js contributors.',
    'Copyright Joyent, Inc.',
    'The externally maintained libraries used by Node.js'
  ].join('\n')

  beforeEach(async () => {
    for (const file of ['LICENSE', 'LICENSES.md', 'THIRD-PARTY.txt']) {
      await write(file === 'THIRD-PARTY.txt' ? `out/${file}` : file, file)
      await write(`resources/${file}`, file)
    }
    await write('node_modules/electron/LICENSE', 'Electron')
    await write('node_modules/electron/dist/LICENSES.chromium.html', 'host')
    await write('target/LICENSE.electron.txt', 'Electron')
    await write('target/LICENSES.chromium.html', credits)
  })

  function pack() {
    return afterPack({
      packager: { projectDir: root, config: {}, getResourcesDir: () => path.join(root, 'resources') },
      appOutDir: path.join(root, 'target'),
      electronPlatformName: 'win32'
    })
  }

  it('берёт Chromium и Node из целевой поставки, а не из dist хоста', async () => {
    await pack()
    expect(await fs.readFile(path.join(root, 'resources/LICENSES.chromium.html'), 'utf8')).toBe(credits)
  })

  it('отклоняет Chromium без уведомлений Node.js', async () => {
    await write('target/LICENSES.chromium.html', 'The Chromium Project\nThe Chromium Authors')
    await expect(pack()).rejects.toThrow('Node.js')
  })

  it('останавливает упаковку при несовпадении ресурса с собранным текстом', async () => {
    await write('resources/THIRD-PARTY.txt', 'stale')
    await expect(pack()).rejects.toThrow('THIRD-PARTY.txt')
  })
})
