import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import Excel from 'exceljs'
import AdmZip from 'adm-zip'
import {
  progress,
  total,
  type Board,
  type Entry,
  type History,
  type Invoice,
  type Material,
} from '@club/shared'
import { build } from '../src/app.ts'
import { backup, restore } from '../src/backup.ts'
import { filePath } from '../src/attachments.ts'
import { open } from '../src/core.ts'
import { runNext } from '../src/recognition.ts'
import { paymentDetails } from '../src/payment.ts'
import { jobs, people as directory } from '../src/schema.ts'
import { eq } from 'drizzle-orm'

let app: Awaited<ReturnType<typeof build>>
let dir: string
const pass = 'temporary-test-password'
const admin = '/api/admin'
const publicPath = '/api/public'
const entry = `${publicPath}/s/test-2026`
const pdf = Buffer.from('%PDF-1.7\nexample\n%%EOF')

function browser() {
  const cookies: Record<string, string> = {}
  async function send(path: string, body?: object, status = 200, contentType?: string) {
    const res = await app.inject({
      method: body === undefined ? 'GET' : 'POST',
      url: path,
      cookies,
      headers: { 'x-club': '1', ...(contentType ? { 'content-type': contentType } : {}) },
      payload: body,
    })
    expect(res.statusCode, `${path} ${res.statusCode >= 400 ? res.body : ''}`).toBe(status)
    for (const cookie of res.cookies) cookies[cookie.name] = cookie.value
    return res
  }
  async function json<T = { id: number }>(path: string, body?: object, status = 200): Promise<T> {
    return (await send(path, body, status)).json()
  }
  async function file(path: string, name: string, content: Buffer = pdf, status = 200) {
    const sep = randomUUID()
    const multipart = Buffer.concat([
      Buffer.from(
        `--${sep}\r\nContent-Disposition: form-data; name="file"; filename="${name}"\r\nContent-Type: application/octet-stream\r\n\r\n`,
      ),
      content,
      Buffer.from(`\r\n--${sep}--\r\n`),
    ])
    return (await send(path, multipart, status, `multipart/form-data; boundary=${sep}`)).json()
  }
  async function upload(
    batch: string,
    kind: Material['kind'],
    base = entry,
    content = pdf,
  ): Promise<Material> {
    return { ...(await file(`${base}/uploads?batch=${batch}`, `${kind}.pdf`, content)), kind }
  }
  return { send, json, file, upload }
}
let staff: ReturnType<typeof browser>
const board = () => staff.json<Board>(admin + '/board')
beforeEach(async () => {
  dir = mkdtempSync(join(tmpdir(), 'acm-collection-'))
  app = await build(dir, pass)
  staff = browser()
  await staff.send('/api/auth/login', { login: 'admin', password: pass })
})
afterEach(async () => {
  await app.close()
  rmSync(dir, { recursive: true, force: true })
})

async function fixture() {
  const { id: a } = await staff.json(admin + '/members/save', {
    name: '甲',
    number: 'private-student-1',
    phone: 'private-phone',
  })
  const { id: b } = await staff.json(admin + '/members/save', { name: '乙', number: 'private-student-2' })
  const { id: teacher } = await staff.json(admin + '/teachers/save', {
    name: '老师',
    number: 'private-teacher',
    document: 'private-document',
  })
  const { id: contest } = await staff.json(admin + '/contests', { name: '校赛', start: '2026-09-12' })
  const base = admin + '/contests/' + contest
  await staff.send(base + '/teams', { rows: [{ name: '测试队', people: [a, b], teachers: [teacher] }] })
  const team = (await board()).teams[0].id
  const gates = { slug: 'test-2026', expenses: { mode: '开放' }, awards: { mode: '开放' } }
  await staff.send(base + '/collection', gates)
  return { a, b, teacher, contest, team, base, gates }
}
type Receipt = { receipt: number; token: string; id: number }

