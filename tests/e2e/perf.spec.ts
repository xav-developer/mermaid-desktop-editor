import { expect, test } from '@playwright/test'
import { promises as fs } from 'node:fs'
import path from 'node:path'
import { activeTab, launchApp, setContent, waitForRender } from './helpers'

function flowchart(nodeCount: number): string {
  const lines = ['flowchart TD']
  for (let i = 0; i < nodeCount; i++) {
    lines.push(`  N${i}[Узел ${i}] --> N${(i + 1) % nodeCount}[Узел ${(i + 1) % nodeCount}]`)
  }
  return lines.join('\n')
}

interface Measurement {
  nodes: number
  chars: number
  renderMs: number
  totalMs: number
  kind: string
}

test('производительность рендеринга: baseline для 10/100/400 узлов', async () => {
  test.setTimeout(180_000)
  const launched = await launchApp()
  const { page } = launched
  const measurements: Measurement[] = []
  try {
    for (const nodes of [10, 100, 400]) {
      const code = flowchart(nodes)
      const started = Date.now()
      await setContent(page, code)
      const kind = await waitForRender(page)
      const totalMs = Date.now() - started
      const tab = await activeTab(page)
      measurements.push({ nodes, chars: code.length, renderMs: tab.render.ms, totalMs, kind })
      expect(kind).toBe('ok')
    }

    const report = {
      generatedAt: new Date().toISOString(),
      platform: process.platform,
      arch: process.arch,
      measurements
    }
    const outDir = path.resolve(process.cwd(), 'test-results')
    await fs.mkdir(outDir, { recursive: true })
    await fs.writeFile(path.join(outDir, 'perf-report.json'), JSON.stringify(report, null, 2), 'utf8')

    const medium = measurements.find((item) => item.nodes === 100)
    const big = measurements.find((item) => item.nodes === 400)
    expect(medium?.renderMs ?? 0).toBeLessThan(4_000)
    expect(big?.renderMs ?? 0).toBeLessThan(8_000)
    expect(big?.totalMs ?? 0).toBeLessThan(12_000)
  } finally {
    await launched.close()
  }
})
