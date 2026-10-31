#!/usr/bin/env node
/** Собирает сведения о лицензиях production-зависимостей в LICENSES.md. */
import { promises as fs } from 'node:fs'
import path from 'node:path'

const root = process.cwd()
const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'))
const deps = Object.keys(pkg.dependencies ?? {}).sort()

const rows = []
for (const name of deps) {
  try {
    const depPkg = JSON.parse(
      await fs.readFile(path.join(root, 'node_modules', name, 'package.json'), 'utf8')
    )
    const license = typeof depPkg.license === 'string' ? depPkg.license : '(см. пакет)'
    const repo = typeof depPkg.repository === 'string' ? depPkg.repository : (depPkg.repository?.url ?? '')
    rows.push(`| ${name} | ${depPkg.version ?? ''} | ${license} | ${repo} |`)
  } catch {
    rows.push(`| ${name} | — | — | — |`)
  }
}

const MIT = `MIT License

Copyright (c) the respective contributors

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.`

const content = `# Сторонние лицензии

Mermaid Desktop Editor распространяется под лицензией MIT.

Приложение включает следующие сторонние компоненты (production-зависимости):

| Пакет | Версия | Лицензия | Репозиторий |
| --- | --- | --- | --- |
${rows.join('\n')}

Кроме того, в поставку входят Electron (MIT), Chromium (BSD-3-Clause и др.) и Node.js (MIT);
их тексты лицензий находятся в ресурсах соответствующих проектов и в каталоге \`LICENSES\`
внутри установленного приложения Electron.

## Текст лицензии MIT

\`\`\`
${MIT}
\`\`\`
`

await fs.writeFile(path.join(root, 'LICENSES.md'), content, 'utf8')
console.log(`LICENSES.md: ${deps.length} зависимостей`)
