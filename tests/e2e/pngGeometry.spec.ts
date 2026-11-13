import { expect, test } from '@playwright/test'
import { launchApp } from './helpers'
import { pngPlan } from '../../src/shared/export'
import { promises as fs } from 'node:fs'
import type { ElectronApplication } from 'playwright'

type CaptureEvidence = { pngs: string[]; closed: number }

async function observeSource(app: ElectronApplication): Promise<void> {
  await app.evaluate(({ app }) => {
    const evidence: CaptureEvidence = { pngs: [], closed: 0 }
    ;(globalThis as typeof globalThis & { pngEvidence: CaptureEvidence }).pngEvidence = evidence
    app.on('browser-window-created', (_event, win) => {
      const api = win.webContents.debugger
      const send = api.sendCommand.bind(api)
      // Только наблюдение: команда, её параметры и ответ production остаются неизменными.
      api.sendCommand = async (...args: Parameters<typeof send>) => {
        const result = await send(...args)
        if (args[0] === 'Page.captureScreenshot') evidence.pngs.push(result.data)
        return result
      }
      win.once('closed', () => {
        evidence.closed++
      })
    })
  })
}

async function verifySourceAndFile(
  app: ElectronApplication,
  file: string,
  width: number,
  height: number,
  background: string | null,
  meet = false
): Promise<void> {
  const saved = (await fs.readFile(file)).toString('base64')
  const proof = await app.evaluate(
    ({ nativeImage }, { saved, width, height, background, meet }) => {
      const evidence = (globalThis as typeof globalThis & { pngEvidence: CaptureEvidence }).pngEvidence
      const pngs = evidence.pngs.splice(0)
      const closed = evidence.closed
      evidence.closed = 0
      const inspect = (data: string) => {
        const image = nativeImage.createFromBuffer(Buffer.from(data, 'base64'))
        const size = image.getSize(),
          bytes = image.toBitmap()
        const pixel = (x: number, y: number) => [
          ...bytes.subarray((y * size.width + x) * 4, (y * size.width + x) * 4 + 4)
        ]
        let mismatch: { x: number; y: number; expected: number[]; actual: number[] } | null = null
        const check = (x: number, y: number, expected: number[]) => {
          const actual = pixel(x, y)
          if (!mismatch && actual.some((value, i) => value !== expected[i]))
            mismatch = { x, y, expected, actual }
        }
        const empty = background === null ? [0, 0, 0, 0] : [255, 255, 255, 255]
        if (meet) {
          // 40×40 viewBox в 80×40 viewport: слева/справа ровно 20 px letterboxing.
          for (let y = 0; y < height; y++)
            for (let x = 0; x < width; x++) check(x, y, x >= 20 && x < 60 ? [0, 0, 255, 255] : empty)
        } else if (width === 1 && height === 1) check(0, 0, [0, 0, 255, 255])
        else {
          check(0, 0, [0, 0, 255, 255])
          check(width - 1, 0, [255, 0, 0, 255])
          check(width - 1, height - 1, [0, 255, 0, 255])
          check(0, height - 1, empty)
          check(width - 1, Math.floor(height / 2), [255, 0, 255, 255])
          check(Math.floor(width / 2), height - 1, [0, 255, 255, 255])
          // Проверяем всю внутреннюю сетку, не только размер bitmap и крайние pixels.
          for (let y = 1; y < height - 1; y++)
            for (let x = 1; x < width - 1; x++) {
              const c = (x + y) % 2 === 0 ? 255 : 0
              check(x, y, [c, c, c, 255])
            }
        }
        return { size, mismatch }
      }
      return {
        captures: pngs.length,
        closed,
        sameBytes: pngs[0] === saved,
        raw: pngs[0] ? inspect(pngs[0]) : null,
        final: inspect(saved)
      }
    },
    { saved, width, height, background, meet }
  )
  expect(proof).toEqual({
    captures: 1,
    closed: 1,
    sameBytes: true,
    raw: { size: { width, height }, mismatch: null },
    final: { size: { width, height }, mismatch: null }
  })
}