it('exports student awards in the 14 school columns with independent award and student numbering', async () => {
  const { a, b, teacher, team, base, contest } = await fixture()
  await staff.send(admin + '/contests', { id: contest, organizer: '主办单位甲', level: '国家级', start: '' })
  await staff.send(admin + '/teachers/save', { id: teacher, name: '老师', college: '甲学院' })
  await staff.send(admin + '/members/save', {
    id: a,
    name: '甲',
    number: '00001',
    className: '一班',
    college: '乙学院',
  })
  const create = async (owner: number | null, coach: number | null, date: string) => {
    const batch = randomUUID()
    const { id } = await staff.json(base + '/awards', {
      batch,
      team,
      submitter: null,
      owner,
      teacher: coach,
      category: '金奖',
      files: [await staff.upload(batch, '证书', admin)],
      awardDate: date,
    })
    await staff.send(`${admin}/items/${id}/review`, { version: 1, status: '已确认', memo: '内部管理备注' })
    return id
  }
  const group = await create(null, null, '2026-02-03')
  await create(b, null, '2026-02-04')
  await create(null, teacher, '2026-02-05')
  await create(a, null, '2025-01-01')
  await create(b, null, '')
  const award = { level: '一等奖', date: '2026-02-03', note: '团体' }
  await staff.send(`${admin}/items/${group}/award`, { version: 2, award })
  await staff.send(`${admin}/items/${group}/award`, { version: 2, award }, 409)
  const route = `${admin}/award-statistics?year=2026&level=${encodeURIComponent('国家级')}`
  await browser().send(route, undefined, 401)
  const book = new Excel.Workbook()
  await book.xlsx.load(Uint8Array.from((await staff.send(route)).rawPayload).buffer)
  const tab = book.worksheets[0]
  expect(tab.rowCount).toBe(4)
  expect(tab.columnCount).toBe(14)
  expect(tab.getRow(2).values).toEqual([
    ,
    1,
    1,
    '甲',
    '00001',
    '校赛',
    '主办单位甲',
    '国家级',
    '一等奖',
    '老师',
    '甲学院',
    '一班',
    '乙学院',
    '2026.2.3',
    '团体',
  ])
  expect(tab.getCell('A3').text).toBe('')
  expect(tab.getCell('B3').value).toBe(2)
  expect(tab.getCell('C3').value).toBe('乙')
  expect(tab.getCell('A4').value).toBe(2)
  expect(tab.getCell('B4').value).toBe(3)
  expect(tab.getCell('C4').value).toBe('乙')
  expect(tab.getCell('H4').value).toBe('金奖')
  expect(tab.getCell('N4').text).toBe('')
})

it('reads a single successful debit from a submitted proof without changing the invoice jobs', async () => {
  const { a, team } = await fixture()
  const guest = browser()
  const batch = randomUUID()
  const png = Buffer.from('89504e470d0a1a0a', 'hex')
  const proof = await guest.file(`${entry}/uploads?batch=${batch}`, '付款.png', png)
  const preview = `${admin}/files/${proof.id}/payment`
  await staff.send(preview, undefined, 400)
  const invoice = await guest.upload(batch, '发票')
  await guest.send(entry + '/expenses', {
    batch,
    team,
    submitter: a,
    owner: a,
    cents: 1000,
    category: '报名费',
    files: [invoice, { ...proof, kind: '凭证' }],
  })
  await guest.send(preview, undefined, 401)
  await staff.send(`${admin}/files/${invoice.id}/payment`, undefined, 400)
  const rows = [
    '微信支付',
    '示例酒店',
    '−359.00',
    '当前状态　支付成功',
    '支付时间　2026年11月14日16:50:32',
    '交易单号　12345678901234567890',
  ]
  const recognize = vi.spyOn(globalThis, 'fetch')
  try {
    recognize.mockResolvedValueOnce(
      Response.json({ invoices: [], missed: [], pages: [{ page: 1, source: 'OCR', rows }] }),
    )
    expect(await staff.json(preview)).toEqual({
      payment: { channel: '微信支付', merchant: '示例酒店', cents: 35900, paidAt: '2026-11-14 16:50:32' },
    })
    expect((await board()).jobs).toHaveLength(1)
    recognize.mockRejectedValueOnce(new TypeError('offline'))
    await staff.send(preview, undefined, 503)
  } finally {
    recognize.mockRestore()
  }
  expect(
    paymentDetails(['支付宝', '示例航空公司', '-1,120.30', '交易成功', '付款时间　2026-09-0116:02:31']),
  ).toMatchObject({ cents: 112030, channel: '支付宝', paidAt: '2026-09-01 16:02:31' })
  expect(
    paymentDetails([
      '支付成功',
      '示例餐厅',
      '￥58.00',
      '订单金额　¥60.00',
      '优惠　¥2.00',
      '实付金额　¥58.00',
    ]),
  ).toMatchObject({ cents: 5800, merchant: '示例餐厅' })
  for (const invalid of [
    ['交易成功', '+18.00'],
    ['待支付', '¥320.00'],
    ['支付成功', '订单金额　¥18.00', '优惠　¥2.00'],
    [...rows, '已退款'],
    [...rows, '-158.00'],
  ]) {
    expect(paymentDetails(invalid)).toBeNull()
  }
})

