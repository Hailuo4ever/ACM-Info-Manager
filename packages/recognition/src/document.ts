import type { InvoicePreview, InvoiceResult } from '@club/shared'
import { visible, printedId } from './fields.ts'
import { inside, lines, regions, rowText, section, type Word, type Region } from './layout.ts'
import { pdfPages } from './pdf.ts'
import { codes, type Code } from './qr.ts'
import { reconcile, type Reading } from './reconcile.ts'
import type { Fields } from './values.ts'
import type { Mode } from './index.ts'

type Page = {
  index: number
  words: Word[]
  embedded: Map<string, Fields>
  single: boolean
  scan: boolean
  qr: Code[]
  image: () => Promise<Uint8Array>
}
type Ticket = { records: Reading[]; printedId?: string }
const complete = (fields?: Fields) => fields?.number && fields.cents != null
function split(words: Word[], bounds: Region[]) {
  return bounds.map((region) => {
    const cells = section(words, region)
    return { region, cells, pdf: visible(cells) }
  })
}
function needsScan(page: Page, fields?: Fields) {
  if (fields?.number && page.embedded.has(fields.number)) return false
  if (fields && !complete(fields) && !page.qr.length) return true
  return page.scan && !(complete(fields) && fields?.buyer && fields.buyerTax && fields.date)
}
async function scanPage(page: Page) {
  const { scanImage } = await import('./ocr.ts')
  const { image, words } = await scanImage(await page.image())
  const { width, height, pixels } = image
  const { default: sharp } = await import('sharp')
  const png = await sharp(pixels, { raw: { width, height, channels: 1 } })
    .png()
    .toBuffer()
  const qr = await codes(png, width, height)
  return { image, words, qr }
}
function needsRetry(words: Word[], fields?: Fields) {
  if (!fields) return words.some((w) => /发票号码|开票日期|税额|价税合计|旅客姓名/.test(w.text))
  if (!complete(fields) || !fields.buyerTax) return true
  const total = (fields.cents! / 100).toFixed(2)
  return words.some(
    (w) => (w.score ?? 1) < 0.88 && (w.text.includes(fields.number!) || w.text.includes(total)),
  )
}
function previewRows(words: Word[], invoice: boolean) {
  const rows = lines(words).map(rowText)
  if (invoice) return rows
  return rows.map((row) =>
    row
      .replace(/(?:\d\s*){0,14}(?:[*×•]\s*){2,}(\d{3}[\dXx])(?!\d)/g, '****$1')
      .replace(/(?<![A-Za-z0-9])(?:\d[\s-]*){14}(?:(?:\d[\s-]*){3})?[\dXx](?![A-Za-z0-9])/g, '[证件号已隐藏]')
      .replace(/((?:身份证号|证件号|护照号)码?:?)\s*[A-Za-z0-9-]{6,}/g, '$1[已隐藏]'),
  )
}
async function pageTickets(page: Page, mode: Mode, pages: InvoicePreview['pages']) {
  let parts = split(page.words, regions(page.words))
  const scan = parts.some((part) => needsScan(page, part.pdf)) ? await scanPage(page) : undefined
  if (scan) {
    const bounds = regions(scan.words)
    if (bounds.length > parts.length) parts = split(page.words, bounds)
  }
  const index = page.index
  const tickets: Ticket[] = []
  const allCodes = page.qr.concat(scan?.qr ?? [])
  for (const { region, cells, pdf } of parts) {
    const qr = allCodes.filter((c) => inside(region, c.x, c.y)).map((c) => c.fields)
    const words = scan ? section(scan.words, region) : []
    const ocr = visible(words)
    let extra: Word[] = []
    if (scan && needsRetry(words, ocr)) {
      const { reread } = await import('./ocr.ts')
      extra = await reread(scan.image, region)
    }
    const second = visible(extra)
    const number = pdf?.number || ocr?.number || second?.number || qr[0]?.number
    let xml = number ? page.embedded.get(number) : undefined
    if (!xml && page.single && parts.length === 1 && page.embedded.size === 1)
      xml = page.embedded.values().next().value
    const invoice = xml ?? pdf ?? ocr ?? second ?? qr[0]
    if (mode === 'preview' || (mode === 'payment' && !invoice)) {
      const rows = previewRows(cells, !!invoice)
      if (rows.length) pages.push({ page: index, source: 'PDF', rows })
      const additional = previewRows(words, !!invoice).filter((row) => !rows.includes(row))
      if (additional.length) pages.push({ page: index, source: 'OCR', rows: additional })
    }
    if (!invoice) continue
    const records: Reading[] = []
    if (xml) records.push({ page: index, source: 'XBRL', fields: xml })
    if (pdf) records.push({ page: index, source: 'PDF', fields: pdf })
    for (const fields of qr) records.push({ page: index, source: '二维码', fields })
    if (ocr) records.push({ page: index, source: 'OCR', fields: ocr, words })
    if (second) records.push({ page: index, source: ocr ? 'OCR复读' : 'OCR', fields: second, words: extra })
    const id =
      mode === 'preview' ? printedId(cells, invoice.type) || printedId(words, invoice.type) : undefined
    tickets.push({ records, printedId: id })
  }
  const text = page.words
    .concat(scan?.words ?? [])
    .map((w) => w.text)
    .join('')
  const other =
    /支付成功|支付凭证|付款成功|交易单号|订单详情|订单编号|订单号|收款凭证|行程清单|预订成功/.test(text)
  return { tickets, other }
}

export async function recognize(
  data: Uint8Array,
  mode: Mode = 'invoice',
): Promise<InvoiceResult | InvoicePreview> {
  const missed: number[] = [],
    ignored: number[] = []
  const pages: InvoicePreview['pages'] = []
  const groups = new Map<string, Ticket>()
  const pdf = Buffer.from(data.subarray(0, 4)).toString() === '%PDF'
  const document: AsyncIterable<Page> | Page[] = pdf
    ? pdfPages(data)
    : [
        {
          index: 1,
          words: [],
          embedded: new Map(),
          single: true,
          scan: true,
          qr: [],
          image: async () => data,
        },
      ]
  for await (const page of document) {
    const { tickets, other } = await pageTickets(page, mode, pages)
    if (!tickets.length) (other ? ignored : missed).push(page.index)
    for (const ticket of tickets) {
      const number = ticket.records.find((r) => r.fields.number)?.fields.number
      const code = ticket.records.find((r) => r.fields.code)?.fields.code ?? ''
      const key = number ? code + '-' + number : 'unknown-' + groups.size
      const prior = groups.get(key)
      if (prior) {
        prior.records.push(...ticket.records)
        prior.printedId ??= ticket.printedId
      } else groups.set(key, ticket)
    }
  }
  const invoices = Array.from(groups.values(), ({ records, printedId }) => {
    const bill = reconcile(records)
    return printedId ? { ...bill, printedId } : bill
  })
  return mode === 'invoice' ? { invoices, missed, ignored } : { invoices, missed, ignored, pages }
}