for (const display of [1, 1.1, 1.2, 1.25, 1.3, 2]) {
  test(`PNG 101×79: края, alpha и фон при display ${display}`, async () => {
    const run = await launchApp({
      args: [`--force-device-scale-factor=${display}`, '--force-color-profile=srgb']
    })
    try {
      const svg =
        '<svg xmlns="http://www.w3.org/2000/svg" width="101" height="79" viewBox="0 0 101 79">' +
        '<rect width="50.5" height="39.5" fill="#ff0000"/>' +
        '<rect x="50.5" width="50.5" height="39.5" fill="#0000ff"/>' +
        '<rect x="50.5" y="39.5" width="50.5" height="39.5" fill="#00ff00"/>' +
        // Полосы шириной 1 source px обнаруживают потерю правого/нижнего края диаграммы.
        '<rect x="100" y="35" width="1" height="9" fill="#ff00ff"/>' +
        '<rect x="45" y="78" width="11" height="1" fill="#ffff00"/></svg>'
      for (const background of [null, '#ffffff']) {
        for (const scale of [1, 2, 3] as const) {
          const result = await run.page.evaluate(
            ({ svg, background, scale }) =>
              window.api.export.png({
                svg,
                background,
                scale,
                width: 101,
                height: 79,
                suggestedName: 'odd-size.png'
              }),
            { svg, background, scale }
          )
          expect(result.ok, JSON.stringify({ display, scale, background, result })).toBe(true)
          if (!result.ok) throw new Error(JSON.stringify(result))
          expect(result).toMatchObject({ width: 101 * scale, height: 79 * scale, limited: false })
          const image = await run.app.evaluate(
            ({ nativeImage }, { file, scale }) => {
              const image = nativeImage.createFromPath(file),
                size = image.getSize(),
                bytes = image.toBitmap()
              const pixel = (x: number, y: number) => [
                ...bytes.subarray((y * size.width + x) * 4, (y * size.width + x) * 4 + 4)
              ]
              return {
                size,
                corners: [
                  pixel(0, 0),
                  pixel(size.width - 1, 0),
                  pixel(size.width - 1, size.height - 1),
                  pixel(0, size.height - 1)
                ],
                inset: [
                  pixel(10, 10),
                  pixel(size.width - 10, 10),
                  pixel(size.width - 10, size.height - 10),
                  pixel(10, size.height - 10)
                ],
                rightEdge: pixel(size.width - 1, 38 * scale),
                bottomEdge: pixel(48 * scale, size.height - 1)
              }
            },
            { file: result.path, scale }
          )
          expect(image.size).toEqual({ width: 101 * scale, height: 79 * scale })
          for (const pixels of [image.corners, image.inset]) {
            expect(pixels[0]).toEqual([0, 0, 255, 255])
            expect(pixels[1]).toEqual([255, 0, 0, 255])
            expect(pixels[2]).toEqual([0, 255, 0, 255])
            expect(pixels[3]).toEqual(background === null ? [0, 0, 0, 0] : [255, 255, 255, 255])
          }
          expect(image.rightEdge).toEqual([255, 0, 255, 255])
          expect(image.bottomEdge).toEqual([0, 255, 255, 255])
        }
      }
    } finally {
      await run.close()
    }
  })
}

for (const display of [1, 1.1, 1.2, 1.25, 1.3, 1.5, 2]) {
  test(`PNG source/file 1:1: fractional, tiny, stripes, public limit, meet при display ${display}`, async () => {
    const run = await launchApp({
      args: [`--force-device-scale-factor=${display}`, '--force-color-profile=srgb']
    })
    try {
      await observeSource(run.app)
      const actualScale = await run.app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor)
      for (const [width, height, scale] of [
        [1, 1, 1],
        [3, 7, 1],
        [17, 13, 1],
        [103, 83, 1],
        [101, 79, 1],
        [100, 80, 1],
        [100, 80, 2],
        [100, 80, 3],
        [4500, 79, 3],
        [13317, 79, 1],
        [79, 13317, 1],
        [15599, 7, 1],
        [16383, 7, 1],
        [20000, 79, 1],
        ...(display >= 1.3
          ? ([
              [15599, 3, 1],
              [16383, 3, 1]
            ] as const)
          : []),
        ...(display >= 1.5 ? ([[16384, 3, 1]] as const) : [])
      ] as const) {
        const plan = pngPlan(width, height, scale, actualScale),
          w = plan.width,
          h = plan.height
        const svg =
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">` +
          (w === 1 && h === 1
            ? '<rect width="1" height="1" fill="red"/>'
            : '<defs><pattern id="pixels" width="2" height="2" patternUnits="userSpaceOnUse"><rect width="2" height="2" fill="black"/><path d="M0 0h1v1H0z M1 1h1v1H1z" fill="white"/></pattern></defs>' +
              `<rect width="${w / 2}" height="${h / 2}" fill="red"/><rect x="${w / 2}" width="${w / 2}" height="${h / 2}" fill="blue"/>` +
              `<rect x="${w / 2}" y="${h / 2}" width="${w / 2}" height="${h / 2}" fill="#00ff00"/>` +
              `<rect x="1" y="1" width="${w - 2}" height="${h - 2}" fill="url(#pixels)"/>` +
              `<rect x="${w - 1}" y="${Math.floor(h / 2)}" width="1" height="1" fill="magenta"/>` +
              `<rect x="${Math.floor(w / 2)}" y="${h - 1}" width="1" height="1" fill="yellow"/>`) +
          '</svg>'
        for (const background of [null, '#ffffff']) {
          await test.step(
            JSON.stringify({ display, actualScale, width, height, scale, background, plan }),
            async () => {
              const result = await run.page.evaluate((request) => window.api.export.png(request), {
                svg,
                width,
                height,
                scale,
                background,
                suggestedName: 'source-file.png'
              })
              expect(result.ok, JSON.stringify(result)).toBe(true)
              if (!result.ok) throw new Error(JSON.stringify(result))
              expect(result).toMatchObject({ width: w, height: h, limited: plan.limited })
              await verifySourceAndFile(run.app, result.path, w, h, background)
            }
          )
        }
      }
      for (const background of [null, '#ffffff']) {
        const result = await run.page.evaluate((request) => window.api.export.png(request), {
          svg: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="40" viewBox="0 0 40 40" preserveAspectRatio="xMidYMid meet"><rect width="40" height="40" fill="red"/></svg>',
          width: 80,
          height: 40,
          scale: 1 as const,
          background,
          suggestedName: 'meet.png'
        })
        expect(result.ok, JSON.stringify(result)).toBe(true)
        if (!result.ok) throw new Error(JSON.stringify(result))
        expect(result).toMatchObject({ width: 80, height: 40, limited: false })
        await verifySourceAndFile(run.app, result.path, 80, 40, background, true)
      }
    } finally {
      await run.close()
    }
  })
}