it('reprocesses eligible invoices, keeps corrections and never exposes travel data in receipts or IDs in Excel', async () => {
  const { a, team, base, gates } = await fixture()
  const guest = browser()
  const db = open(dir)
  const recognize = vi.spyOn(globalThis, 'fetch')
  const bill: Invoice = {
    type: '铁路电子客票',
    number: '00000001',
    code: '',
    date: '2026-02-03',
    buyer: '示例大学',
    buyerTax: '',
    seller: '',
    sellerTax: '',
    cents: 10600,
    netCents: 10000,
    taxCents: 600,
    passenger: '测试旅客',
    maskedId: '****123X',
    service: 'G888',
    travelDate: '2026-02-04',
    suggestedCategory: '铁路交通费',
    source: 'XBRL',
    pages: [2],
    uncertain: false,
  }
  const run = () => runNext(db, 'http://ocr.local')
  const retry = `${base}/ocr/retry`
  const printedId = '1101012000****123X'
  try {
    const records: Receipt[] = []
    for (let i = 0; i < 5; i++) {
      const batch = randomUUID()
      const files = [
        await guest.upload(batch, '发票', entry, Buffer.from(`%PDF-1.7\ninvoice${i}\n%%EOF`)),
        await guest.upload(batch, '凭证'),
      ]
      records.push(
        await guest.json<Receipt>(entry + '/expenses', {
          team,
          submitter: a,
          owner: a,
          category: '报名费',
          cents: 10600,
          batch,
          files,
        }),
      )
      recognize.mockResolvedValueOnce(
        Response.json({
          invoices: [{ ...bill, printedId, number: `0000000${i}` }],
          missed: [],
          ignored: [1],
        }),
      )
      await run()
    }
    const original = (await board()).jobs
    expect(original[0].original[0]).not.toHaveProperty('printedId')
    expect(original[0].checks[0].excluded).toBe(true)
    expect(original[0].issues).toContain('旅客与费用归属人不符')
    expect(original[0].ignored).toEqual([1])
    const manual = `${admin}/ocr/${original[0].id}`
    await staff.send(manual, { corrected: [{ ...bill, maskedId: '110101200001011234' }] }, 400)
    await staff.send(manual, {
      previous: null,
      corrected: [{ ...bill, number: '00001111', passenger: '甲', cents: 10800 }],
    })
    const review = (i: number, status: string) =>
      staff.send(`${admin}/items/${records[i].id}/review`, {
        version: 1,
        status,
        approved: 10600,
        reason: '测试',
      })
    await review(1, '已确认')
    await review(2, '已作废')
    await review(3, '需补件')
    await guest.send(retry, {}, 401)
    expect(await staff.json(retry, {})).toEqual({
      queued: 2,
      skipped: 3,
      ids: [original[3].id, original[4].id],
    })
    expect(await staff.json(retry, {})).toMatchObject({ queued: 0, skipped: 5 })
    recognize.mockResolvedValueOnce(
      Response.json({ invoices: [{ ...bill, number: '88888888' }], missed: [] }),
    )
    await run()
    recognize.mockImplementationOnce(async () => {
      await review(4, '已确认')
      return Response.json({ invoices: [bill], missed: [] })
    })
    await run()
    const results = (await board()).jobs
    expect(results[0].corrected?.[0].cents).toBe(10800)
    expect(results[0].original).toEqual(original[0].original)
    expect(results[3].original[0].number).toBe('88888888')
    expect(results[4].original).toEqual(original[4].original)
    expect(await staff.json(retry, {})).toMatchObject({ queued: 1 })
    recognize.mockResolvedValueOnce(Response.json({ invoices: [], missed: [1] }))
    await run()
    expect((await board()).jobs[3]).toMatchObject({ status: '识别失败', original: results[3].original })
    await staff.send(retry, {})
    await staff.send(`${admin}/ocr/${original[3].id}`, { corrected: [bill] })
    await run()
    expect((await board()).jobs[3]).toMatchObject({
      status: '识别失败',
      original: results[3].original,
      corrected: [bill],
    })
    await review(0, '已确认')
    const receipt = await guest.send(`${publicPath}/receipts/${records[0].receipt}`)
    expect(receipt.body).not.toMatch(/测试旅客|123X|G888|passenger|evidence/)
    const file = await staff.send(`${base}/exports/expenses?format=xlsx`)
    const book = new Excel.Workbook()
    await book.xlsx.load(Uint8Array.from(file.rawPayload).buffer)
    const rows = book.getWorksheet('发票明细')!.getSheetValues()
    expect((rows[1] as string[]).slice(1, 7)).toEqual([
      '材料组',
      '票种',
      '发票代码',
      '号码',
      '开票日期',
      '金额',
    ])
    expect(JSON.stringify(rows)).toContain('G888')
    expect(JSON.stringify(rows)).toContain('旅客与费用归属人不符')
    expect(JSON.stringify(rows)).not.toContain('123X')
    expect(rows.flat()).toContain(108)
    await staff.send(base + '/collection', { ...gates, expenses: { mode: '归档' } })
    await staff.send(retry, {}, 409)
    const preview = `${manual}/preview`
    await guest.send(preview, undefined, 401)
    const before = (await board()).jobs[0]
    const pages = [{ page: 2, source: 'PDF', rows: ['开票人：测试'] }]
    recognize.mockResolvedValueOnce(
      Response.json({ invoices: [{ ...bill, printedId, railBusiness: '售票' }], missed: [], pages }),
    )
    const detail = await staff.send(preview)
    expect(detail.json()).toMatchObject({ invoices: [{ printedId, railBusiness: '售票' }], pages })
    expect(detail.headers['cache-control']).toBe('no-store')
    expect((await board()).jobs[0]).toEqual(before)
    recognize.mockRejectedValueOnce(new TypeError('offline'))
    await staff.send(preview, undefined, 503)
    expect((await board()).jobs[0]).toEqual(before)
  } finally {
    recognize.mockRestore()
    db.sqlite.close()
  }
})

