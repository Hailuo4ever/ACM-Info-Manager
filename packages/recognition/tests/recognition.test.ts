import { copyFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { invoicePreview, invoiceResult, randomId } from '@club/shared'
import { parties, printedId, visible } from '../src/fields.ts'
import { createRecognizer } from '../src/index.ts'
import { qrFields } from '../src/qr.ts'
import { reconcile } from '../src/reconcile.ts'
import { chineseCents, money, taxId } from '../src/values.ts'
import { railway } from '../src/xml.ts'

function words(...rows: string[]) {
  return rows.map((text, i) => ({ text, x: 0.05, y: 0.05 + i * 0.06, height: 0.02, right: 0.45 }))
}

it('compares signed amounts in cents and checks uppercase, VAT and QR totals', () => {
  expect(money('1,001.09')).toBe(100109)
  expect(money('0.1')).toBe(10)
  for (const value of ['', '0.009', 'NaN', '-1.2']) expect(money(value)).toBeNull()
  expect(chineseCents('壹万零贰拾元零伍分')).toBe(1002005)
  expect(chineseCents('负叁拾玖圆捌角整')).toBe(-3980)
  expect(qrFields('https://example.org/order')).toBeUndefined()
  expect(qrFields('01,01,1234567890,12345678,9.00,20260401')).toMatchObject({ netCents: 900 })
  const number = '00000000000000000001'
  const code = qrFields('01,32,,' + number + ',40.80,20260205')!
  const bill = reconcile([
    {
      page: 1,
      source: 'PDF',
      fields: { number, cents: 3980, netCents: 3800, taxCents: 180, upperAmount: '叁拾玖元捌角' },
    },
    { page: 1, source: '二维码', fields: code },
  ])
  expect(bill).toMatchObject({
    cents: null,
    uncertain: true,
    evidence: { number: { status: '已交叉验证' }, cents: { status: '需复核' } },
  })
  expect(bill.evidence?.cents.candidates.map((c) => c.value)).toEqual([3980, 4080, 3980, 3980])
})

it('keeps tax IDs on their own side and stops a printed ID before the next column', () => {
  const label = '统一社会信用代码/纳税人识别号:'
  const buyerTax = '12345678901234567',
    sellerTax = '91330000333333333X'
  const cell = (text: string, x: number, right: number) => ({ text, x, right, y: 0.315, height: 0.02 })
  const left = cell(label, 0.05, 0.26),
    right = cell(label, 0.53, 0.74)
  const a = cell(buyerTax, 0.25, 0.46),
    b = cell(sellerTax, 0.73, 0.95)
  expect(
    parties([
      [a, b],
      [left, right],
    ]),
  ).toEqual({ buyerTax, sellerTax })
  expect(parties([[left, right, b]])).toEqual({ sellerTax })
  expect(parties([[left, a, cell('A', 0.462, 0.478), right, b]])).toEqual({
    buyerTax: buyerTax + 'A',
    sellerTax,
  })
  expect(parties([[cell(label + buyerTax + label + sellerTax, 0.05, 0.95)]])).toEqual({ buyerTax, sellerTax })
  for (const length of [15, 17, 18, 20]) expect(taxId('1'.repeat(length))).toBe('1'.repeat(length))
  expect(taxId('1'.repeat(21))).toBe('')
  for (const prefix of ['证件号码:', ''])
    expect(
      printedId([cell(prefix + '110101****1234', 0.05, 0.35), cell('LEE', 0.42, 0.52)], '铁路电子客票'),
    ).toBe('110101****1234')
})

it('extracts flight charges and dates independently of the invoice date', () => {
  const fields = visible(
    words(
      '航空运输电子客票行程单',
      '发票号码:00000000000000000001',
      '开票日期:2026年01月19日',
      '旅客姓名:测试乙',
      '出发机场:甲机场',
      '到达机场:乙机场',
      '航班号:CA1234',
      '乘机日期:2026-02-05',
      '票价:¥100.00',
      '民航发展基金:¥50.00',
      '燃油附加费:¥30.00',
      '合计:¥180.00',
    ),
  )!
  expect(reconcile([{ page: 1, source: 'PDF', fields }])).toMatchObject({
    fareCents: 10000,
    fuelCents: 3000,
    fundCents: 5000,
    cents: 18000,
    departure: '甲机场',
    destination: '乙机场',
    service: 'CA1234',
    passenger: '测试乙',
    date: '2026-01-19',
    travelDate: '2026-02-05',
    suggestedCategory: '飞机票',
  })
})

it('preserves red hotel invoices and leaves weak OCR results for review', () => {
  const cells = words(
    '发票号码:00000001',
    '*住宿服务*住宿费',
    '入住日期:2026/02/02',
    '退房日期:2026/02/04',
    '原发票号码:99999999999999999999',
    '证件号码:110101200001011234',
    '价税合计(小写)¥-39.80',
  )
  const fields = visible(cells)!
  const bill = reconcile([{ page: 1, source: 'OCR', fields, words: [{ ...cells[0], score: 0.7 }] }])
  expect(bill).toMatchObject({
    checkIn: '2026-02-02',
    checkOut: '2026-02-04',
    suggestedCategory: '住宿费',
    operation: '红字',
    cents: -3980,
    originalNumber: '9'.repeat(20),
    uncertain: true,
    evidence: { number: { status: '需复核' } },
  })
  expect(JSON.stringify(bill)).not.toContain('110101200001011234')
})

it('extracts railway metadata with leading zeroes but excludes full document numbers', () => {
  const xml =
    Buffer.from(`<ticket><ElectronicInvoiceRailwayETicketNumber>00000000000000000001</ElectronicInvoiceRailwayETicketNumber>
    <TypeOfBusiness>售</TypeOfBusiness><TypeOfRailwayTicket>学</TypeOfRailwayTicket>
    <AirConditioningCharacteristics>新空调</AirConditioningCharacteristics>
    <PhonicsOfDepartureStation>Jia</PhonicsOfDepartureStation><PhonicsOfDestinationStation>Yi</PhonicsOfDestinationStation>
    <IdNumber>110101200001011234</IdNumber><measure>iso4217:CNY</measure><Fare>39.80</Fare></ticket>`)
  const fields = railway(xml)
  expect(fields).toMatchObject({
    number: '00000000000000000001',
    railBusiness: '售票',
    railTicketType: '学生票',
    airConditioning: '新空调',
    departurePinyin: 'Jia',
    destinationPinyin: 'Yi',
    currency: 'CNY',
    cents: 3980,
  })
  expect(JSON.stringify(fields)).not.toContain('110101200001011234')
})

it('reads synthetic PDF and image fixtures in a local worker with upload priority and preview-only rows', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'club-read-'))
  const pdf = 'a'.repeat(64),
    image = randomId()
  const worker = createRecognizer(dir)
  try {
    copyFileSync(new URL('./fixtures/tickets.pdf', import.meta.url), join(dir, pdf))
    copyFileSync(new URL('./fixtures/invoice.png', import.meta.url), join(dir, image))
    const order: string[] = []
    const request = async (
      label: string,
      priority: 'background' | 'upload' | 'interactive',
      fileId = pdf,
    ) => {
      const result = await worker.recognize({
        fileId,
        priority,
        mode: priority === 'interactive' ? 'preview' : 'invoice',
      })
      order.push(label)
      return result
    }
    const [raw, , preview, photo] = await Promise.all([
      request('active', 'background'),
      request('batch', 'background'),
      request('preview', 'interactive'),
      request('photo', 'upload', image),
      request('next', 'upload'),
    ])
    expect(order).toEqual(['active', 'photo', 'next', 'preview', 'batch'])
    expect(raw).not.toHaveProperty('pages')
    expect(JSON.stringify(raw)).not.toMatch(/printedId|110101|开票人/)
    // The PDF contains adjacent and stacked tickets, repeats, conflicting totals,
    // a railway attachment, a non-invoice page, an unknown page and a VAT total.
    expect(invoiceResult.parse(raw)).toMatchObject({
      ignored: [5],
      missed: [6],
      invoices: [
        { cents: 3980, pages: [1, 2], buyerTax: '123456789012345678' },
        { cents: null, uncertain: true, pages: [1, 3] },
        { cents: 2105, pages: [2] },
        {
          cents: null,
          source: 'XBRL',
          maskedId: '****123X',
          operation: '退票',
          suggestedCategory: '铁路交通费',
        },
        { cents: 3980, netCents: 3800, taxCents: 180, evidence: { cents: { status: '已交叉验证' } } },
      ],
    })
    const detail = invoicePreview.parse(preview)
    expect(detail.invoices[3].printedId).toBe('110101****123X')
    expect(detail.pages.at(-1)?.rows).toContain('开票人:测试')
    expect(JSON.stringify(preview)).not.toContain('110101200001011234')
    expect(invoiceResult.parse(photo).invoices).toMatchObject([
      { source: 'OCR', number: '26123456789012345678', cents: 10600, buyer: '示例大学', uncertain: true },
    ])
    await expect(request('invalid', 'upload', '../outside')).rejects.toThrow()
  } finally {
    await worker.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 60_000)

it('replaces a timed-out worker, then settles pending reads on close', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'club-restart-'))
  const request = { fileId: randomId(), priority: 'upload', mode: 'invoice' } as const
  const worker = createRecognizer(dir)
  try {
    copyFileSync(new URL('./fixtures/tickets.pdf', import.meta.url), join(dir, request.fileId))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const expired = worker.recognize(request)
    vi.advanceTimersByTime(120_000)
    vi.useRealTimers()
    await expect(expired).rejects.toThrow('中断')
    await expect(worker.recognize(request)).resolves.toMatchObject({ ignored: [5] })
    const pending = Promise.allSettled([worker.recognize(request), worker.recognize(request)])
    await worker.close()
    expect((await pending).every((r) => r.status === 'rejected')).toBe(true)
  } finally {
    vi.useRealTimers()
    await worker.close()
    rmSync(dir, { recursive: true, force: true })
  }
}, 30_000)
