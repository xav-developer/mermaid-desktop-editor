// @vitest-environment jsdom
import { describe, expect, it } from 'vitest'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import mermaid from 'mermaid'
import { MERMAID_DIAGRAM_IDS, MERMAID_DIAGRAM_TYPES } from '@shared/mermaidTypes'

const FIXTURES = path.resolve(process.cwd(), 'tests/fixtures/diagrams')

describe('Mermaid matrix (mermaid@12.2.0)', () => {
  it('has no duplicate ids or fixtures', () => {
    expect(new Set(MERMAID_DIAGRAM_IDS).size).toBe(MERMAID_DIAGRAM_IDS.length)
    expect(new Set(MERMAID_DIAGRAM_TYPES.map((type) => type.fixture)).size).toBe(MERMAID_DIAGRAM_TYPES.length)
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