it('keeps groups atomic, separates submitter and owner, and scopes receipts to their browser', async () => {
  const { a, b, team, base, gates } = await fixture()
  const guest = browser(),
    stranger = browser()
  await guest.send(admin + '/board', undefined, 401)
  const visible = await guest.json<Entry>(entry)
  expect(JSON.stringify(visible)).not.toContain('private-')
  expect(visible.teams[0].people).toEqual([
    { id: a, name: '甲' },
    { id: b, name: '乙' },
  ])
  const batch = randomUUID()
  const invoice = await guest.upload(batch, '发票')
  const input = { batch, team, submitter: a, owner: b, cents: 1201, category: '报名费', files: [invoice] }
  await guest.send(entry + '/expenses', input, 400)
  const proof = await guest.upload(batch, '凭证')
  input.files.push(proof, invoice)
  await guest.send(entry + '/expenses', input, 409)
  input.files.pop()
  input.files.push(await guest.upload(batch, '发票'), await guest.upload(batch, '凭证'))
  const first = await guest.json<Receipt>(entry + '/expenses', input)
  expect((await guest.json<Receipt>(entry + '/expenses', input)).id).toBe(first.id)
  const record = publicPath + '/receipts/' + first.receipt
  await stranger.send(record, undefined, 403)
  await stranger.send(`${publicPath}/files/${proof.id}?batch=${batch}`, undefined, 403)
  expect((await stranger.json<Entry>(entry)).history).toEqual([])
  expect((await guest.json<Entry>(entry)).history).toEqual([first.receipt])
  const secondBatch = randomUUID()
  const extra = await guest.json<Receipt>(entry + '/awards', {
    team,
    submitter: a,
    owner: null,
    category: '铜奖',
    batch: secondBatch,
    files: [await guest.upload(secondBatch, '证书')],
  })
  expect(extra.receipt).toBe(first.receipt)
  expect((await guest.json<History>(record)).items).toHaveLength(2)
  const before = await board()
  expect(progress(before.teams[0], before.items)).toMatchObject({ submitted: [b], missing: [a], group: 1 })
  expect(before.jobs).toHaveLength(2)
  expect(before.jobs[0].issues[0]).toContain('疑似重票')
  expect(before.jobs[0].issues).toContain('发票与凭证文件相同，请核对凭证')
  expect(total(before.items)).toBe(0)
  await staff.send(base + '/collection', {
    ...gates,
    expenses: { mode: '开放', deadline: '2000-01-01T12:30' },
    awards: { mode: '关闭' },
  })
  expect((await guest.json<Entry>(entry)).teams).toHaveLength(0)
  await guest.send(entry + '/expenses', { ...input, batch: randomUUID() }, 409)
  const review = `${admin}/items/${first.id}/review`
  await staff.send(review, { version: 1, status: '需补件', reason: '请补充订单' })
  const next = randomUUID()
  const supplement = {
    item: first.id,
    version: 2,
    batch: next,
    files: [await guest.upload(next, '凭证', record)],
  }
  await guest.send(record + '/supplement', supplement)
  await guest.send(record + '/supplement', supplement, 409)
  const updated = (await guest.json<History>(record)).items.find((v) => v.id === first.id)!
  expect(updated.files).toHaveLength(5)
  expect(updated.status).toBe('待核对')
  await staff.send(review, { version: 2, status: '已确认' }, 409)
  await staff.send(review, { version: 3, status: '已确认', approved: 1199 })
  expect(total((await board()).items)).toBe(1199)
  const newLink = await staff.json<{ token: string }>(`${admin}/receipts/${first.receipt}/reissue`, {})
  await guest.send(record, undefined, 403)
  await stranger.send(publicPath + '/receipts/open', { token: first.token }, 404)
  await stranger.send(publicPath + '/receipts/open', newLink)
  expect((await stranger.json<History>(record)).items).toHaveLength(2)
  expect((await stranger.send(`${publicPath}/files/${proof.id}`)).rawPayload).toEqual(pdf)
  await staff.send(base + '/collection', { ...gates, slug: 'new-short', expenses: { mode: '归档' } })
  await stranger.send(entry, undefined, 404)
  await staff.send(base + '/collection', gates, 409)
  await staff.send(review, { version: 4, status: '待核对' }, 409)
})

