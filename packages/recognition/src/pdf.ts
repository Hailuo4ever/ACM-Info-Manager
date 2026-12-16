import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { getDocument, OPS, Util, type PDFPageProxy } from 'pdfjs-dist/legacy/build/pdf.mjs'
import { clean, type Word } from './layout.ts'
import { railway } from './xml.ts'
import type { Fields } from './values.ts'
import { codes, type Code } from './qr.ts'

const dist = dirname(fileURLToPath(import.meta.resolve('pdfjs-dist/package.json')))
const assets = (folder: string) => join(dist, folder) + '/'
async function wordsOf(page: PDFPageProxy) {
  const viewport = page.getViewport({ scale: 1, rotation: 0 })
  const content = await page.getTextContent()
  const words: Word[] = []
  for (const item of content.items) {
    if (!('str' in item)) continue
    const text = clean(item.str)
    if (!text) continue
    const [, , , , x, y] = Util.transform(viewport.transform, item.transform)
    const height = Math.abs(item.height)
    words.push({
      text,
      x: x / viewport.width,
      y: (y - height * 0.35) / viewport.height,
      right: (x + item.width) / viewport.width,
      height: height / viewport.height,
    })
  }
  return words
}
async function rasterInfo(page: PDFPageProxy) {
  const { fnArray, argsArray } = await page.getOperatorList()
  const viewport = page.getViewport({ scale: 1, rotation: 0 })
  let matrix = viewport.transform
  const stack: number[][] = []
  let scan = false
  const qr: { x: number; y: number; size: number }[] = []
  for (const [i, op] of fnArray.entries()) {
    if (op === OPS.save || op === OPS.paintFormXObjectBegin) stack.push(matrix)
    if (op === OPS.paintFormXObjectBegin && argsArray[i][0]) matrix = Util.transform(matrix, argsArray[i][0])
    if (op === OPS.restore || op === OPS.paintFormXObjectEnd) matrix = stack.pop() ?? viewport.transform
    if (op === OPS.transform) matrix = Util.transform(matrix, argsArray[i])
    if (
      op === OPS.paintImageXObject ||
      op === OPS.paintInlineImageXObject ||
      op === OPS.paintImageMaskXObject
    ) {
      const [a, b, c, d] = matrix
      const width = Math.hypot(a, b),
        height = Math.hypot(c, d)
      if (width * height > viewport.width * viewport.height * 0.15) scan = true
      if (Math.min(width, height) > 15 && Math.abs(width - height) < Math.max(width, height) * 0.15) {
        const x = matrix[4] + (a + c) / 2,
          y = matrix[5] + (b + d) / 2
        qr.push({ x: x / viewport.width, y: y / viewport.height, size: Math.max(width, height) })
      }
    }
  }
  return { scan, qr }
}
type CanvasFactory = {
  create: (
    w: number,
    h: number,
  ) => {
    canvas: HTMLCanvasElement & { toBuffer: (format: string) => Buffer }
    context: CanvasRenderingContext2D
  }
  destroy: (surface: object) => void
}
async function render(
  page: PDFPageProxy,
  factory: CanvasFactory,
  clip?: { x: number; y: number; size: number },
) {
  const dimensions = page.getViewport({ scale: 1, rotation: 0 })
  const scale = clip
    ? Math.min(6, 380 / clip.size)
    : Math.min(3, 1900 / Math.max(dimensions.width, dimensions.height))
  const viewport = page.getViewport({ scale, rotation: 0 })
  const width = clip ? Math.ceil(clip.size * scale) + 40 : Math.ceil(viewport.width)
  const height = clip ? width : Math.ceil(viewport.height)
  const transform = clip
    ? [1, 0, 0, 1, width / 2 - clip.x * viewport.width, height / 2 - clip.y * viewport.height]
    : undefined
  const surface = factory.create(width, height)
  try {
    await page.render({ canvas: surface.canvas, canvasContext: surface.context, viewport, transform }).promise
    return { width, height, png: surface.canvas.toBuffer('image/png') }
  } finally {
    factory.destroy(surface)
  }
}
export async function* pdfPages(data: Uint8Array) {
  const task = getDocument({
    data: new Uint8Array(data),
    cMapUrl: assets('cmaps'),
    cMapPacked: true,
    standardFontDataUrl: assets('standard_fonts'),
    wasmUrl: assets('wasm'),
    useSystemFonts: false,
    verbosity: 0,
    maxImageSize: 48000000,
  })
  try {
    const doc = await task.promise
    const embedded = new Map<string, Fields>()
    const attachments: Record<string, { content: Uint8Array }> | null = await doc.getAttachments()
    for (const item of Object.values(attachments ?? {})) {
      const ticket = railway(item.content)
      if (ticket?.number) embedded.set(ticket.number, ticket)
    }
    for (let index = 1; index <= doc.numPages; index++) {
      const page = await doc.getPage(index)
      try {
        const words = await wordsOf(page)
        const info = await rasterInfo(page)
        const factory = doc.canvasFactory as CanvasFactory
        const qr: Code[] = []
        for (const clip of info.qr) {
          const crop = await render(page, factory, clip)
          for (const code of await codes(crop.png, crop.width, crop.height))
            qr.push({ x: clip.x, y: clip.y, fields: code.fields })
        }
        yield {
          index,
          words,
          embedded,
          single: doc.numPages === 1,
          scan: info.scan,
          qr,
          image: async () => (await render(page, factory)).png,
        }
      } finally {
        page.cleanup()
      }
    }
  } finally {
    await task.destroy()
  }
}
