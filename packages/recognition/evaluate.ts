import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import sharp from 'sharp'
import { type Invoice, z } from '@club/shared'
import { recognize } from './src/document.ts'

// Evaluation output must not include filenames, ticket numbers or extracted text.
const {
  values: { root, labels },
} = parseArgs({ options: { root: { type: 'string' }, labels: { type: 'string' } } })
const expectedFields = z.record(z.string(), z.union([z.number(), z.string()]))
const scores = new Map<string, { correct: number; missing: number; wrong: number }>()
const totals = { files: 0, invoices: 0, review: 0, missed: 0, ignored: 0, errors: 0 }
const start = performance.now()
function compare(bills: Invoice[], expected: z.infer<typeof expectedFields>) {
  for (const [key, reference] of Object.entries(expected)) {
    const entry = scores.get(key) ?? { correct: 0, missing: 0, wrong: 0 }
    const value = bills.length === 1 ? bills[0][key as keyof Invoice] : undefined
    const normalize = (v: unknown) =>
      String(v)
        .normalize('NFKC')
        .replace(['date', 'travelDate'].includes(key) ? /\D/g : /\s/g, '')
    if (value == null || value === '') entry.missing++
    else if (normalize(value) === normalize(reference)) entry.correct++
    else entry.wrong++
    scores.set(key, entry)
  }
}
async function read(data: Uint8Array) {
  totals.files++
  try {
    const result = await recognize(data)
    totals.invoices += result.invoices.length
    totals.review += result.invoices.filter((b) => b.uncertain).length
    totals.missed += result.missed.length
    totals.ignored += result.ignored.length
    return result.invoices
  } catch {
    totals.errors++
    return []
  }
}
async function samples(root: string) {
  const references = labels
    ? z
        .record(z.string().regex(/^[0-9a-f]{64}\/[1-9]\d*$/), expectedFields)
        .parse(JSON.parse(readFileSync(labels, 'utf8')))
    : {}
  const seen = new Set<string>()
  for (const file of readdirSync(root, { withFileTypes: true, recursive: true })) {
    if (!file.isFile() || !/\.pdf$/i.test(file.name)) continue
    const path = join(file.parentPath, file.name)
    if (statSync(path).size > 20 * 1024 * 1024) continue
    const data = readFileSync(path)
    const hash = createHash('sha256').update(data).digest('hex')
    if (seen.has(hash)) continue
    seen.add(hash)
    const pages = Object.keys(references).filter((key) => key.startsWith(hash + '/'))
    if (labels && !pages.length) continue
    const bills = await read(data)
    for (const key of pages) {
      const page = Number(key.split('/')[1])
      compare(
        bills.filter((b) => b.pages.includes(page)),
        references[key],
      )
    }
  }
  for (const [key, expected] of Object.entries(references))
    if (!seen.has(key.split('/')[0])) compare([], expected)
}
async function perspective(data: Buffer) {
  const { ready, arena } = await import('./src/image.ts')
  await ready
  const { default: cv } = await import('@techstark/opencv-js')
  const {
    data: pixels,
    info: { width: w, height: h },
  } = await sharp(data).greyscale().raw().toBuffer({ resolveWithObject: true })
  const memory = arena()
  try {
    const input = memory.use(cv.matFromArray(h, w, cv.CV_8UC1, pixels))
    const out = memory.use(new cv.Mat())
    const points = (xy: number[]) => memory.use(cv.matFromArray(4, 1, cv.CV_32FC2, xy))
    const transform = memory.use(
      cv.getPerspectiveTransform(
        points([0, 0, w, 0, 0, h, w, h]),
        points([50, 30, w - 70, 2, 5, h - 2, w - 5, h - 60]),
      ),
    )
    cv.warpPerspective(
      input,
      out,
      transform,
      new cv.Size(w, h),
      cv.INTER_LINEAR,
      cv.BORDER_CONSTANT,
      new cv.Scalar(120),
    )
    return await sharp(out.data, { raw: { width: w, height: h, channels: 1 } })
      .png()
      .toBuffer()
  } finally {
    memory.close()
  }
}
async function images() {
  const data = readFileSync(new URL('./tests/fixtures/invoice.png', import.meta.url))
  const expected = {
    number: '26123456789012345678',
    date: '2026-02-05',
    cents: 10600,
    buyer: '示例大学',
    seller: '示例酒店有限公司',
    buyerTax: '91330000123456789X',
  }
  const variants = [
    sharp(data),
    sharp(data).rotate(270),
    sharp(data).rotate(180),
    sharp(data).rotate(-5, { background: 'white' }),
    sharp(await perspective(data)),
    sharp(data).blur(1.5),
    sharp(data).resize(640),
    sharp(data).jpeg({ quality: 25 }),
  ]
  for (const image of variants) compare(await read(await image.toBuffer()), expected)
}
if (root) await samples(root)
else if (labels) throw Error('标注需要搭配 --root 指定样本目录')
else await images()
console.log({ ...totals, seconds: Math.round(performance.now() - start) / 1000 })
if (scores.size) console.table(Object.fromEntries(scores))
if (!totals.files || totals.errors || Array.from(scores.values()).some((row) => row.missing || row.wrong))
  process.exitCode = 1
