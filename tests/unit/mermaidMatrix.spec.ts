// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import mermaid from 'mermaid'
import { MERMAID_DIAGRAM_IDS, MERMAID_DIAGRAM_TYPES } from '@shared/mermaidTypes'
import { completionWords, identifierContext } from '@renderer/editor/completionContext'

const FIXTURES = path.resolve(process.cwd(), 'tests/fixtures/diagrams')

describe('Mermaid matrix (mermaid@12.2.0)', () => {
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

  it('rejects unknown syntax', async () => {
    const parsed = await mermaid.parse('totallyNotAMermaidDiagram\n  x --> y', { suppressErrors: true })
    expect(parsed).toBe(false)
  })
})