it('rejects stale collection settings and preserves archived waivers', async () => {
  const { a, b, team, base, gates } = await fixture()
  const progress = { team, waived: [a, b], progress: '收集中' }
  await staff.send(base + '/progress', progress)
  await staff.send(base + '/collection', { ...gates, previous: gates, expenses: { mode: '归档' } })
  await staff.send(base + '/collection', { ...gates, previous: gates, awards: { mode: '关闭' } }, 409)
  await staff.send(base + '/progress', { ...progress, waived: [a, a] }, 409)
  const current = await board()
  expect(current.contests[0].expenses.mode).toBe('归档')
  expect(current.teams[0].waived).toEqual([a, b])
})

it('keeps retired links reserved and protects collected items when changing the roster', async () => {
  const { team, base, a, b, teacher, gates } = await fixture()
  const guest = browser()
  const batch = randomUUID()
  const { id } = await guest.json(entry + '/expenses', {
    team,
    submitter: a,
    owner: b,
    category: '报名费',
    cents: 1500,
    batch,
    files: [await guest.upload(batch, '发票'), await guest.upload(batch, '凭证')],
  })
  await staff.send(`${base}/teams/${team}/delete`, {}, 409)
  const rows = [{ id: team, name: '新队名', people: [a], teachers: [teacher] }]
  await staff.send(base + '/teams', { rows }, 400)
  await staff.send(base + '/teams', { rows, reason: '调整队员' })
  const next = randomUUID()
  await staff.send(`${admin}/items/${id}/review`, {
    version: 1,
    status: '待核对',
    batch: next,
    files: [await staff.upload(next, '凭证', admin)],
    reason: '管理员追加附件',
  })
  const current = await board()
  expect(current.items[0].snapshot).toMatchObject({ team: '测试队', owner: '乙', people: [a, b] })
  expect(current.items[0].files).toHaveLength(3)
  expect(current.jobs).toHaveLength(1)
  const archived = { mode: '归档' }
  await staff.send(base + '/collection', { ...gates, expenses: archived, awards: archived })
  await staff.send(`${admin}/ocr/${current.jobs[0].id}`, {}, 409)
  await staff.send(base + '/teams', { rows, reason: '调整队员' }, 409)
  const blank = { name: '个人赛', start: '2026-11-21', slug: 'solo-2026', solo: true }
  const solo = await staff.json(admin + '/contests', blank)
  const api = admin + '/contests/' + solo.id
  await staff.send(api + '/teams', { rows: [{ people: [a, b] }] }, 400)
  await staff.send(api + '/teams', { rows: [{ people: [a] }] })
  const soloTeam = (await board()).teams.find((v) => v.contest === solo.id)!
  expect(soloTeam.name).toContain('甲')
  await staff.send(api + '/delete', {}, 409)
  await staff.send(`${api}/teams/${soloTeam.id}/delete`, {})
  await staff.send(api + '/delete', {})
  await staff.send(admin + '/contests', blank, 409)
  await guest.send(publicPath + '/s/solo-2026', undefined, 404)
})