for (const display of [1.25, 1.3]) {
  test(`PNG длинные узкие: граница 13312 и public limit при display ${display}`, async () => {
    const run = await launchApp({
      args: [`--force-device-scale-factor=${display}`, '--force-color-profile=srgb']
    })
    try {
      const actualScale = await run.app.evaluate(({ screen }) => screen.getPrimaryDisplay().scaleFactor)
      for (const [width, height, scale] of [
        [13311, 79, 1],
        [13312, 79, 1],
        [13313, 79, 1],
        [4500, 79, 3],
        [15000, 79, 1],
        [15598, 7, 1],
        [15599, 7, 1],
        [16384, 3, 1],
        [20000, 79, 1]
      ] as const) {
        const plan = pngPlan(width, height, scale, actualScale)
        const w = plan.width,
          h = plan.height,
          middleX = Math.floor(w / 2),
          middleY = Math.floor(h / 2)
        // viewBox в единицах результата: маркеры остаются ровно 1 px даже при limited:true.
        // none исключает ожидаемый letterboxing из проверки крайнего ряда/столбца.
        const svg =
          `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">` +
          `<rect width="${w / 2}" height="${h / 2}" fill="#ff0000"/>` +
          `<rect x="${w / 2}" width="${w / 2}" height="${h / 2}" fill="#0000ff"/>` +
          `<rect x="${w / 2}" y="${h / 2}" width="${w / 2}" height="${h / 2}" fill="#00ff00"/>` +
          `<rect x="${w - 1}" y="${middleY}" width="1" height="1" fill="#ff00ff"/>` +
          `<rect x="${middleX}" y="${h - 1}" width="1" height="1" fill="#ffff00"/></svg>`
        for (const background of [null, '#ffffff']) {
          const result = await run.page.evaluate((request) => window.api.export.png(request), {
            svg,
            width,
            height,
            scale,
            background,
            suggestedName: 'wide-size.png'
          })
          const details = JSON.stringify({ display, actualScale, width, height, scale, background, result })
          expect(result.ok, details).toBe(true)
          if (!result.ok) throw new Error(details)
          expect(result, details).toMatchObject({ width: w, height: h, limited: plan.limited })
          const image = await run.app.evaluate(({ nativeImage }, file) => {
            const image = nativeImage.createFromPath(file),
              size = image.getSize(),
              bytes = image.toBitmap()
            const pixel = (x: number, y: number) => [
              ...bytes.subarray((y * size.width + x) * 4, (y * size.width + x) * 4 + 4)
            ]
            return {
              size,
              corners: [
                pixel(0, 0),
                pixel(size.width - 1, 0),
                pixel(size.width - 1, size.height - 1),
                pixel(0, size.height - 1)
              ],
              rightEdge: pixel(size.width - 1, Math.floor(size.height / 2)),
              bottomEdge: pixel(Math.floor(size.width / 2), size.height - 1)
            }
          }, result.path)
          expect(image, details).toEqual({
            size: { width: w, height: h },
            corners: [
              [0, 0, 255, 255],
              [255, 0, 0, 255],
              [0, 255, 0, 255],
              background === null ? [0, 0, 0, 0] : [255, 255, 255, 255]
            ],
            rightEdge: [255, 0, 255, 255],
            bottomEdge: [0, 255, 255, 255]
          })
        }
      }
    } finally {
      await run.close()
    }
  })
}
