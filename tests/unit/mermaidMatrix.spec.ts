// @vitest-environment jsdom
import { beforeAll, describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { syntaxTree } from '@codemirror/language'
import { EditorState } from '@codemirror/state'
import mermaid from 'mermaid'
import installed from 'mermaid/package.json'
import manifest from '../../package.json'
import lock from '../../package-lock.json'
import { MERMAID_VERSION } from '@shared/constants'
import { MERMAID_DIAGRAM_IDS, MERMAID_DIAGRAM_TYPES } from '@shared/mermaidTypes'
import { completionWords, identifierContext } from '@renderer/editor/completionContext'
import { mermaidStreamLanguage } from '@renderer/editor/mermaidLanguage'
import { buildMermaidConfig } from '@renderer/mermaid/diagramConfig'

const FIXTURES = path.resolve(process.cwd(), 'tests/fixtures/diagrams')
const additionalDiagrams = [
  { id: 'flowchart-elk', source: 'flowchart-elk TD\nA --> B' },
  { id: 'railroad', source: 'railroad-beta\ndigit = terminal("0") ;' },
  { id: 'railroadPeg', source: 'railroad-peg-beta\nDigit <- "0" ;' }
]

describe('Mermaid matrix (mermaid@12.4.1)', () => {
  beforeAll(() => mermaid.initialize(buildMermaidConfig('light')))

  it('версия движка совпадает в зависимости, lockfile, установленном пакете и интерфейсе', () => {
    const version = manifest.dependencies.mermaid
    expect(version).toBe('12.4.1')
    expect(lock.packages[''].dependencies.mermaid).toBe(version)
    expect(lock.packages['node_modules/mermaid'].version).toBe(version)
    expect(installed.version).toBe(version)
    expect(MERMAID_VERSION).toBe(version)
  })

  it('реестр содержит каталог, три дополнительных id и два служебных детектора', () => {
    const registered = mermaid.getRegisteredDiagramsMetadata().map(({ id }) => id)
    const extra = additionalDiagrams.map(({ id }) => id)
    expect(registered.sort()).toEqual([...MERMAID_DIAGRAM_IDS, ...extra, 'error', '---'].sort())
    expect(mermaid.detectType('error')).toBe('error')
    expect(mermaid.detectType('---')).toBe('---')
    expect(mermaid.detectType('info')).toBe('info')
  })

  it.each(additionalDiagrams)('разбирает $id вне каталога', async ({ id, source }) => {
    expect(await mermaid.parse(source)).toMatchObject({ diagramType: id })
  })

  it.each(['agentflow', 'agentflow-beta'])('разбор, подсветка и подсказка для %s', async (header) => {
    const fixture = await fs.readFile(path.join(FIXTURES, 'agentflow.mmd'), 'utf8')
    expect(fixture).toMatch(/^agentflow-beta\s/)
    const doc = fixture.replace(/^agentflow-beta/, header)
    expect(await mermaid.parse(doc)).toMatchObject({ diagramType: 'agentflow' })
    const state = EditorState.create({ doc, extensions: [mermaidStreamLanguage] })
    expect(syntaxTree(state).topNode.firstChild).toMatchObject({
      name: 'diagram',
      from: 0,
      to: header.length
    })
    const completion = completionWords(header.slice(0, -1), false)
    expect(completion?.from).toBe(0)
    expect(completion?.words).toContain(header)
  })

  it.each(['A[Alpha]e1@-->B', 'A e1@--> B'])('принимает edge ID e1: %s', async (edge) => {
    expect(await mermaid.parse(`flowchart LR\n${edge}`)).toMatchObject({ diagramType: 'flowchart-v2' })
  })

  it('отклоняет скобки в edge ID', async () => {
    expect(await mermaid.parse('flowchart LR\nA one(1)@--> B', { suppressErrors: true })).toBe(false)
  })

  it.each([
    'flowchart TD\n A["C:\\"] --> B',
    'graph LR\n A["C:\\\\"] --> B',
    'flowchart TD\n A["C:\\nfolder\\"] --> B',
    'flowchart TD\n A["start\n X --> Ghost --> Y\n C:\\"] --> B',
    'flowchart TD\n A -->|"C:\\"| B',
    'flowchart TD\n A["#quot;Ghost#quot; #34;input#34; C:\\"] --> B',
    'flowchart TD\n A["`\\*literal\\* C:\\`"] --> B'
  ])('repair5: pinned lexer закрывает label после backslash: %s', async (source) => {
    expect(await mermaid.parse(source, { suppressErrors: true })).not.toBe(false)
    expect(identifierContext(source + '\n')?.identifiers).toEqual(['A', 'B'])
    expect(completionWords(source + '\n', true)?.words).toContain('subgraph')
    expect(identifierContext(source + '\n%% Fake --> Comment\nB --> ')?.identifiers).toEqual(['A', 'B'])
    const inside = source.slice(0, source.lastIndexOf('"'))
    expect(identifierContext(inside)).toBeNull()
    expect(completionWords(inside, true)).toBeNull()
  })

  it('repair5: JS backslash-quote не является Mermaid escape; entity остаётся внутри label', async () => {
    const invalid = 'flowchart TD\n A["label \\" --> Ghost[inside]"] --> B'
    expect(await mermaid.parse(invalid, { suppressErrors: true })).toBe(false)
    const valid = 'flowchart TD\n A["label #quot; --> Ghost[inside]"] --> B'
    expect(await mermaid.parse(valid, { suppressErrors: true })).not.toBe(false)
    expect(identifierContext(valid + '\n')?.identifiers).toEqual(['A', 'B'])
    const inside = valid.slice(0, valid.indexOf('Ghost') + 2)
    expect(identifierContext(inside)).toBeNull()
    expect(completionWords(inside, true)).toBeNull()
  })

  it.each([
    'flowchart TD\n A[label --> Ghost --> text] --> B',
    'flowchart TD\n A["label --> Ghost[inside]"] --> B',
    'flowchart LR\n A(["label --> Ghost --> text"]) --> B',
    'graph LR\n A -->|label --> Ghost| B'
  ])('repair2: parser-valid labels не дают ложных identifiers: %s', async (source) => {
    expect(await mermaid.parse(source, { suppressErrors: true })).not.toBe(false)
    expect(identifierContext(source + '\nG')?.identifiers).toEqual(['A', 'B'])
  })
  it('has no duplicate ids or fixtures', () => {
    expect(new Set(MERMAID_DIAGRAM_IDS).size).toBe(MERMAID_DIAGRAM_IDS.length)
    expect(new Set(MERMAID_DIAGRAM_TYPES.map((type) => type.fixture)).size).toBe(MERMAID_DIAGRAM_TYPES.length)
  })

  it.each([
    "flowchart TD\n A[User's input] --> B",
    "flowchart TD\n A[Users' input\n X --> Ghost --> Y\n end] --> B",
    "flowchart TD\n A -->|User's input| B",
    'flowchart TD\n A["User\'s #quot;input#quot;\n X --> Ghost --> Y\n end"] --> B',
    "sequenceDiagram\n participant A as User's client\n participant B as Users' server"
  ])('repair4: apostrophe — обычный текст, не quote delimiter: %s', async (source) => {
    expect(await mermaid.parse(source, { suppressErrors: true })).not.toBe(false)
    expect(identifierContext(source + '\n')?.identifiers).toEqual(['A', 'B'])
    expect(completionWords(source + '\n', true)?.words).toContain(
      source.startsWith('sequence') ? 'participant' : 'subgraph'
    )
    if (source.startsWith('flowchart')) {
      const inside = source.slice(0, source.indexOf('input') + 3)
      expect(identifierContext(inside)).toBeNull()
      expect(completionWords(inside, true)).toBeNull()
      expect(identifierContext(source + "\n%% Ignore's --> Fake\n A --> ")?.identifiers).toEqual(['A', 'B'])
    }
  })

  it.each([
    'flowchart TD\n A["start\n X --> Ghost --> Y\n end"] --> B',
    'flowchart TD\n A[start\n X --> Ghost --> Y\n end] --> B',
    'flowchart TD\n A(["start\n X --> Ghost --> Y\n end"]) --> B'
  ])('repair3: multiline label сохраняет lexical state: %s', async (source) => {
    expect(await mermaid.parse(source, { suppressErrors: true })).not.toBe(false)
    expect(identifierContext(source + '\nG')?.identifiers).toEqual(['A', 'B'])
    const inside = source.slice(0, source.indexOf('Ghost') + 2)
    expect(identifierContext(inside)).toBeNull()
    expect(completionWords(inside, true)).toBeNull()
    expect(identifierContext(source + '\n%% Fake --> Comment\nB --> ')?.identifiers).toEqual(['A', 'B'])
    expect(completionWords(source + '\n', true)?.words).toContain('subgraph')
  })

  it('parses every fixture into the expected diagram id', async () => {
    const files = (await fs.readdir(FIXTURES)).filter((file) => file.endsWith('.mmd'))
    expect(files).toHaveLength(34)
    expect(files.sort()).toEqual(MERMAID_DIAGRAM_TYPES.map((type) => type.fixture).sort())
    const failures: string[] = []
    for (const type of MERMAID_DIAGRAM_TYPES) {
      const code = await fs.readFile(path.join(FIXTURES, type.fixture), 'utf8')
      const parsed = await mermaid.parse(code, { suppressErrors: true })
      if (!parsed || parsed.diagramType !== type.id) {
        failures.push(`${type.fixture}: expected ${type.id}, got ${parsed ? parsed.diagramType : 'false'}`)
      }
    }
    expect(failures).toEqual([])
  })

  it.each(['totallyNotAMermaidDiagram\n  x --> y', 'abnf', 'zenuml'])(
    'отклоняет неизвестный синтаксис: %s',
    async (source) => {
      expect(() => mermaid.detectType(source)).toThrow()
      expect(await mermaid.parse(source, { suppressErrors: true })).toBe(false)
    }
  )
})