it('exports only confirmed financial items and allows only admins to submit teacher awards', async () => {
  const { a, team, teacher, base } = await fixture()
  const guest = browser(),
    batch = randomUUID()
  const award = {
    team,
    teacher,
    submitter: a,
    owner: null,
    category: '优秀指导教师',
    batch,
    files: [await guest.upload(batch, '证书')],
  }
  await guest.send(entry + '/awards', award, 400)
  const { id } = await staff.json(base + '/awards', {
    ...award,
    submitter: null,
    files: [await staff.upload(batch, '证书', admin)],
  })
  await staff.send(`${admin}/items/${id}/review`, {
    version: 1,
    status: '已确认',
    code: 'CERT-1',
    date: '2026-12-01',
  })
  for (const approved of [1290, null]) {
    const batch = randomUUID()
    const input = {
      team,
      submitter: a,
      owner: null,
      category: '报名费',
      cents: 1400,
      batch,
      files: [await guest.upload(batch, '发票'), await guest.upload(batch, '凭证')],
    }
    const { id } = await guest.json(entry + '/expenses', input)
    if (approved) await staff.send(`${admin}/items/${id}/review`, { version: 1, status: '已确认', approved })
  }
  const zip = new AdmZip((await staff.send(base + '/exports/expenses')).rawPayload)
  expect(
    zip
      .getEntries()
      .map((e) => e.entryName)
      .filter((n) => n.endsWith('.pdf')),
  ).toHaveLength(2)
  const book = new Excel.Workbook()
  await book.xlsx.load(Uint8Array.from(zip.readFile('报销汇总.xlsx')!).buffer)
  expect(book.getWorksheet('材料组明细')?.getCell('G2').value).toBe(12.9)
  expect(book.getWorksheet('材料组明细')?.rowCount).toBe(2)
  for (const type of ['expenses', 'roster', 'awards']) {
    const workbook = new Excel.Workbook()
    await workbook.xlsx.load(
      Uint8Array.from((await staff.send(`${base}/exports/${type}?format=xlsx`)).rawPayload).buffer,
    )
    const cells = JSON.stringify(workbook.worksheets.map((t) => t.getSheetValues()))
    expect(cells).not.toContain('private-')
    if (type === 'awards') expect(cells).toContain('CERT-1')
  }
})

it('restricts member forms and imports to six fields while preserving hidden legacy data', async () => {
  const file = await staff.send(admin + '/members/sheet?template=1')
  const book = new Excel.Workbook()
  await book.xlsx.load(Uint8Array.from(file.rawPayload).buffer)
  const tab = book.worksheets[0]
  expect(tab.getRow(1).values).toEqual([, '姓名', '学院', '学号', '班级', 'QQ号', '手机号'])
  const { id } = await staff.json(admin + '/members/save', {
    name: '甲',
    number: '0100',
    document: 'ignored',
    email: 'ignored@example.org',
  })
  const store = open(dir)
  try {
    const read = () => store.db.select().from(directory).where(eq(directory.id, id)).get()!.data
    expect(Object.keys(read()).sort()).toEqual(['className', 'college', 'name', 'number', 'phone', 'qq'])
    const legacy = { ...read(), document: store.encrypt('old-id'), email: 'old@example.org' }
    store.db.update(directory).set({ data: legacy }).where(eq(directory.id, id)).run()
    tab.getRow(1).getCell(7).value = '邮箱'
    tab.addRow(['甲', '软件学院', '0100', '一班', '123', '456', 'changed@example.org'])
    const preview = await staff.file(
      admin + '/members/preview',
      'import.xlsx',
      Buffer.from(await book.xlsx.writeBuffer()),
    )
    await staff.send(admin + '/members/import', { token: preview.token })
    expect(read()).toMatchObject({
      ...legacy,
      college: '软件学院',
      className: '一班',
      qq: '123',
      phone: '456',
    })
    const member = (await board()).people[0]
    expect(member).not.toHaveProperty('document')
    expect(member).not.toHaveProperty('email')
    await staff.send(`${admin}/members/${id}/document`, undefined, 404)
    await staff.send(`${admin}/teachers/${id}/document`, undefined, 403)
  } finally {
    store.sqlite.close()
  }
})

it('checks import conflicts, retains encrypted fields and revokes disabled admin sessions', async () => {
  const { a, base, teacher } = await fixture()
  const book = new Excel.Workbook()
  const sheet = book.addWorksheet('档案')
  sheet.addRows([
    ['姓名', '学号', '学院'],
    ['甲', '', '计算机学院'],
  ])
  const preview = () =>
    book.xlsx
      .writeBuffer()
      .then((buf) => staff.file(admin + '/members/preview', 'import.xlsx', Buffer.from(buf)))
  const data = await preview()
  expect(data.rows[0].similar).toEqual([a])
  await staff.send(admin + '/members/import', { token: data.token }, 400)
  await staff.send(admin + '/members/import', { token: data.token, choices: { 2: a } })
  const people = (await board()).people
  expect(people.find((p) => p.id === a)).toMatchObject({
    college: '计算机学院',
    number: 'private-student-1',
  })
  expect(people.find((p) => p.id === teacher)?.document).toBe('已登记')
  await staff.send(admin + '/teachers/save', { id: teacher, name: '老师', number: 'private-teacher' })
  expect((await staff.json<{ value: string }>(`${admin}/teachers/${teacher}/document`)).value).toBe(
    'private-document',
  )
  sheet.addRows([
    ['丙', 'private-student-1'],
    ['丁', 'private-student-1'],
  ])
  const conflict = await preview()
  expect(conflict.rows.slice(1).every((row: { error: string }) => row.error)).toBe(true)
  await staff.send(admin + '/members/import', { token: conflict.token }, 400)
  await staff.send(base + '/teams', { rows: [{ name: '第二队', people: [a], teachers: [teacher] }] }, 409)
  expect((await board()).teams).toHaveLength(1)
  const operator = browser(),
    credentials = { login: 'operator', password: pass }
  await staff.send(admin + '/accounts', credentials)
  await operator.send('/api/auth/login', credentials)
  await operator.send(admin + '/accounts', { login: 'other', password: pass }, 403)
  await staff.send(admin + '/accounts', { id: 2, disabled: true })
  await operator.send(admin + '/board', undefined, 401)
})

it('keeps logs server-side and preserves the original actor when a deleted login is reused', async () => {
  const { team, base } = await fixture()
  const credentials = { login: 'operator', password: pass }
  const operator = browser()
  const settings = admin + '/settings'
  const accounts = admin + '/accounts'
  await staff.send(accounts, credentials)
  await staff.send(accounts, credentials, 409)
  await operator.send('/api/auth/login', credentials)
  expect(await operator.json(settings)).toEqual({ accounts: [] })
  expect(await staff.json(settings)).toEqual({
    accounts: [
      { id: 1, login: 'admin', root: true, disabled: false },
      { id: 2, login: 'operator', root: false, disabled: false },
    ],
  })
  const batch = randomUUID()
  const { id } = await operator.json(base + '/awards', {
    team,
    owner: null,
    submitter: null,
    category: '金奖',
    cents: 0,
    batch,
    files: [await operator.upload(batch, '证书', admin)],
  })
  await operator.send(accounts + '/1/delete', {}, 403)
  await staff.send(accounts + '/1/delete', {}, 403)
  await staff.send(accounts + '/2/delete', {})
  await operator.send(admin + '/board', undefined, 401)
  await operator.send('/api/auth/login', credentials, 401)
  await staff.send(accounts, { id: 2, disabled: false }, 404)
  const replacement = { login: credentials.login, password: randomUUID() }
  await staff.send(accounts, replacement)
  await staff.send(accounts + '/2/delete', {}, 404)
  await operator.send('/api/auth/login', credentials, 401)
  await operator.send('/api/auth/login', replacement)
  expect((await operator.json<Board>(admin + '/board')).user.id).toBe(3)
  expect((await staff.json<{ accounts: { id: number }[] }>(settings)).accounts.map((a) => a.id)).toEqual([
    1, 3,
  ])
  const store = open(dir)
  try {
    expect(store.sqlite.prepare('SELECT admin FROM submissions WHERE id = ?').get(id)).toEqual({ admin: 2 })
    expect(
      store.sqlite.prepare('SELECT user FROM audit_logs WHERE action = ?').get(`代录材料 #${id}`),
    ).toEqual({ user: 2 })
    expect(store.sqlite.prepare('SELECT hash FROM admins WHERE id = 2').get()).toEqual({ hash: '' })
    expect(store.sqlite.prepare('SELECT user FROM sessions WHERE user = 2').get()).toBeUndefined()
  } finally {
    store.sqlite.close()
  }
})

it('rejects outdated edits to invoice settings without overwriting either field', async () => {
  const url = admin + '/settings'
  const previous = { school: '', tax: '' }
  await staff.send(url, { previous, school: ' 示例大学 ', tax: '123a' })
  await staff.send(url, { previous, school: '其他学校', tax: '' }, 409)
  expect(await board()).toMatchObject({ school: '示例大学', tax: '123A' })
})

it('retains manual corrections, retries offline recognition and restores the database with file checks', async () => {
  const { a, team } = await fixture()
  const guest = browser(),
    batch = randomUUID()
  const files = [await guest.upload(batch, '发票'), await guest.upload(batch, '凭证')]
  await guest.send(entry + '/expenses', {
    team,
    submitter: a,
    owner: a,
    category: '报名费',
    cents: 9900,
    batch,
    files,
  })
  const db = open(dir)
  try {
    for (let i = 0; i < 3; i++) await runNext(db, 'http://127.0.0.1:1')
    const job = db.db.select().from(jobs).get()!
    expect(job.status).toBe('识别失败')
    const bill: Invoice = {
      type: '电子发票',
      number: '00000200',
      code: '',
      date: '',
      buyer: '测试',
      buyerTax: '',
      seller: '',
      sellerTax: '',
      cents: 9900,
      pages: [1],
      source: '人工',
      uncertain: false,
    }
    await staff.send(admin + '/settings', { school: '示例大学', tax: '123' })
    await staff.send(`${admin}/ocr/${job.id}`, { previous: null, corrected: [bill] })
    await staff.send(`${admin}/ocr/${job.id}`, { previous: null, corrected: [{ ...bill, cents: 8000 }] }, 409)
    const corrected = (await board()).jobs[0]
    expect(corrected.original).toEqual([])
    expect(corrected.issues).toContain('抬头不符')
    expect(corrected.corrected).toEqual([bill])
    const saved = await backup(db)
    expect(new AdmZip(saved).getEntry('field.key')).toBeNull()
    await app.close()
    db.set('school', 'Changed')
    writeFileSync(filePath(db, files[0].id), 'corrupt')
    await restore(db, saved)
    const restored = open(dir)
    try {
      expect(restored.setting('school')).toBe('示例大学')
      expect(readFileSync(filePath(restored, files[0].id))).toEqual(pdf)
      expect(restored.sqlite.prepare('SELECT count(*) AS count FROM sessions').get()).toEqual({ count: 0 })
    } finally {
      restored.sqlite.close()
    }
  } finally {
    if (db.sqlite.open) db.sqlite.close()
  }
})

it('recovers offline from a damaged database after first verifying the backup and key', async () => {
  await fixture()
  await app.close()
  const db = open(dir)
  const archive = await backup(db)
  db.sqlite.close()
  const target = join(dir, 'database/club.sqlite')
  const original = Buffer.from('damaged sqlite header')
  writeFileSync(target, original)
  const invalid = new AdmZip(archive)
  invalid.deleteFile('version')
  const incompatible = join(dir, 'invalid.zip')
  invalid.writeZip(incompatible)
  await expect(restore(dir, incompatible)).rejects.toThrow('备份版本不匹配')
  expect(readFileSync(target)).toEqual(original)
  await restore(dir, archive)
  const snapshot = readdirSync(join(dir, 'backups')).find((name) => name.startsWith('damaged-'))!
  expect(readFileSync(join(dir, 'backups', snapshot, 'database/club.sqlite'))).toEqual(original)
  const recovered = open(dir)
  try {
    expect(recovered.sqlite.prepare('SELECT count(*) AS count FROM contests').get()).toEqual({ count: 1 })
  } finally {
    recovered.sqlite.close()
  }
})
