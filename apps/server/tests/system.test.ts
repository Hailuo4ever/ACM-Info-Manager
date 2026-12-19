import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import Excel from 'exceljs'
import Database from 'better-sqlite3'
import AdmZip from 'adm-zip'
import {
  progress,
  randomId,
  type ContestDetails,
  type ContestDeletion,
  type TeamDeletion,
  type TeamDirectory,
  type TeamImpact,
  type Team,
  type TeamParticipation,
  type TagDetails,
  type FinanceData,
  type ContestSummary,
  type LineupData,
  type ReviewData,
  type ReviewDetails,
  type SettingsData,
  type User,
  type Person,
  type Participation,
  type Entry,
  type History,
  type Invoice,
  type Material,
  type MaterialCheck,
  type StorageReport,
} from '@club/shared'
import { build } from '../src/app.ts'
import { backup, restore } from '../src/backup.ts'
import { filePath, clearTemporary } from '../src/attachments.ts'
import { open } from '../src/core.ts'
import type { Recognize } from '@club/recognition'
import { runNext } from '../src/recognition.ts'
import { paymentDetails } from '../src/payment.ts'
import { jobs, files, people as directory } from '../src/schema.ts'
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
  async function json<T = { id: string }>(path: string, body?: object, status = 200): Promise<T> {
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
  async function readings(input: object, base = entry) {
    return vi.waitFor(async () => {
      const results = await json<MaterialCheck[]>(base + '/check', input)
      expect(results.some((result) => result.pending)).toBe(false)
      return results
    })
  }
  async function submitExpense(input: object) {
    await readings(input)
    return json<Receipt>(entry + '/expenses', input)
  }
  return { send, json, file, upload, readings, submitExpense }
}
let staff: ReturnType<typeof browser>
const lineup = (base: string) => staff.json<LineupData>(base + '/registrations')
const itemDetails = (id: string) => staff.json<ReviewDetails>(`${admin}/items/${id}`)
const recognize = vi.fn<Recognize>()
beforeEach(async () => {
  recognize.mockReset().mockRejectedValue(new TypeError('offline'))
  dir = mkdtempSync(join(tmpdir(), 'acm-collection-'))
  app = await build(dir, pass, false, recognize)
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
  const { id: contest } = await staff.json<{ id: string }>(admin + '/contests', {
    name: '校赛',
    start: '2026-09-12',
  })
  const base = admin + '/contests/' + contest
  const team = await staff.json<{ id: string; version: number }>(admin + '/teams', {
    name: '测试队',
    people: [a, b],
  })
  await staff.send(base + '/registrations', { teams: [{ ...team, teachers: [teacher] }] })
  const registration = (await lineup(base)).registrations[0].id
  const gates = { slug: 'test-2026', expenses: { mode: '开放' }, awards: { mode: '开放' } }
  await staff.send(base + '/collection', gates)
  return { a, b, teacher, contest, registration, base, gates, team }
}
type Receipt = { receipt: string; token: string; id: string }

it('retries only a colliding contest ID and rejects uppercase IDs', async () => {
  const store = open(dir)
  try {
    // Reserve the first candidate just before the insert to force a primary key collision.
    store.sqlite.exec(`
      CREATE TRIGGER reserve_first_id BEFORE INSERT ON contests
      WHEN NEW.slug = 'my-contest' AND NOT EXISTS (SELECT 1 FROM contests)
      BEGIN
        INSERT INTO contests(id, slug, data) VALUES (NEW.id, 'reserved', NEW.data);
      END;
    `)
    const input = { name: '校赛', slug: 'my-contest' }
    const { id } = await staff.json<{ id: string }>(admin + '/contests', input)
    expect(id).toMatch(/^(?=.*[a-z])(?=.*[0-9])[0-9a-z]{16}$/)
    const rows = store.sqlite.prepare('SELECT id, slug FROM contests ORDER BY rowid').all()
    expect(rows).toEqual([
      { id: expect.not.stringMatching('^' + id + '$'), slug: 'reserved' },
      { id, slug: input.slug },
    ])
    await staff.send(admin + '/contests', input, 409)
    const uppercase = 'A' + id.slice(1)
    await staff.send(admin + '/contests', { ...input, id: uppercase }, 400)
    await staff.send(admin + '/contests/' + uppercase, undefined, 404)
    expect(() => store.sqlite.prepare('UPDATE contests SET id = ? WHERE id = ?').run(uppercase, id)).toThrow(
      /contests_id_format/,
    )
  } finally {
    store.sqlite.close()
  }
})

it('keeps contest serials stable and loads only the requested screen and contest', async () => {
  const { base, contest, registration, a, teacher, gates } = await fixture()
  await staff.send(admin + '/board', undefined, 404)
  await staff.send(admin + '/contests/1', undefined, 404)
  await staff.send(admin + '/contests', { id: 1, name: '错误编号' }, 400)
  const second = await staff.json<{ id: string }>(admin + '/contests', { name: '冬季赛', note: '内部备注' })
  expect(second.id).toMatch(/^(?=.*[a-z])(?=.*[0-9])[0-9a-z]{16}$/)
  expect(second.id).not.toBe(contest)
  const other = admin + '/contests/' + second.id
  await staff.send(other + '/registrations', { from: contest })
  expect((await lineup(other)).registrations).toMatchObject([{ name: '测试队', teachers: [teacher] }])
  await staff.send(base + '/collection', { ...gates, slug: 'new-2026' })
  expect((await staff.json<ContestDetails>(base)).contest).toMatchObject({ id: contest, slug: 'new-2026' })
  const batch = randomId()
  const { id } = await staff.json(base + '/expenses', {
    batch,
    registration,
    submitter: null,
    owner: a,
    category: '报名费',
    cents: 5000,
    note: '只允许详情展示',
    files: [await staff.upload(batch, '发票', base), await staff.upload(batch, '凭证', base)],
  })
  const session = await staff.json<User>(admin + '/session')
  expect(Object.keys(session).sort()).toEqual(['id', 'login', 'root'])
  const list = await staff.json<ContestSummary[]>(admin + '/contests')
  expect(list.map((c) => c.id)).toEqual([second.id, contest])
  expect(list[1].counts).toMatchObject({
    registrations: 1,
    members: 2,
    submitted: 1,
    pending: { expenses: 1, awards: 0 },
  })
  expect(JSON.stringify(list)).not.toMatch(
    /private-|内部备注|只允许详情展示|"jobs"|"people"|"files"|"items"|"receipts"/,
  )
  const materials = await staff.json<ReviewData>(base + '/expenses')
  expect(materials.items.map((row) => row.id)).toEqual([id])
  expect(JSON.stringify(materials)).not.toMatch(
    /private-|只允许详情展示|"original"|"files"|"memo"|"evidence"/,
  )
  expect((await staff.json<ReviewData>(base + '/awards')).items).toEqual([])
  expect(await staff.json<ReviewData>(other + '/expenses')).toMatchObject({ items: [], jobs: [] })
  expect((await itemDetails(id)).item.note).toBe('只允许详情展示')
  expect((await staff.json<Participation>(admin + '/directory/members/' + a)).registrations).toHaveLength(2)
  for (const url of [
    '/session',
    '/contests',
    '/directory/members',
    '/settings',
    '/items/' + id,
    '/contests/' + contest + '/expenses',
  ]) {
    await browser().send(admin + url, undefined, 401)
  }
})

it('keeps invitations private, deduplicated and separate from expiring uploads', async () => {
  const { base, contest } = await fixture()
  expect(contest).toMatch(/^(?=.*[a-z])(?=.*[0-9])[0-9a-z]{16}$/)
  const guest = browser()
  const batch = randomId()
  const path = `${base}/documents?batch=${batch}`
  await guest.file(path, '邀请函.pdf', pdf, 401)
  const file = await staff.file(path, '邀请函.pdf')
  expect(file.name).toBe(`${contest}_比赛附件_${file.id.slice(0, 10)}.pdf`)
  expect(await staff.file(path, '副本.pdf')).toEqual(file)
  expect((await staff.json<ContestDetails>(base)).documents).toEqual([file])
  expect((await guest.send(entry)).body).not.toContain(file.id)
  await guest.send(`${publicPath}/files/${file.id}?batch=${batch}`, undefined, 403)
  const db = open(dir)
  try {
    db.db.update(files).set({ created: '2020-01-01' }).run()
    clearTemporary(db)
    const result = await staff.send(`${admin}/files/${file.id}?download=1`)
    expect(result.rawPayload).toEqual(pdf)
    expect(result.headers['content-disposition']).toContain('attachment')
    await staff.send(`${base}/documents/${file.id}/remove`, {})
    await staff.send(`${admin}/files/${file.id}`, undefined, 404)
    expect((await staff.json<ContestDetails>(base)).documents).toHaveLength(0)
  } finally {
    db.sqlite.close()
  }
})

it('exports student awards in the 14 school columns with independent award and student numbering', async () => {
  const { a, b, teacher, registration, base, contest, team } = await fixture()
  await staff.send(admin + '/contests', { id: contest, organizer: '主办单位甲', level: '国家级', start: '' })
  await staff.send(admin + '/teachers/save', { id: teacher, name: '老师', college: '甲学院' })
  await staff.send(admin + '/members/save', {
    id: a,
    name: '甲',
    number: '00001',
    className: '一班',
    college: '乙学院',
  })
  const create = async (owner: string | null, coach: string | null, date: string) => {
    const batch = randomId()
    const { id } = await staff.json(base + '/awards', {
      batch,
      registration,
      submitter: null,
      owner,
      teacher: coach,
      category: '金奖',
      files: [await staff.upload(batch, '证书', base)],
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
  const history = await staff.json<TeamParticipation[]>(`${admin}/teams/${team.id}/history`)
  expect(history[0].awards.sort()).toEqual(['一等奖', '金奖', '金奖', '金奖'])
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

const ticket: Invoice = {
  type: '铁路电子客票',
  number: '2090001',
  code: '',
  date: '2026-07-29',
  buyer: '示例大学',
  buyerTax: 'TAX001',
  seller: '铁路',
  sellerTax: '',
  cents: 25550,
  passenger: '甲',
  pages: [1],
  source: 'XBRL',
  uncertain: false,
  suggestedCategory: '铁路交通费',
  maskedId: '****123X',
}

it('renames reclassified and appended materials, including receipt, download, history and ZIP', async () => {
  const { a, b, base, registration, contest } = await fixture()
  const guest = browser()
  const batch = randomId()
  const first = await guest.file(`${entry}/uploads?batch=${batch}&kind=凭证`, '个人原名.PDF')
  const second = await guest.file(`${entry}/uploads?batch=${batch}&kind=凭证`, '个人原名.PDF')
  expect(first.name).toMatch(/^付款截图_[a-z0-9]{10}\.pdf$/)
  expect(second.name).not.toBe(first.name)
  const submitted = await guest.submitExpense({
    batch,
    registration,
    submitter: a,
    owner: a,
    category: '报名费',
    cents: 1000,
    note: '两份相同的材料',
    files: [
      { ...first, kind: '发票' },
      { ...second, kind: '凭证' },
    ],
  })
  const { id, receipt } = submitted
  const initial = await itemDetails(id)
  expect(initial.item.files[0].name).toBe(`${contest}_测试队_甲_报名费_M${id}_发票01.pdf`)
  const extra = randomId()
  await staff.send(`${admin}/items/${id}/review`, {
    version: 1,
    status: '已确认',
    owner: b,
    category: '住宿费',
    batch: extra,
    files: [await staff.upload(extra, '凭证', base)],
    reason: '实际由乙住宿',
  })
  const detail = await itemDetails(id)
  const names = ['发票01', '付款截图01', '付款截图02'].map(
    (label) => `${contest}_测试队_乙_住宿费_M${id}_${label}.pdf`,
  )
  expect(detail.item.files.map((file) => file.name)).toEqual(names)
  expect(detail.item.uploadIssues?.join()).toContain(names[0])
  const history = await guest.json<History>(`${publicPath}/receipts/${receipt}`)
  expect(history.items[0].files).toEqual(detail.item.files)
  expect(JSON.stringify(history)).not.toContain('个人原名')
  const response = await guest.send(`${publicPath}/files/${first.id}?download=1`)
  expect(decodeURIComponent(String(response.headers['content-disposition']))).toContain(names[0])
  const log = await staff.send(`${admin}/items/${id}/history`)
  expect(log.json()).toMatchObject([{ category: '报名费', owner: '甲' }])
  expect(log.body).not.toContain('files')
  const zip = new AdmZip((await staff.send(base + '/exports/expenses')).rawPayload)
  const entries = zip.getEntries().map((e) => e.entryName.split('/').at(-1))
  for (const name of names) expect(entries).toContain(name)
  const storage = await staff.json<StorageReport>(admin + '/storage')
  expect(storage.files.map((file) => file.name).sort()).toEqual(names.sort())
  const proof = storage.files.find((file) => file.name.endsWith('付款截图01.pdf'))!
  await staff.send(admin + '/storage/delete', { keys: [proof.key] })
  expect((await itemDetails(id)).jobs[0].issues).toContain('发票与付款截图文件相同，请核对付款截图')
})

it('requires a supplement note for a changed total and allows cleanup after collection closes', async () => {
  const { base, gates, registration, a } = await fixture()
  const guest = browser()
  const batch = randomId()
  recognize.mockResolvedValueOnce({ invoices: [ticket], missed: [] })
  const r = await guest.submitExpense({
    batch,
    registration,
    submitter: a,
    owner: a,
    category: '铁路交通费',
    cents: 25550,
    files: [
      await guest.upload(batch, '发票'),
      await guest.upload(batch, '凭证', entry, Buffer.from('%PDF-order')),
    ],
  })
  await staff.send(`${admin}/items/${r.id}/review`, { version: 1, status: '需补件', reason: '补交车票' })
  const path = `${publicPath}/receipts/${r.receipt}`
  const extra = randomId()
  const files = [await guest.upload(extra, '发票', path, Buffer.from('%PDF-extra'))]
  const supplement = { batch: extra, version: 2, item: r.id, files }
  recognize.mockResolvedValueOnce({ invoices: [{ ...ticket, number: '99001122', cents: 5000 }], missed: [] })
  const check = await guest.readings(supplement, path)
  expect(check).toMatchObject([{ cents: 5000, priorCents: 25550, issues: [] }])
  await guest.send(path + '/supplement', supplement, 400)
  await guest.send(path + '/supplement', { ...supplement, note: '增加一张 50 元车票，请核对。' })
  expect((await itemDetails(r.id)).item.additions[0].uploadIssues?.join()).toContain('305.50')
  const storage = admin + '/storage'
  const before = await staff.json<StorageReport>(storage)
  await staff.send(base + '/collection', { ...gates, expenses: { mode: '归档' } }, 400)
  await staff.send(base + '/collection', { ...gates, expenses: { mode: '关闭' } })
  await staff.send(storage + '/delete', { keys: [before.files[0].key] })
  expect((await staff.json<StorageReport>(storage)).files).toHaveLength(before.files.length - 1)
})

it('recognizes uploads once and enforces current amounts, attribution and reported errors at submission', async () => {
  const { a, b, registration, base } = await fixture()
  const guest = browser()
  const batch = randomId()
  const pending = Promise.withResolvers<unknown>()
  recognize.mockReturnValueOnce(pending.promise)
  try {
    const invoice = await guest.file(`${entry}/uploads?batch=${batch}&kind=发票`, '火车票.pdf')
    await vi.waitFor(() => expect(recognize).toHaveBeenCalledTimes(1))
    recognize.mockResolvedValueOnce({
      invoices: [],
      missed: [],
      pages: [{ page: 1, source: 'OCR', rows: ['支付成功', '-255.50', '交易单号 1234567890123456'] }],
    })
    const proof = await guest.file(
      `${entry}/uploads?batch=${batch}&kind=凭证`,
      '付款.png',
      Buffer.from('89504e470d0a1a0a', 'hex'),
    )
    const input = {
      registration,
      batch,
      owner: a,
      submitter: a,
      cents: 25550,
      category: '铁路交通费',
      files: [
        { ...invoice, kind: '发票' },
        { ...proof, kind: '凭证' },
      ],
    }
    await guest.send(entry + '/check', { ...input, batch: randomId() }, 409)
    await guest.send(entry + '/expenses', { ...input, note: '识别尚未结束' }, 409)
    const early = await guest.json<MaterialCheck[]>(entry + '/check', input)
    expect(early[0].pending).toBe(true)
    const busy = (await staff.json<StorageReport>(admin + '/storage')).files.find(
      (file) => file.name === invoice.name,
    )!
    expect(busy.busy).toBe(true)
    await staff.send(admin + '/storage/delete', { keys: [busy.key] }, 409)
    pending.resolve({ invoices: [{ ...ticket, printedId: 'private-id' }], missed: [] })
    const checks = await guest.readings(input)
    expect(checks).toMatchObject([
      { cents: 25550, issues: [] },
      { cents: 25550, issues: [] },
    ])
    expect(JSON.stringify(checks)).not.toMatch(/123X|printedId|2090001|1234567890123456|TAX001/)
    const changed = await guest.readings({ ...input, owner: b, category: '报名费' })
    expect(changed[0].issues).toContain('旅客与费用归属人不符')
    expect(changed[0].issues).toContain('类别可能不符，建议铁路交通费')
    for (const edit of [{ cents: 25551 }, { owner: b }, { reported: true }, { category: '住宿费' }]) {
      const response = await guest.send(
        entry + '/expenses',
        { ...input, ...edit, note: '   ', checks: [] },
        400,
      )
      expect(response.body).toContain('补充说明')
    }
    expect(await staff.json(base + '/receipts')).toHaveLength(0)
    const { id } = await guest.json<Receipt>(entry + '/expenses', input)
    expect((await itemDetails(id)).jobs).toMatchObject([{ item: id, status: '已识别', original: [ticket] }])
    expect(await staff.json(`${admin}/files/${proof.id}/payment`)).toMatchObject({
      payment: { cents: 25550 },
    })
    expect(recognize).toHaveBeenCalledTimes(2)
    await guest.send(entry + '/check', input, 409)
  } finally {
    pending.resolve({ invoices: [], missed: [1] })
  }
})

it('retries interrupted draft checks, keeps explanations on the right revision and hides other submission IDs', async () => {
  const { a, registration } = await fixture()
  const guest = browser()
  const batch = randomId()
  const input = {
    registration,
    batch,
    owner: a,
    submitter: a,
    cents: 25550,
    category: '铁路交通费',
    files: [
      await guest.upload(batch, '发票'),
      await guest.upload(batch, '凭证', entry, Buffer.from('%PDF-order')),
    ],
  }
  expect(await guest.readings(input)).toMatchObject([{ failed: true }])
  await guest.send(entry + '/expenses', input, 400)
  recognize.mockResolvedValueOnce({ invoices: [{ ...ticket, operation: '改签' }], missed: [] })
  await guest.send(entry + '/check', { ...input, retry: true })
  expect((await guest.readings(input))[0].issues.join(' ')).toContain('改签')
  await guest.send(entry + '/expenses', input, 400)
  const note = '去程改签，票面 255.50 元。'
  const r = await guest.json<Receipt>(entry + '/expenses', { ...input, note })
  const initial = (await itemDetails(r.id)).item
  expect(initial.note).toBe(note)
  expect(initial.uploadIssues?.join(' ')).toContain('改签')
  await staff.send(`${admin}/items/${r.id}/review`, { version: 1, status: '需补件', reason: '补充票据' })
  const path = `${publicPath}/receipts/${r.receipt}`
  const next = randomId()
  const addition = { batch: next, version: 2, item: r.id, files: [await guest.upload(next, '发票', path)] }
  await browser().send(path + '/check', addition, 403)
  recognize.mockResolvedValueOnce({ invoices: [ticket], missed: [2] })
  const issues = (await guest.readings(addition, path))[0].issues.join(' ')
  expect(issues).toContain('疑似重票')
  expect(issues).toContain('第 2 页需复核')
  expect(issues).not.toContain('#')
  await guest.send(path + '/supplement', addition, 400)
  await guest.send(path + '/supplement', { ...addition, note: '第二页为改签说明' })
  const updated = (await itemDetails(r.id)).item
  expect(updated.note).toBe(note)
  expect(updated.additions[0].uploadIssues?.join(' ')).toContain('第 2 页需复核')
  expect(updated.additions[0].note).toBe('第二页为改签说明')
})

it('reads a single successful debit from a submitted proof without changing the invoice jobs', async () => {
  const { a, registration } = await fixture()
  const guest = browser()
  const batch = randomId()
  const png = Buffer.from('89504e470d0a1a0a', 'hex')
  const proof = await guest.file(`${entry}/uploads?batch=${batch}`, '付款.png', png)
  const preview = `${admin}/files/${proof.id}/payment`
  await staff.send(preview, undefined, 400)
  const invoice = await guest.upload(batch, '发票')
  const { id } = await guest.submitExpense({
    batch,
    registration,
    submitter: a,
    owner: a,
    cents: 1000,
    category: '报名费',
    files: [invoice, { ...proof, kind: '凭证' }],
    note: '上传时识别服务离线，按发票原件申报。',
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
  recognize.mockResolvedValueOnce({ invoices: [], missed: [], pages: [{ page: 1, source: 'OCR', rows }] })
  expect(await staff.json(preview)).toEqual({
    payment: { channel: '微信支付', merchant: '示例酒店', cents: 35900, paidAt: '2026-11-14 16:50:32' },
  })
  expect((await itemDetails(id)).jobs).toHaveLength(1)
  recognize.mockRejectedValueOnce(new TypeError('offline'))
  await staff.send(preview, undefined, 503)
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
  const { a, registration, base, gates } = await fixture()
  const guest = browser()
  const db = open(dir)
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
  const run = () => runNext(db, recognize)
  const retry = `${base}/ocr/retry`
  const printedId = '1101012000****123X'
  try {
    const records: Receipt[] = []
    for (let i = 0; i < 5; i++) {
      const batch = randomId()
      const files = [
        await guest.upload(batch, '发票', entry, Buffer.from(`%PDF-1.7\ninvoice${i}\n%%EOF`)),
        await guest.upload(batch, '凭证'),
      ]
      recognize.mockResolvedValueOnce({
        invoices: [{ ...bill, printedId, number: `0000000${i}` }],
        missed: [],
        ignored: [1],
      })
      records.push(
        await guest.submitExpense({
          registration,
          submitter: a,
          owner: a,
          category: '报名费',
          cents: 10600,
          note: '旅客及类别识别有误，请核对原件。',
          batch,
          files,
        }),
      )
    }
    const readJobs = () => Promise.all(records.map(async (r) => (await itemDetails(r.id)).jobs[0]))
    const original = await readJobs()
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
    recognize.mockResolvedValueOnce({ invoices: [{ ...bill, number: '88888888' }], missed: [] })
    await run()
    recognize.mockImplementationOnce(async () => {
      await review(4, '已确认')
      return { invoices: [bill], missed: [] }
    })
    await run()
    const results = await readJobs()
    expect(results[0].corrected?.[0].cents).toBe(10800)
    expect(results[0].original).toEqual(original[0].original)
    expect(results[3].original[0].number).toBe('88888888')
    expect(results[4].original).toEqual(original[4].original)
    expect(await staff.json(retry, {})).toMatchObject({ queued: 1 })
    recognize.mockResolvedValueOnce({ invoices: [], missed: [1] })
    await run()
    expect((await itemDetails(records[3].id)).jobs[0]).toMatchObject({
      status: '识别失败',
      original: results[3].original,
    })
    await staff.send(retry, {})
    await staff.send(`${admin}/ocr/${original[3].id}`, { corrected: [bill] })
    await run()
    expect((await itemDetails(records[3].id)).jobs[0]).toMatchObject({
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
    await staff.send(base + '/collection', { ...gates, expenses: { mode: '关闭' } })
    await staff.send(retry, {})
    const preview = `${manual}/preview`
    await guest.send(preview, undefined, 401)
    const before = (await itemDetails(records[0].id)).jobs[0]
    const pages = [{ page: 2, source: 'PDF', rows: ['开票人：测试'] }]
    recognize.mockResolvedValueOnce({
      invoices: [{ ...bill, printedId, railBusiness: '售票' }],
      missed: [],
      pages,
    })
    const detail = await staff.send(preview)
    expect(detail.json()).toMatchObject({ invoices: [{ printedId, railBusiness: '售票' }], pages })
    expect(detail.headers['cache-control']).toBe('no-store')
    expect((await itemDetails(records[0].id)).jobs[0]).toEqual(before)
    recognize.mockRejectedValueOnce(new TypeError('offline'))
    await staff.send(preview, undefined, 503)
    expect((await itemDetails(records[0].id)).jobs[0]).toEqual(before)
  } finally {
    db.sqlite.close()
  }
})

it('submits independent expenses atomically on one private receipt and skips itinerary OCR', async () => {
  const { a, b, registration, base } = await fixture()
  await staff.send(base + '/progress', { registration, waived: [a, b], progress: '收集中' })
  const guest = browser()
  const path = entry + '/expenses'
  const railBatch = randomId()
  const taxiBatch = randomId()
  const rail = {
    batch: railBatch,
    registration,
    submitter: a,
    owner: a,
    cents: 25550,
    category: '铁路交通费',
    files: [
      await guest.upload(railBatch, '发票'),
      await guest.upload(railBatch, '凭证', entry, Buffer.from('%PDF-rail-payment')),
    ],
  }
  const taxi = {
    batch: taxiBatch,
    registration,
    submitter: a,
    owner: b,
    cents: 1880,
    category: '打车费',
    files: [
      await guest.upload(taxiBatch, '发票', entry, Buffer.from('%PDF-taxi')),
      await guest.upload(taxiBatch, '凭证', entry, Buffer.from('%PDF-taxi-payment')),
    ],
  }
  recognize.mockResolvedValueOnce({ invoices: [ticket], missed: [] })
  await guest.readings(rail)
  const missing = await guest.send(path, { groups: [rail, taxi] }, 400)
  expect(missing.body).toMatch(/第 2 份材料.*行程单/)
  expect(missing.cookies).toHaveLength(0)
  await guest.send(path, { ...taxi, category: '市内交通费' }, 400)
  const trip = await guest.file(`${entry}/uploads?batch=${taxiBatch}&kind=行程单`, '行程单.pdf')
  taxi.files.push({ ...trip, kind: '行程单' })
  recognize.mockResolvedValueOnce({
    invoices: [{ ...ticket, number: '12345', passenger: '乙', cents: 1880, suggestedCategory: '市内交通费' }],
    missed: [],
  })
  expect(await guest.readings(taxi)).toMatchObject([{ kind: '发票', issues: [], cents: 1880 }])
  await guest.send(path, { groups: [rail, rail] }, 409)
  await guest.send(path, { groups: [rail, { ...taxi, submitter: b }] }, 400)
  await guest.send(path, { groups: [rail, { ...taxi, category: '餐费' }] }, 400)
  await guest.send(path, { groups: [rail, { ...taxi, cents: 999 }] }, 400)
  const repeated = randomId()
  const duplicate = {
    ...rail,
    batch: repeated,
    files: [
      await guest.upload(repeated, '发票'),
      await guest.upload(repeated, '凭证', entry, Buffer.from('%PDF-second-payment')),
    ],
  }
  recognize.mockResolvedValueOnce({ invoices: [ticket], missed: [] })
  expect(await guest.readings(duplicate)).toMatchObject([{ issues: [] }])
  const conflict = await guest.send(path, { groups: [rail, duplicate] }, 400)
  expect(conflict.body).toMatch(/第 2 份材料.*疑似重票.*补充说明/)
  expect(await staff.json(base + '/receipts')).toHaveLength(0)
  expect(await lineup(base)).toMatchObject({ registrations: [{ waived: [a, b] }], items: [] })

  const body = { groups: [rail, taxi] }
  const first = await guest.json<Receipt & { ids: string[] }>(path, body)
  expect(first.ids).toHaveLength(2)
  expect(first.id).toBe(first.ids[0])
  expect(await guest.json(path, body)).toMatchObject({ ids: first.ids, receipt: first.receipt })
  await browser().send(path, body, 403)
  await guest.send(path, { groups: [rail, { ...taxi, batch: randomId() }] }, 409)
  expect((await lineup(base)).registrations[0].waived).toEqual([])
  expect(await staff.json(base + '/receipts')).toHaveLength(1)
  const history = `${publicPath}/receipts/${first.receipt}`
  expect((await guest.json<History>(history)).items).toMatchObject([
    { id: first.ids[1], owner: '乙', cents: 1880, category: '打车费' },
    { id: first.ids[0], owner: '甲', cents: 25550, category: '铁路交通费' },
  ])
  const detail = await itemDetails(first.ids[1])
  expect(detail.jobs).toHaveLength(1)
  expect(detail.item.files[2]).toMatchObject({ id: trip.id, name: expect.stringContaining('行程单01.pdf') })
  await staff.send(`${admin}/items/${detail.item.id}/review`, {
    version: 1,
    status: '需补件',
    reason: '补行程',
  })
  const batch = randomId()
  const supplement = {
    batch,
    item: detail.item.id,
    version: 2,
    files: [await guest.upload(batch, '行程单', history, Buffer.from('%PDF-taxi'))],
  }
  expect(await guest.readings(supplement, history)).toEqual([])
  await guest.send(history + '/supplement', supplement)
  expect(recognize).toHaveBeenCalledTimes(3)
  await staff.send(`${admin}/items/${detail.item.id}/review`, { version: 3, status: '已确认' })
  const zip = new AdmZip((await staff.send(base + '/exports/expenses?category=市内交通费')).rawPayload)
  const names = zip.getEntries().map((file) => file.entryName)
  expect(names.some((name) => name.includes('/行程单/') && name.endsWith('行程单02.pdf'))).toBe(true)
  expect(names.some((name) => name.includes('/付款截图/') && name.endsWith('付款截图01.pdf'))).toBe(true)
  const book = new Excel.Workbook()
  await book.xlsx.load(Uint8Array.from(zip.readFile('报销汇总.xlsx')!).buffer)
  const rows = book.getWorksheet('发票明细')!.getSheetValues()
  expect(rows[2]).toContain('打车费')
  expect(rows[2]).not.toContain('市内交通费')
})

it('expands legacy expense presets without invalidating existing receipts or custom categories', async () => {
  const { a, registration, base, contest } = await fixture()
  const guest = browser()
  const batch = randomId()
  const claim = await guest.submitExpense({
    batch,
    registration,
    owner: a,
    submitter: a,
    category: '报名费',
    cents: 2800,
    files: [await guest.upload(batch, '发票'), await guest.upload(batch, '凭证')],
    note: '测试旧版提交记录',
  })
  const store = open(dir)
  try {
    store.sqlite
      .prepare("UPDATE contests SET data = json_set(data, '$.categories', json(?)) WHERE id = ?")
      .run(JSON.stringify(['市内交通费', '自定义交通']), contest)
    store.sqlite
      .prepare("UPDATE submissions SET data = json_set(data, '$.category', '市内交通费') WHERE id = ?")
      .run(claim.id)
  } finally {
    store.sqlite.close()
  }
  const categories = ['报名费', '铁路交通费', '飞机票', '住宿费', '打车费', '餐费', '其他费用', '自定义交通']
  expect((await guest.json<Entry>(entry)).categories).toEqual(categories)
  expect((await staff.json<ContestDetails>(base)).contest.categories).toEqual(categories)
  expect((await itemDetails(claim.id)).item.category).toBe('打车费')
  const path = `${publicPath}/receipts/${claim.receipt}`
  expect((await guest.json<History>(path)).items[0].category).toBe('打车费')
  await staff.send(`${admin}/items/${claim.id}/review`, { version: 1, category: '打车费', status: '已确认' })
  const confirmed = (await guest.json<History>(path)).items[0]
  expect(confirmed.files).toHaveLength(2)
  expect(confirmed.approved).toBe(2800)
})

it('requires a payment screenshot and a separate taxi itinerary for admin entry and reclassification', async () => {
  const { a, registration, base } = await fixture()
  const batch = randomId()
  const input = {
    batch,
    registration,
    owner: a,
    submitter: null,
    category: '打车费',
    cents: 1000,
    files: [await staff.upload(batch, '发票', base)],
  }
  const expense = base + '/expenses'
  const trip = await staff.upload(batch, '行程单', base)
  const missing = await staff.send(expense, { ...input, files: [...input.files, trip] }, 400)
  expect(missing.body).toContain('付款截图')
  input.files.push(await staff.upload(batch, '凭证', base))
  await staff.send(expense, input, 400)
  const { id } = await staff.json(expense, { ...input, category: '其他费用' })
  const correction = { version: 1, category: '打车费', reason: '纠正类别', status: '已确认' }
  await staff.send(`${admin}/items/${id}/review`, correction, 400)
  await staff.send(`${admin}/items/${id}/review`, { ...correction, batch, files: [trip] })
  expect((await itemDetails(id)).item.category).toBe('打车费')
})

it('keeps groups atomic, separates submitter and owner, and scopes receipts to their browser', async () => {
  const { a, b, registration, base, gates } = await fixture()
  const guest = browser(),
    stranger = browser()
  await guest.send(admin + '/contests', undefined, 401)
  const visible = await guest.json<Entry>(entry)
  expect(JSON.stringify(visible)).not.toContain('private-')
  const participant = visible.registrations[0]
  expect(participant.kind === 'team' && participant.people).toEqual([
    { id: a, name: '甲' },
    { id: b, name: '乙' },
  ])
  const batch = randomId()
  const invoice = await guest.upload(batch, '发票')
  const input = {
    batch,
    registration,
    submitter: a,
    owner: b,
    cents: 1201,
    category: '报名费',
    files: [invoice],
    note: '相同附件用于验证重票提示。',
  }
  await guest.send(entry + '/expenses', input, 400)
  const proof = await guest.upload(batch, '凭证')
  input.files.push(proof, invoice)
  await guest.send(entry + '/expenses', input, 409)
  input.files.pop()
  input.files.push(await guest.upload(batch, '发票'), await guest.upload(batch, '凭证'))
  const first = await guest.submitExpense(input)
  expect((await guest.json<Receipt>(entry + '/expenses', input)).id).toBe(first.id)
  const record = publicPath + '/receipts/' + first.receipt
  await stranger.send(record, undefined, 403)
  await stranger.send(`${publicPath}/files/${proof.id}?batch=${batch}`, undefined, 403)
  expect((await stranger.json<Entry>(entry)).history).toEqual([])
  expect((await guest.json<Entry>(entry)).history).toEqual([first.receipt])
  const secondBatch = randomId()
  const extra = await guest.json<Receipt>(entry + '/awards', {
    registration,
    submitter: a,
    owner: null,
    category: '铜奖',
    batch: secondBatch,
    files: [await guest.upload(secondBatch, '证书')],
  })
  expect(extra.receipt).toBe(first.receipt)
  expect((await guest.json<History>(record)).items).toHaveLength(2)
  const before = await lineup(base)
  const { jobs: checked } = await itemDetails(first.id)
  expect(progress(before.registrations[0], before.items)).toMatchObject({
    submitted: [b],
    missing: [a],
    group: 1,
  })
  expect(checked).toHaveLength(2)
  expect(checked[0].issues[0]).toContain('疑似重票')
  expect(checked[0].issues).toContain('发票与付款截图文件相同，请核对付款截图')
  expect((await staff.json<ContestDetails>(base)).counts.approved).toBe(0)
  await staff.send(base + '/collection', {
    ...gates,
    expenses: { mode: '开放', deadline: '2000-01-01T12:30' },
    awards: { mode: '关闭' },
  })
  expect((await guest.json<Entry>(entry)).registrations).toHaveLength(0)
  await guest.send(entry + '/expenses', { ...input, batch: randomId() }, 409)
  const review = `${admin}/items/${first.id}/review`
  await staff.send(review, { version: 1, status: '需补件', reason: '请补充订单' })
  const next = randomId()
  const supplement = {
    item: first.id,
    version: 2,
    batch: next,
    files: [await guest.upload(next, '凭证', record)],
  }
  expect((await guest.readings(supplement, record))[0].issues.join()).toContain('与原组的发票相同')
  await guest.send(record + '/supplement', supplement, 400)
  const explained = { ...supplement, note: '该凭证与原组发票为同一文件。' }
  await guest.send(record + '/supplement', explained)
  await guest.send(record + '/supplement', explained, 409)
  const updated = (await guest.json<History>(record)).items.find((v) => v.id === first.id)!
  expect(updated.files).toHaveLength(5)
  expect(updated.status).toBe('待核对')
  await staff.send(review, { version: 2, status: '已确认' }, 409)
  await staff.send(review, { version: 3, status: '已确认', approved: 1199 })
  expect((await staff.json<ContestDetails>(base)).counts.approved).toBe(1199)
  const newLink = await staff.json<{ token: string }>(`${admin}/receipts/${first.receipt}/reissue`, {})
  await guest.send(record, undefined, 403)
  await stranger.send(publicPath + '/receipts/open', { token: first.token }, 404)
  await stranger.send(publicPath + '/receipts/open', newLink)
  expect((await stranger.json<History>(record)).items).toHaveLength(2)
  expect((await stranger.send(`${publicPath}/files/${proof.id}`)).rawPayload).toEqual(pdf)
  await staff.send(base + '/collection', { ...gates, slug: 'new-short', expenses: { mode: '关闭' } })
  await stranger.send(entry, undefined, 404)
  await staff.send(base + '/collection', gates, 409)
  await staff.send(review, { version: 4, status: '待核对' })
})

it('rejects stale collection settings and allows progress updates after closing', async () => {
  const { a, b, registration, base, gates } = await fixture()
  const progress = { registration, waived: [a, b], progress: '收集中' }
  await staff.send(base + '/progress', progress)
  await staff.send(base + '/collection', { ...gates, previous: gates, expenses: { mode: '关闭' } })
  await staff.send(base + '/collection', { ...gates, previous: gates, awards: { mode: '关闭' } }, 409)
  await staff.send(base + '/progress', { ...progress, waived: [a, a] })
  const current = await lineup(base)
  expect((await staff.json<ContestDetails>(base)).contest.expenses.mode).toBe('关闭')
  expect(current.registrations[0].waived).toEqual([a])
})

it('keeps retired links reserved and protects collected items when changing the roster', async () => {
  const { registration, base, a, b, teacher, gates } = await fixture()
  const guest = browser()
  const batch = randomId()
  const { id } = await guest.submitExpense({
    registration,
    submitter: a,
    owner: b,
    category: '报名费',
    cents: 1500,
    note: '代队友垫付，实际金额 15 元。',
    batch,
    files: [await guest.upload(batch, '发票'), await guest.upload(batch, '凭证')],
  })
  await staff.send(`${base}/registrations/${registration}/delete`, {}, 409)
  const editPath = `${base}/registrations/${registration}`
  const row = { teachers: [teacher] }
  await staff.send(editPath, row, 400)
  await staff.send(editPath, { ...row, people: [a], reason: '调整队员' }, 400)
  await staff.send(editPath, { ...row, name: '新队名', reason: '本场改名' }, 400)
  const next = randomId()
  await staff.send(`${admin}/items/${id}/review`, {
    version: 1,
    status: '待核对',
    batch: next,
    files: [await staff.upload(next, '凭证', base)],
    reason: '管理员追加附件',
  })
  const current = await itemDetails(id)
  expect(current.item.snapshot).toMatchObject({ team: '测试队', owner: '乙', people: [a, b] })
  expect(current.item.files).toHaveLength(3)
  expect(current.jobs).toHaveLength(1)
  const closed = { mode: '关闭' }
  await staff.send(base + '/collection', { ...gates, expenses: closed, awards: closed })
  await staff.send(editPath, { teachers: [], reason: '更正本场指导老师' })
  expect((await lineup(base)).registrations).toMatchObject([{ name: '测试队', people: [a, b], teachers: [] }])
  const blank = { name: '个人赛', start: '2026-11-21', slug: 'solo-2026', solo: true }
  const solo = await staff.json<{ id: string }>(admin + '/contests', blank)
  const api = admin + '/contests/' + solo.id
  await staff.send(api + '/registrations', { teams: [{ id: 1, version: 1 }] }, 400)
  await staff.send(api + '/registrations', { members: [a] })
  const individual = (await lineup(api)).registrations[0]
  expect(individual).toMatchObject({ kind: 'individual', name: '甲', member: a })
  await staff.send(api + '/delete', {}, 400)
  await staff.send(`${api}/registrations/${individual.id}/delete`, {})
  await staff.send(api + '/delete', await staff.json<ContestDeletion>(api + '/delete'))
  await staff.send(admin + '/contests', blank, 409)
  await guest.send(publicPath + '/s/solo-2026', undefined, 404)
})

it('recovers changed and missing team rosters while migrating contest tags and coaches', () => {
  const sqlite = new Database(':memory:')
  const migrations = join(import.meta.dirname, '../migrations')
  try {
    sqlite.pragma('foreign_keys = OFF')
    for (const file of readdirSync(migrations)
      .filter((name) => /^000[0-8]_.*.sql$/.test(name))
      .sort())
      sqlite.exec(readFileSync(join(migrations, file), 'utf8'))
    sqlite.exec(`
      INSERT INTO directory (id,kind,data,created,updated,archived) VALUES
        (1,'members','{}','','',0),(2,'members','{}','','',1),(3,'teachers','{}','','',0);
      INSERT INTO contests (id,slug,data) VALUES
        ('aaaaaaaaaaaaaaaa','old-a','{"series":"邀请赛","expenses":{"mode":"归档"}}'),
        ('bbbbbbbbbbbbbbbb','old-b','{"series":"邀请赛"}');
      INSERT INTO teams (id,name) VALUES (1,'同名换人'),(2,'缺少阵容');
      INSERT INTO team_members (team,member,alias) VALUES (1,2,'');
      INSERT INTO registrations (id,contest,team,name,waived,progress) VALUES
        (1,'aaaaaaaaaaaaaaaa',1,'同名换人','[]','收集中'),
        (2,'bbbbbbbbbbbbbbbb',2,'缺少阵容','[]','收集中');
      INSERT INTO registration_members (registration,contest,member,alias) VALUES
        (1,'aaaaaaaaaaaaaaaa',1,''),(2,'bbbbbbbbbbbbbbbb',2,'队员乙');
      INSERT INTO registration_teachers (registration,teacher) VALUES (1,3);
    `)
    sqlite.exec(readFileSync(join(migrations, '0009_teams_and_contest_tags.sql'), 'utf8'))
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
    expect(sqlite.prepare('SELECT memberKey FROM teams ORDER BY id').pluck().all()).toEqual([
      '[2]',
      '[2]',
      '[1]',
    ])
    expect(sqlite.prepare('SELECT team FROM registrations ORDER BY id').pluck().all()).toEqual([3, 2])
    expect(sqlite.prepare('SELECT alias FROM team_members WHERE team=2').pluck().get()).toBe('队员乙')
    expect(
      sqlite.prepare('SELECT teacher FROM registration_teachers WHERE registration=1').pluck().get(),
    ).toBe(3)
    expect(sqlite.prepare('SELECT inactive FROM directory WHERE id=2').pluck().get()).toBe(1)
    expect(
      sqlite.prepare("SELECT data ->> '$.expenses.mode' FROM contests WHERE slug='old-a'").pluck().get(),
    ).toBe('关闭')
    expect(sqlite.prepare('SELECT count(*) FROM contest_tags').pluck().get()).toBe(1)
    expect(sqlite.prepare('SELECT count(*) FROM contest_tag_links').pluck().get()).toBe(2)
    sqlite.exec(`
      UPDATE registrations SET name = '另一队名' WHERE id = 1;
      UPDATE registrations SET name = '同名换人' WHERE id = 2;
      INSERT INTO contests (id,slug,data) VALUES ('cccccccccccccccc','old-c','{}');
      INSERT INTO registrations (id,contest,team,name,waived,progress)
        VALUES (3,'cccccccccccccccc',3,'另一队名','[]','收集中');
      INSERT INTO registration_members (registration,contest,member,alias)
        VALUES (3,'cccccccccccccccc',1,'甲');
    `)
    sqlite.exec(readFileSync(join(migrations, '0010_team_identity_and_tag_order.sql'), 'utf8'))
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
    const named = sqlite
      .prepare("SELECT id FROM teams WHERE name='另一队名' AND memberKey='[1]'")
      .pluck()
      .get()
    expect(named).toBeTypeOf('number')
    expect(sqlite.prepare('SELECT team FROM registrations ORDER BY id').pluck().all()).toEqual([
      named,
      1,
      named,
    ])
    expect(sqlite.prepare('SELECT member FROM team_members WHERE team=?').pluck().all(named)).toEqual([1])
    expect(
      sqlite.prepare('SELECT teacher FROM registration_teachers WHERE registration=1').pluck().get(),
    ).toBe(3)
    expect(sqlite.prepare('SELECT position FROM contest_tags').pluck().get()).toBe(1)
    sqlite.function('random_id', randomId)
    sqlite.exec(readFileSync(join(migrations, '0011_random_ids.sql'), 'utf8'))
    expect(sqlite.pragma('foreign_key_check')).toEqual([])
    const ids = sqlite
      .prepare(
        'SELECT id FROM directory UNION ALL SELECT id FROM contests UNION ALL SELECT id FROM teams UNION ALL SELECT id FROM contest_tags',
      )
      .pluck()
      .all()
    for (const id of ids) expect(id).toMatch(/^(?=.*[a-z])(?=.*[0-9])[a-z0-9]{16}$/)
    const keys = sqlite
      .prepare('SELECT t.memberKey, m.member FROM teams t JOIN team_members m ON t.id=m.team')
      .all() as { memberKey: string; member: string }[]
    for (const row of keys) expect(JSON.parse(row.memberKey)).toEqual([row.member])
    const linked = sqlite.prepare('SELECT team FROM registrations ORDER BY rowid').pluck().all()
    expect(linked[0]).toBe(linked[2])
    expect(linked[0]).not.toBe(linked[1])
  } finally {
    sqlite.close()
  }
})

it('identifies teams by trimmed name and member set and edits unused teams', async () => {
  const { team, a, b, teacher } = await fixture()
  const library = admin + '/teams'
  await browser().send(library, undefined, 401)
  const catalog = await staff.json<TeamDirectory>(library)
  expect(catalog.teams).toMatchObject([{ name: '测试队', people: [a, b], count: 1 }])
  expect(catalog.teams[0]).not.toHaveProperty('teachers')
  expect(catalog.people.every((p) => p.kind === 'members')).toBe(true)
  await staff.send(library, { name: '重复人员', people: [a, a] }, 400)
  await staff.send(library, { name: '错误人员', people: [teacher] }, 400)
  await staff.send(library, { name: '缺少队员', people: [] }, 400)
  await staff.send(library, { name: '不能绑定老师', people: [a], teachers: [teacher] }, 400)
  await staff.send(library, { ...team, name: '原地换人', people: [b] }, 400)
  await staff.send(library, { name: ' 测试队 ', people: [b, a], aliases: { [a]: '别名' } }, 409)
  const second = await staff.json<{ id: string; version: number }>(library, {
    name: '另一队名',
    people: [b, a],
  })
  await staff.send(library, { name: '测试队', people: [b] })
  const edit = `${library}/${second.id}/edit`
  const input = { name: '新队名', version: second.version, entries: [], people: [b, a] }
  await staff.send(edit, { ...input, name: '测试队' }, 409)
  await staff.send(edit, { ...input, people: [teacher] }, 400)
  await staff.send(edit, { ...input, people: [a] })
  await staff.send(edit, input, 409)
  const updated = await staff.json<TeamDirectory>(library)
  expect(updated.teams).toMatchObject([
    { name: '测试队', people: [a, b] },
    { name: '新队名', people: [a] },
    { name: '测试队', people: [b] },
  ])
})

type TeamPreview = { team: Team; entries: TeamImpact[] }

it('corrects a roster across unsubmitted contests atomically, preserving coaches, aliases and retained waivers', async () => {
  const { team, a, b, teacher, base, registration } = await fixture()
  const edit = `${admin}/teams/${team.id}/edit`
  const before = await staff.json<TeamPreview>(edit)
  const { id: c } = await staff.json(admin + '/members/save', { name: '丙' })
  const { id: d } = await staff.json(admin + '/members/save', { name: '丁' })
  const other = await staff.json(admin + '/teams', { name: '测试队', people: [d] })
  const { id: next } = await staff.json(admin + '/contests', { name: '次场比赛' })
  const second = admin + '/contests/' + next
  await staff.send(second + '/registrations', { teams: [team, other] })
  await staff.send(`${base}/registrations/${registration}`, { aliases: { [a]: '甲队员' } })
  await staff.send(base + '/progress', { registration, waived: [a, b], progress: '无需提交' })
  const input = {
    name: '更正后的队名',
    people: [a, c],
    version: team.version,
    reason: '原报名名单抄错',
    entries: before.entries,
  }
  await staff.send(edit, input, 409)
  const preview = await staff.json<TeamPreview>(edit)
  expect(preview.entries).toMatchObject([
    { contestName: '校赛', materials: 0, receipts: 0 },
    { contestName: '次场比赛' },
  ])
  input.entries = preview.entries
  await staff.send(edit, { ...input, reason: '  ' }, 400)
  await staff.send(edit, { ...input, people: [a, d] }, 409)
  expect((await lineup(base)).registrations[0]).toMatchObject({
    name: '测试队',
    people: [a, b],
    waived: [a, b],
  })
  await staff.send(edit, input)
  await staff.send(edit, input, 409)
  expect((await lineup(base)).registrations[0]).toMatchObject({
    id: registration,
    name: input.name,
    people: [a, c],
    teachers: [teacher],
    aliases: { [a]: '甲队员' },
    waived: [a],
  })
  expect((await lineup(second)).registrations).toMatchObject([
    { name: input.name, people: [a, c], teachers: [] },
    { name: '测试队', people: [d] },
  ])
  await staff.send(admin + '/teams', { name: input.name, people: [c, a] }, 409)
  await staff.send(admin + '/teams', { name: '测试队', people: [a, b] })
  expect((await staff.json<TeamPreview>(edit)).team).toMatchObject({
    id: team.id,
    version: 2,
    name: input.name,
    people: [a, c],
  })
})

it('switches a single unsubmitted entry, preserving other contests and rejecting stale choices', async () => {
  const { team, a, b, teacher, base, registration } = await fixture()
  const { id: c } = await staff.json(admin + '/members/save', { name: '丙' })
  const next = await staff.json(admin + '/contests', { name: '下一场' })
  const second = admin + '/contests/' + next.id
  await staff.send(second + '/registrations', { teams: [team] })
  const alternate = await staff.json<{ id: string; version: number }>(admin + '/teams', {
    name: '替换队',
    people: [b, c],
  })
  const path = base + '/registrations/' + registration
  const replacement = { ...alternate, previous: team.id }
  await staff.send(base + '/progress', { registration, waived: [a, b], progress: '已收齐' })
  await staff.send(path, { replacement: { ...replacement, version: 2 } }, 409)
  await staff.send(path, { replacement })
  await staff.send(path, { replacement }, 409)
  expect((await lineup(base)).registrations).toMatchObject([
    {
      id: registration,
      team: alternate.id,
      name: '替换队',
      people: [b, c],
      teachers: [teacher],
      waived: [b],
      progress: '收集中',
    },
  ])
  expect((await lineup(second)).registrations).toMatchObject([
    { team: team.id, name: '测试队', people: [a, b] },
  ])
  const catalog = await staff.json<TeamDirectory>(admin + '/teams')
  expect(catalog.teams.map((t) => t.count)).toEqual([1, 1])
})

it('locks submitted rosters and versions a name correction across receipts, awards, files and history', async () => {
  const { team, a, b, teacher, registration, base, contest } = await fixture()
  const edit = `${admin}/teams/${team.id}/edit`
  const before = await staff.json<TeamPreview>(edit)
  const guest = browser()
  const batch = randomId()
  const file = await guest.upload(batch, '证书')
  const award = await guest.json<Receipt>(entry + '/awards', {
    registration,
    submitter: a,
    owner: null,
    category: '金奖',
    batch,
    files: [file],
  })
  const item = `${admin}/items/${award.id}`
  await staff.send(item + '/review', { version: 1, status: '已确认' })
  const input = {
    name: '正式名称',
    people: [a, b],
    version: team.version,
    reason: '队名有错字',
    entries: before.entries,
  }
  await staff.send(edit, input, 409)
  const { entries } = await staff.json<TeamPreview>(edit)
  expect(entries).toMatchObject([{ id: registration, materials: 1, receipts: 1 }])
  await staff.send(edit, { ...input, entries, people: [a] }, 409)
  const other = await staff.json(admin + '/teams', { name: '另一支队', people: [a] })
  await staff.send(
    `${base}/registrations/${registration}`,
    { replacement: { ...other, previous: team.id }, reason: '更换队伍' },
    409,
  )
  await staff.send(edit, { ...input, entries })
  const filename = `${contest}_正式名称_全队_金奖_M${award.id}_证书01.pdf`
  expect((await itemDetails(award.id)).item).toMatchObject({
    version: 3,
    status: '已确认',
    snapshot: { team: '正式名称', people: [a, b], teachers: [teacher] },
    files: [{ name: filename }],
  })
  expect(await guest.json<History>(`${publicPath}/receipts/${award.receipt}`)).toMatchObject({
    team: '正式名称',
    items: [{ files: [{ id: file.id, name: filename }] }],
  })
  expect((await staff.json<StorageReport>(admin + '/storage')).files.map((f) => f.name)).toContain(filename)
  expect((await lineup(base)).registrations[0]).toMatchObject({
    id: registration,
    name: input.name,
    people: [a, b],
  })
  const history = await staff.json<{ team: string; reason: string }[]>(item + '/history')
  expect(history[0]).toMatchObject({ team: '测试队', reason: expect.stringContaining(input.reason) })
  expect(await staff.json<TeamParticipation[]>(`${admin}/teams/${team.id}/history`)).toMatchObject([
    { awards: ['金奖'] },
  ])
  const store = open(dir)
  try {
    const expected = /^(?=.*[a-z])(?=.*[0-9])[a-z0-9]{16}$/
    for (const table of [
      'admins',
      'directory',
      'contests',
      'teams',
      'team_members',
      'registrations',
      'registration_members',
      'registration_teachers',
      'submissions',
      'receipts',
      'changes',
      'files',
      'audit_logs',
    ]) {
      const ids = store.sqlite.prepare(`SELECT id FROM ${table}`).pluck().all()
      expect(ids.length).toBeGreaterThan(0)
      for (const id of ids) expect(id).toMatch(expected)
    }
    expect(batch).toMatch(expected)
  } finally {
    store.sqlite.close()
  }
})

it('counts competitions for the same three people separately under different team names', async () => {
  const { a, b, teacher } = await fixture()
  const { id: c } = await staff.json(admin + '/members/save', { name: '丙' })
  const teams = admin + '/teams'
  const first = await staff.json(teams, { name: '第一队名', people: [a, b, c] })
  const second = await staff.json(teams, { name: '第二队名', people: [c, b, a] })
  const one = await staff.json<{ id: string }>(admin + '/contests', { name: '初赛' })
  const two = await staff.json<{ id: string }>(admin + '/contests', { name: '复赛' })
  const three = await staff.json<{ id: string }>(admin + '/contests', { name: '决赛' })
  await staff.send(`${admin}/contests/${one.id}/registrations`, {
    teams: [{ ...first, teachers: [teacher] }],
  })
  await staff.send(`${admin}/contests/${two.id}/registrations`, { teams: [second] })
  await staff.send(`${admin}/contests/${three.id}/registrations`, { from: one.id })
  const catalog = await staff.json<TeamDirectory>(teams)
  expect(catalog.teams.find((t) => t.id === first.id)?.count).toBe(2)
  expect(catalog.teams.find((t) => t.id === second.id)?.count).toBe(1)
  const history = await staff.json<TeamParticipation[]>(`${teams}/${second.id}/history`)
  expect(history).toMatchObject([{ contestName: '复赛', teachers: [] }])

  // All three personal certificates belong to people, even on the first team's registration.
  const certificates = async (contest: string, owners: (string | null)[]) => {
    const base = `${admin}/contests/${contest}`
    const [entry] = (await lineup(base)).registrations
    const ids: string[] = []
    for (const owner of owners) {
      const batch = randomId()
      const file = await staff.upload(batch, '证书', base)
      await staff.send(base + '/awards', {
        registration: entry.id,
        owner,
        submitter: null,
        category: '金奖',
        batch,
        files: [file],
      })
      ids.push(file.id)
    }
    return ids
  }
  const personal = await certificates(one.id, [a, b, c])
  const otherTeam = await certificates(two.id, [null])
  await certificates(three.id, [null])
  const remove = `${teams}/${first.id}/delete`
  const plan = await staff.json<TeamDeletion>(remove)
  expect(plan).toMatchObject({ submissions: 1, files: 1, receipts: 0 })
  await staff.send(remove, { token: plan.token })
  expect(readdirSync(join(dir, 'uploads')).sort()).toEqual([...personal, ...otherTeam].sort())
  const remaining = await staff.json<TeamDirectory>(teams)
  expect(remaining.teams).toEqual(catalog.teams.filter((t) => t.id !== first.id))
})

it('enrolls teams atomically, with per-contest coaches and a preserved history after team deletion', async () => {
  const { base, team, a, b, teacher, registration } = await fixture()
  const library = admin + '/teams'
  const current = library + '/' + team.id
  const { id: c } = await staff.json(admin + '/members/save', { name: '丙' })
  const { id: coach } = await staff.json(admin + '/teachers/save', { name: '新老师' })
  const next = await staff.json<{ id: string }>(admin + '/contests', { name: '下一场', start: '2026-12-10' })
  const second = admin + '/contests/' + next.id
  const route = second + '/registrations'
  await staff.send(route, { members: [a] }, 400)
  await staff.send(route, { teams: [{ ...team, name: '单场别名' }] }, 400)
  await staff.send(route, { teams: [{ ...team, version: team.version + 1 }] }, 409)
  const overlap = await staff.json(library, { name: '重叠队伍', people: [b, a] })
  await staff.send(route, { teams: [team, overlap] }, 409)
  expect((await staff.json<LineupData>(route)).registrations).toEqual([])
  const other = await staff.json(library, { name: '测试队', people: [c] })
  await staff.send(route, { teams: [{ ...team, teachers: [coach] }, other] })
  expect((await staff.json<LineupData>(route)).registrations).toMatchObject([
    { name: '测试队', people: [a, b], teachers: [coach] },
    { name: '测试队', people: [c], teachers: [] },
  ])
  const summary = await staff.json<FinanceData>(`${admin}/contests/${next.id}/summary`)
  expect(summary.registrations.map((r) => r.name)).toEqual(['测试队 · 甲、乙', '测试队 · 丙'])
  await staff.send(admin + '/contests', { id: next.id, solo: true }, 409)
  expect(await staff.json<TeamParticipation[]>(current + '/history')).toMatchObject([
    { contestName: '下一场', members: ['甲', '乙'], teachers: ['新老师'] },
    { contestName: '校赛', teachers: ['老师'] },
  ])
  const guest = browser()
  const batch = randomId()
  const award = await guest.json<Receipt>(entry + '/awards', {
    registration,
    submitter: a,
    owner: null,
    category: '金奖',
    batch,
    files: [await guest.upload(batch, '证书')],
  })
  const remove = current + '/delete'
  await staff.send(remove, { version: team.version }, 400)
  const stale = await staff.json<TeamDeletion>(remove)
  const [target, sameName] = (await lineup(second)).registrations
  for (const row of [target, sameName]) {
    const batch = randomId()
    await staff.send(second + '/expenses', {
      registration: row.id,
      submitter: null,
      owner: null,
      category: '报名费',
      cents: 1000,
      batch,
      files: [await staff.upload(batch, '发票', second), await staff.upload(batch, '凭证', second)],
    })
  }
  await staff.send(remove, { token: stale.token }, 409)
  await staff.send(`${admin}/items/${award.id}/review`, { version: 1, status: '需补件', reason: '缺页' })
  await guest.upload(randomId(), '证书', `${publicPath}/receipts/${award.receipt}`)
  const plan = await staff.json<TeamDeletion>(remove)
  expect(plan).toMatchObject({
    registrations: 2,
    submissions: 2,
    receipts: 1,
    files: 4,
    bytes: 4 * pdf.length,
  })
  await staff.send(remove, { token: plan.token })
  expect((await lineup(base)).teams.map((t) => t.id)).not.toContain(team.id)
  expect((await lineup(base)).registrations).toMatchObject([
    { kind: 'team', team: null, name: '测试队', people: [a, b], teachers: [teacher] },
  ])
  await guest.send(`${publicPath}/receipts/${award.receipt}`, undefined, 404)
  await guest.send(publicPath + '/receipts/open', { token: award.token }, 404)
  await staff.send(`${admin}/items/${award.id}`, undefined, 404)
  const kept = await staff.json<ReviewData>(second + '/expenses')
  expect(kept.items).toMatchObject([{ registration: sameName.id }])
  expect(kept.jobs).toHaveLength(1)
  const remaining = (await itemDetails(kept.items[0].id)).item.files.map((f) => f.id)
  expect(readdirSync(join(dir, 'uploads')).sort()).toEqual(remaining.sort())
  expect((await guest.json<Entry>(entry)).registrations).toMatchObject([
    { name: '测试队', teamDeleted: true, people: [{ id: a }, { id: b }] },
  ])
  const retry = randomId()
  const newAward = {
    registration,
    submitter: a,
    category: '金奖',
    batch: retry,
    files: [await guest.upload(retry, '证书')],
  }
  await guest.send(entry + '/awards', { ...newAward, owner: null }, 409)
  await guest.send(entry + '/awards', { ...newAward, owner: a })
  await staff.send(route, { teams: [overlap] }, 409)
})

it('removes team attachments and supplements without touching a shared receipt, personal files or teacher awards', async () => {
  const { base, team, registration, a, b, teacher } = await fixture()
  const remove = `${admin}/teams/${team.id}/delete`
  const guest = browser()
  const batch = randomId()
  const personal = await guest.submitExpense({
    registration,
    submitter: a,
    owner: b,
    category: '报名费',
    cents: 1000,
    note: '代乙垫付报名费',
    batch,
    files: [await guest.upload(batch, '发票'), await guest.upload(batch, '凭证')],
  })
  const receipt = `${publicPath}/receipts/${personal.receipt}`
  const award = { registration, owner: null, category: '金奖' }
  const awardBatch = randomId()
  const group = await guest.json<Receipt>(entry + '/awards', {
    ...award,
    submitter: a,
    batch: awardBatch,
    files: [await guest.upload(awardBatch, '证书')],
  })
  expect(group.receipt).toBe(personal.receipt)
  const extra = randomId()
  await staff.send(`${admin}/items/${group.id}/review`, { version: 1, status: '需补件', reason: '补充证书' })
  const unfinished = await guest.upload(randomId(), '证书', receipt)
  await guest.send(receipt + '/supplement', {
    item: group.id,
    version: 2,
    batch: extra,
    files: [await guest.upload(extra, '证书', receipt)],
  })
  const teacherBatch = randomId()
  const coach = await staff.json(base + '/awards', {
    ...award,
    submitter: null,
    teacher,
    batch: teacherBatch,
    files: [await staff.upload(teacherBatch, '证书', base)],
  })
  const document = await staff.file(`${base}/documents?batch=${randomId()}`, '邀请函.pdf')
  const draft = await guest.upload(randomId(), '证书')
  const plan = await staff.json<TeamDeletion>(remove)
  expect(plan).toMatchObject({ submissions: 1, receipts: 0, files: 2 })
  const credentials = { login: 'operator', password: pass }
  await staff.send(admin + '/accounts', credentials)
  const operator = browser()
  await operator.send('/api/auth/login', credentials)
  await operator.send(remove, undefined, 403)
  await operator.send(remove, { token: plan.token }, 403)
  await staff.send(remove, { token: plan.token })
  const history = await guest.json<History>(receipt)
  expect(history.items).toMatchObject([{ id: personal.id, owner: '乙' }])
  const kept = [
    ...history.items[0].files,
    ...(await itemDetails(coach.id)).item.files,
    document,
    draft,
    unfinished,
  ]
  expect(readdirSync(join(dir, 'uploads')).sort()).toEqual(kept.map((f) => f.id).sort())
  for (const f of history.items[0].files)
    expect((await guest.send(`${publicPath}/files/${f.id}`)).rawPayload).toEqual(pdf)
  expect((await itemDetails(personal.id)).jobs).toHaveLength(1)
})

it('uses current ownership after reassignments even when file and receipt counts stay the same', async () => {
  const { base, team, registration, a } = await fixture()
  const { id: c } = await staff.json(admin + '/members/save', { name: '丙' })
  const other = await staff.json(admin + '/teams', { name: '另一队', people: [c] })
  await staff.send(base + '/registrations', { teams: [other] })
  const second = (await lineup(base)).registrations[1].id
  const guest = browser()
  const submit = async (registration: string, submitter: string) => {
    const batch = randomId()
    return guest.json<Receipt>(entry + '/awards', {
      registration,
      submitter,
      owner: null,
      category: '金奖',
      batch,
      files: [await guest.upload(batch, '证书')],
    })
  }
  const outgoing = await submit(registration, a)
  const incoming = await submit(second, c)
  const remove = `${admin}/teams/${team.id}/delete`
  const stale = await staff.json<TeamDeletion>(remove)
  const swap = (item: Receipt, registration: string) =>
    staff.send(`${admin}/items/${item.id}/review`, {
      registration,
      version: 1,
      status: '已确认',
      reason: '选错队伍',
    })
  await swap(outgoing, second)
  await swap(incoming, registration)
  await staff.send(remove, { token: stale.token }, 409)
  const plan = await staff.json<TeamDeletion>(remove)
  expect(plan).toMatchObject({ submissions: 1, receipts: 1, files: 1 })
  await staff.send(remove, { token: plan.token })
  await guest.send(`${publicPath}/receipts/${incoming.receipt}`, undefined, 404)
  const kept = await guest.json<History>(`${publicPath}/receipts/${outgoing.receipt}`)
  expect(kept.items).toMatchObject([{ id: outgoing.id }])
  expect(readdirSync(join(dir, 'uploads'))).toEqual([kept.items[0].files[0].id])
})

it('retains historical rosters while inactive people are unavailable for new registrations', async () => {
  const { base, contest, team, a, teacher, registration } = await fixture()
  const status = `${admin}/members/${a}/status`
  await staff.send(status, { inactive: true })
  const next = await staff.json<{ id: string }>(admin + '/contests', { name: '团体赛' })
  const solo = await staff.json<{ id: string }>(admin + '/contests', { name: '个人赛', solo: true })
  const group = `${admin}/contests/${next.id}/registrations`
  const personal = `${admin}/contests/${solo.id}/registrations`
  await staff.send(admin + '/teams', { name: '退役社员', people: [a] }, 400)
  await staff.send(group, { teams: [team] }, 400)
  await staff.send(group, { from: contest }, 400)
  await staff.send(personal, { members: [a] }, 400)
  await staff.send(`${admin}/teachers/${teacher}/status`, { inactive: true })
  await staff.send(`${base}/registrations/${registration}`, { aliases: { [a]: '甲队员' } })
  expect((await lineup(base)).registrations[0]).toMatchObject({
    name: '测试队',
    aliases: { [a]: '甲队员' },
    teachers: [teacher],
  })
  await staff.send(status, { inactive: false })
  await staff.send(group, { teams: [{ ...team, teachers: [teacher] }] }, 400)
  await staff.send(group, { teams: [team] })
  await staff.send(personal, { members: [a] })
})

it('reorders all contest tags atomically across lists and appends new tags at the end', async () => {
  const { base, contest } = await fixture()
  const tags = admin + '/contest-tags'
  const route = tags + '/reorder'
  const first = await staff.json(tags, { name: 'ICPC', color: 'green' })
  const second = await staff.json(tags, { name: '邀请赛', color: 'purple' })
  const previous = [first.id, second.id]
  const order = [second.id, first.id]
  await staff.send(admin + '/contests', { id: contest, tagIds: previous })
  await browser().send(route, { previous, order }, 401)
  await staff.send(route, { previous, order: [first.id, first.id] }, 400)
  await staff.send(route, { previous, order: [first.id] }, 400)
  await staff.send(route, { previous, order: [first.id, 999] }, 400)
  await staff.send(route, { previous, order })
  await staff.send(route, { previous, order: previous }, 409)
  const third = await staff.json(tags, { name: '新分组', color: 'blue' })
  await staff.send(route, { previous: order, order: previous }, 409)
  expect((await staff.json<TagDetails[]>(tags)).map((tag) => tag.id)).toEqual([...order, third.id])
  expect((await staff.json<ContestDetails>(base)).contest.tags.map((t) => t.id)).toEqual(order)
  expect((await staff.json<ContestSummary[]>(admin + '/contests'))[0].tags.map((t) => t.id)).toEqual(order)
})

it('assigns multiple contest tags and protects concurrent edits to names, colors and links', async () => {
  const { base, contest } = await fixture()
  const tags = admin + '/contest-tags'
  const list = () => staff.json<TagDetails[]>(tags)
  const detail = async () => (await staff.json<ContestDetails>(base)).contest
  await browser().send(tags, undefined, 401)
  const icpc = await staff.json<TagDetails>(tags, { name: 'ICPC', color: 'green' })
  const region = await staff.json<TagDetails>(tags, { name: '东北', color: 'blue' })
  await staff.send(tags, { name: ' ICPC ', color: 'blue' }, 409)
  await staff.send(admin + '/contests', { id: contest, tagIds: [icpc.id, region.id, region.id] })
  await staff.send(admin + '/contests', { id: contest, location: '沈阳' })
  expect((await detail()).tags.map((t) => t.name)).toEqual(['ICPC', '东北'])
  await staff.send(tags, { ...icpc, name: 'ICPC 邀请赛', color: 'purple' })
  await staff.send(tags, { ...icpc, name: '旧版本' }, 409)
  const [latest] = await list()
  expect(latest).toMatchObject({ color: 'purple', count: 1 })
  const next = await staff.json<{ id: string }>(admin + '/contests', { name: '下一场', tagIds: [icpc.id] })
  await staff.send(`${tags}/${icpc.id}/delete`, latest, 409)
  await staff.send(`${tags}/${icpc.id}/delete`, (await list())[0])
  await staff.send(admin + '/contests', { id: contest, location: '错误位置', tagIds: [icpc.id] }, 409)
  expect(await detail()).toMatchObject({ location: '沈阳', tags: [{ name: '东北' }] })
  expect((await staff.json<ContestDetails>(admin + '/contests/' + next.id)).contest.tags).toEqual([])
  await staff.send(admin + '/contests', { id: contest, tagIds: [] })
  expect((await list())[0].count).toBe(0)
})

it('enrolls individual members directly and enforces personal attribution, progress and exports', async () => {
  const { a, b, teacher, gates } = await fixture()
  const { id } = await staff.json<{ id: string }>(admin + '/contests', { name: '个人赛', solo: true })
  const base = admin + '/contests/' + id
  const api = base + '/registrations'
  const { id: duplicate } = await staff.json(admin + '/members/save', {
    name: '甲',
    number: 'private-duplicate',
  })
  await staff.send(api, { members: [a, duplicate] }, 409)
  expect((await lineup(base)).registrations).toHaveLength(0)
  await staff.send(api, { members: [teacher] }, 400)
  await staff.send(api, { members: [a, duplicate], aliases: { [duplicate]: '甲同学' }, teachers: [teacher] })
  await staff.send(api, { members: [a] }, 409)
  await staff.send(base + '/collection', { ...gates, slug: 'individuals' })
  const guest = browser()
  const link = publicPath + '/s/individuals'
  const visible = await guest.json<Entry>(link)
  const [first, second] = visible.registrations
  expect(visible.solo).toBe(true)
  expect(visible.registrations).toEqual([
    { kind: 'individual', id: first.id, member: a, name: '甲' },
    { kind: 'individual', id: second.id, member: duplicate, name: '甲同学' },
  ])
  expect(JSON.stringify(visible)).not.toContain('private-')
  expect((await staff.json<TeamDirectory>(admin + '/teams')).teams).toHaveLength(1)
  const batch = randomId()
  const claim = {
    registration: first.id,
    submitter: a,
    owner: a,
    batch,
    cents: 4500,
    category: '报名费',
    note: '人工核对票面金额',
    files: [await guest.upload(batch, '发票', link), await guest.upload(batch, '凭证', link)],
  }
  await guest.send(link + '/check', { ...claim, owner: null }, 400)
  await guest.send(link + '/expenses', { ...claim, owner: b }, 400)
  await guest.send(link + '/expenses', { ...claim, submitter: duplicate }, 400)
  await guest.readings(claim, link)
  const expense = await guest.json<Receipt>(link + '/expenses', claim)
  const awardBatch = randomId()
  const award = {
    registration: first.id,
    submitter: a,
    owner: a,
    batch: awardBatch,
    category: '金奖',
    files: [await guest.upload(awardBatch, '证书', link)],
  }
  await guest.send(link + '/awards', { ...award, owner: null }, 400)
  const certificate = await guest.json<Receipt>(link + '/awards', award)
  expect(expense.receipt).toBe(certificate.receipt)
  const history = await guest.json<History>(publicPath + '/receipts/' + expense.receipt)
  expect(history).toMatchObject({ person: '甲', team: null, items: [{ owner: '甲' }, { owner: '甲' }] })
  expect(history.items[0].files[0].name).toBe(`${id}_甲_金奖_M${certificate.id}_证书01.pdf`)
  const row = (await itemDetails(expense.id)).item
  expect(row).toMatchObject({ registration: first.id, owner: a, snapshot: { team: null, owner: '甲' } })
  const review = admin + '/items/' + expense.id + '/review'
  await staff.send(review, { version: 1, status: '已确认', reason: '不能归到全队', owner: null }, 400)
  await staff.send(review, { version: 1, status: '已确认' })
  await staff.send(admin + '/items/' + certificate.id + '/review', { version: 1, status: '已确认' })
  expect((await staff.json<ContestDetails>(base)).counts).toMatchObject({
    registrations: 2,
    members: 2,
    submitted: 1,
    approved: 4500,
  })
  const activity = await staff.json<Participation>(admin + '/directory/members/' + a)
  expect(activity.registrations).toContainEqual(expect.objectContaining({ contest: id, team: null }))
  expect(activity.awards).toMatchObject([{ team: null, category: '金奖' }])
  for (const type of ['expenses', 'awards', 'roster']) {
    const book = new Excel.Workbook()
    const output = await staff.send(`${base}/exports/${type}?format=xlsx`)
    await book.xlsx.load(new Uint8Array(output.rawPayload).buffer)
    expect(book.worksheets.map((tab) => tab.name)).not.toContain('按队伍汇总')
    for (const tab of book.worksheets) expect(tab.getRow(1).values).not.toContain('队伍')
    if (type === 'expenses') expect(book.getWorksheet('按参赛人汇总')!.getCell('A2').value).toBe('甲')
  }
  const db = open(dir)
  try {
    expect(
      db.sqlite.prepare('SELECT member,team,name FROM registrations WHERE contest=? ORDER BY rowid').all(id),
    ).toEqual([
      { member: a, team: null, name: null },
      { member: duplicate, team: null, name: null },
    ])
    expect(db.sqlite.prepare('SELECT * FROM registration_members WHERE contest=?').all(id)).toEqual([])
  } finally {
    db.sqlite.close()
  }
})

it('exports only confirmed financial items and allows only admins to submit teacher awards', async () => {
  const { a, registration, teacher, base } = await fixture()
  const guest = browser(),
    batch = randomId()
  const award = {
    registration,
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
    files: [await staff.upload(batch, '证书', base)],
  })
  await staff.send(`${admin}/items/${id}/review`, {
    version: 1,
    status: '已确认',
    code: 'CERT-1',
    date: '2026-12-01',
  })
  for (const approved of [1290, null]) {
    const batch = randomId()
    const input = {
      registration,
      submitter: a,
      owner: null,
      category: '报名费',
      cents: 1400,
      note: '识别服务离线，原件金额为 14 元。',
      batch,
      files: [await guest.upload(batch, '发票'), await guest.upload(batch, '凭证')],
    }
    const { id } = await guest.submitExpense(input)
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
    const member = (await staff.json<Person[]>(admin + '/directory/members'))[0]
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
  const people = [
    ...(await staff.json<Person[]>(admin + '/directory/members')),
    ...(await staff.json<Person[]>(admin + '/directory/teachers')),
  ]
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
  const second = await staff.json(admin + '/teams', { name: '第二队', people: [a] })
  await staff.send(base + '/registrations', { teams: [second] }, 409)
  expect((await lineup(base)).registrations).toHaveLength(1)
  const operator = browser(),
    credentials = { login: 'operator', password: pass }
  await staff.send(admin + '/accounts', credentials)
  await operator.send('/api/auth/login', credentials)
  await operator.send(admin + '/accounts', { login: 'other', password: pass }, 403)
  await staff.send(admin + '/accounts', {
    id: (await operator.json<User>(admin + '/session')).id,
    disabled: true,
  })
  await operator.send(admin + '/session', undefined, 401)
})

it('keeps logs server-side and preserves the original actor when a deleted login is reused', async () => {
  const { registration, base } = await fixture()
  const credentials = { login: 'operator', password: pass }
  const operator = browser()
  const settings = admin + '/settings'
  const accounts = admin + '/accounts'
  await staff.send(accounts, credentials)
  await staff.send(accounts, credentials, 409)
  await operator.send('/api/auth/login', credentials)
  const rootId = (await staff.json<User>(admin + '/session')).id
  const operatorId = (await operator.json<User>(admin + '/session')).id
  expect(await operator.json(settings)).toEqual({ accounts: [], school: '', tax: '', backup: '尚未备份' })
  expect(await staff.json(settings)).toEqual({
    school: '',
    tax: '',
    backup: '尚未备份',
    accounts: [
      { id: rootId, login: 'admin', root: true, disabled: false },
      { id: operatorId, login: 'operator', root: false, disabled: false },
    ],
  })
  const batch = randomId()
  const { id } = await operator.json(base + '/awards', {
    registration,
    owner: null,
    submitter: null,
    category: '金奖',
    cents: 0,
    batch,
    files: [await operator.upload(batch, '证书', base)],
  })
  await operator.send(accounts + `/${rootId}/delete`, {}, 403)
  await staff.send(accounts + `/${rootId}/delete`, {}, 403)
  await staff.send(accounts + `/${operatorId}/delete`, {})
  await operator.send(admin + '/session', undefined, 401)
  await operator.send('/api/auth/login', credentials, 401)
  await staff.send(accounts, { id: operatorId, disabled: false }, 404)
  const replacement = { login: credentials.login, password: randomUUID() }
  await staff.send(accounts, replacement)
  await staff.send(accounts + `/${operatorId}/delete`, {}, 404)
  await operator.send('/api/auth/login', credentials, 401)
  await operator.send('/api/auth/login', replacement)
  const replacementId = (await operator.json<User>(admin + '/session')).id
  expect(replacementId).not.toBe(operatorId)
  expect((await staff.json<SettingsData>(settings)).accounts.map((a) => a.id)).toEqual([
    rootId,
    replacementId,
  ])
  const store = open(dir)
  try {
    expect(store.sqlite.prepare('SELECT admin FROM submissions WHERE id = ?').get(id)).toEqual({
      admin: operatorId,
    })
    expect(
      store.sqlite.prepare('SELECT user FROM audit_logs WHERE action = ?').get(`代录材料 #${id}`),
    ).toEqual({ user: operatorId })
    expect(store.sqlite.prepare('SELECT hash FROM admins WHERE id = ?').get(operatorId)).toEqual({ hash: '' })
    expect(store.sqlite.prepare('SELECT user FROM sessions WHERE user = ?').get(operatorId)).toBeUndefined()
  } finally {
    store.sqlite.close()
  }
})

it('rejects outdated edits to invoice settings without overwriting either field', async () => {
  const url = admin + '/settings'
  const previous = { school: '', tax: '' }
  await staff.send(url, { previous, school: ' 示例大学 ', tax: '123a' })
  await staff.send(url, { previous, school: '其他学校', tax: '' }, 409)
  expect(await staff.json<SettingsData>(url)).toMatchObject({ school: '示例大学', tax: '123A' })
})

it('retains manual corrections, retries offline recognition and restores the database with file checks', async () => {
  const { a, registration } = await fixture()
  const guest = browser(),
    batch = randomId()
  const files = [await guest.upload(batch, '发票'), await guest.upload(batch, '凭证')]
  await guest.submitExpense({
    registration,
    submitter: a,
    owner: a,
    category: '报名费',
    cents: 9900,
    note: '上传时识别失败，实际付款 99 元。',
    batch,
    files,
  })
  const db = open(dir)
  try {
    for (let i = 0; i < 3; i++) await runNext(db, recognize)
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
    const corrected = (await itemDetails(job.item)).jobs[0]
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

it('deletes only the selected contest, including submissions after closing, retired links and staged files', async () => {
  const { base, registration, team, a, gates, contest } = await fixture()
  const other = await staff.json<{ id: string }>(admin + '/contests', { name: '保留的比赛' })
  const keep = admin + '/contests/' + other.id
  await staff.send(keep + '/registrations', { teams: [team] })
  const keepFile = await staff.file(`${keep}/documents?batch=${randomId()}`, '保留.pdf')
  const guest = browser()
  const batch = randomId()
  const r = await guest.submitExpense({
    registration,
    owner: a,
    submitter: a,
    category: '报名费',
    batch,
    cents: 1000,
    note: '票据原件待核对',
    files: [await guest.upload(batch, '发票'), await guest.upload(batch, '凭证')],
  })
  const receipt = publicPath + '/receipts/' + r.receipt
  await staff.send(`${admin}/items/${r.id}/review`, { status: '需补件', version: 1, reason: '补交附件' })
  const extra = randomId()
  await guest.upload(randomId(), '凭证', receipt)
  await guest.send(receipt + '/supplement', {
    item: r.id,
    version: 2,
    batch: extra,
    files: [await guest.upload(extra, '凭证', receipt)],
    note: '补充材料',
  })
  const route = base + '/delete'
  const preview = () => staff.json<ContestDeletion>(route)
  await guest.send(route, undefined, 401)
  await staff.send(admin + '/accounts', { login: 'operator', password: pass })
  const operator = browser()
  await operator.send('/api/auth/login', { login: 'operator', password: pass })
  await operator.send(route, undefined, 403)
  const stale = await preview()
  expect(stale).toMatchObject({ registrations: 1, submissions: 1, receipts: 1, files: 4 })
  await operator.send(route, { token: stale.token }, 403)
  await guest.upload(randomId(), '证书')
  await staff.upload(randomId(), '证书', base)
  const removed = await staff.file(`${base}/documents?batch=${randomId()}`, '旧邀请函.pdf')
  await staff.send(`${base}/documents/${removed.id}/remove`, {})
  await staff.file(`${base}/documents?batch=${randomId()}`, '邀请函.pdf')
  await staff.send(route, { token: stale.token }, 409)
  const closed = { mode: '关闭' }
  await staff.send(base + '/collection', { slug: 'final-link', expenses: closed, awards: closed })
  const current = await preview()
  expect(current).toMatchObject({ files: 8, bytes: 8 * pdf.length })
  const db = open(dir)
  try {
    const backupPath = await backup(db)
    db.db.update(jobs).set({ status: '识别中' }).run()
    await staff.send(route, { token: current.token }, 409)
    db.db.update(jobs).set({ status: '排队' }).run()
    const result = await staff.json(route, { token: current.token })
    expect(result).toMatchObject({ ok: true, pending: 0 })
    await staff.send(route, { token: current.token }, 404)
    await staff.send(base, undefined, 404)
    await guest.send(receipt, undefined, 404)
    await guest.send(publicPath + '/receipts/open', { token: r.token }, 404)
    await guest.send(publicPath + '/s/final-link', undefined, 404)
    for (const slug of [gates.slug, 'final-link'])
      await staff.send(admin + '/contests', { name: '短链冲突', slug }, 409)
    expect(db.sqlite.pragma('foreign_key_check')).toEqual([])
    for (const table of ['changes', 'ocr_jobs', 'submissions', 'receipts'])
      expect(db.sqlite.prepare('SELECT * FROM ' + table).all()).toEqual([])
    expect(db.sqlite.prepare('SELECT id FROM files WHERE source = ?').all(contest)).toEqual([])
    expect(readdirSync(join(dir, 'uploads'))).toEqual([keepFile.id])
    expect(readFileSync(filePath(db, keepFile.id))).toEqual(pdf)
    expect(readFileSync(backupPath).length).toBeGreaterThan(0)
    expect((await lineup(keep)).registrations).toMatchObject([{ team: team.id, name: '测试队' }])
    expect((await staff.json<TeamDirectory>(admin + '/teams')).teams).toHaveLength(1)
  } finally {
    db.sqlite.close()
  }
})

it('restores staged originals on rollback and finishes interrupted file cleanup on restart', async () => {
  const { base } = await fixture()
  const incoming = [
    await staff.upload(randomId(), '证书', base),
    await staff.upload(randomId(), '凭证', base),
  ]
  const paths = incoming.map((file) => filePath({ dir }, file.id)).sort()
  const route = base + '/delete'
  const plan = await staff.json<ContestDeletion>(route)
  writeFileSync(paths[1] + '.deleting', pdf)
  await staff.send(route, plan, 409)
  await staff.send(base)
  for (const path of paths) expect(readFileSync(path)).toEqual(pdf)
  renameSync(paths[0], paths[0] + '.deleting')
  writeFileSync(filePath({ dir }, 'a'.repeat(64)) + '.deleting', pdf)
  const db = open(dir)
  try {
    expect(readdirSync(join(dir, 'uploads')).sort()).toEqual(incoming.map((file) => file.id).sort())
    expect(db.sqlite.prepare('SELECT count(*) AS total FROM files').get()).toEqual({ total: 2 })
  } finally {
    db.sqlite.close()
  }
  await staff.send(route, plan)
  expect(readdirSync(join(dir, 'uploads'))).toEqual([])
})

it('limits storage deletion to selected current files, preserving receipts, exports and restorable backups', async () => {
  const { a, registration, base, contest } = await fixture()
  const guest = browser()
  const storage = admin + '/storage'
  const list = () => staff.json<StorageReport>(storage)
  const remove = storage + '/delete'
  await guest.send(storage, undefined, 401)
  await staff.send(admin + '/accounts', { login: 'reviewer', password: pass })
  const reviewer = browser()
  await reviewer.send('/api/auth/login', { login: 'reviewer', password: pass })
  await reviewer.send(storage, undefined, 403)
  await reviewer.send(remove, { keys: [] }, 403)
  await staff.send(remove, { keys: ['../field.key'] }, 400)
  const batch = randomId()
  const invoice = await guest.upload(batch, '发票')
  const stale = (await list()).files[0]
  expect(stale).toMatchObject({ kind: '临时附件', contest, bytes: pdf.length })
  const proof = await guest.upload(batch, '凭证', entry, Buffer.from('%PDF-payment'))
  recognize.mockResolvedValueOnce({ invoices: [ticket], missed: [] })
  const r = await guest.submitExpense({
    registration,
    submitter: a,
    owner: a,
    batch,
    category: '铁路交通费',
    cents: 25550,
    files: [invoice, proof],
  })
  await staff.send(`${admin}/items/${r.id}/review`, { version: 1, status: '已确认', approved: 25550 })
  const doc = await staff.file(`${base}/documents?batch=${randomId()}`, '邀请函.pdf')
  const temp = await guest.upload(randomId(), '证书')
  const db = open(dir)
  try {
    await backup(db)
    const inventory = await list()
    expect(inventory.total).toBeGreaterThanOrEqual(inventory.available)
    expect(inventory.database).toBeGreaterThan(0)
    expect(inventory.files).toHaveLength(5)
    const key = (kind: string) => inventory.files.find((file) => file.kind === kind)!.key
    await staff.send(remove, { keys: [key('临时附件'), stale.key] }, 409)
    expect((await list()).files).toHaveLength(5)
    const keys = [key('临时附件'), key('发票'), key('比赛附件'), key('备份')]
    const result = await staff.json(remove, { keys: [...keys, keys[0]] })
    expect(result).toMatchObject({ deleted: 4, failed: [], bytes: pdf.length * 3 + inventory.backups })
    expect(readdirSync(join(dir, 'uploads'))).toEqual([proof.id])
    expect(readdirSync(join(dir, 'backups'))).toHaveLength(0)
    await staff.send(remove, { keys }, 409)
    expect((await list()).files.map((file) => file.kind)).toEqual(['凭证'])
    await staff.send(`${admin}/files/${doc.id}`, undefined, 404)
    await guest.send(`${publicPath}/files/${temp.id}`, undefined, 404)
    const missing = await guest.send(
      entry + '/check',
      {
        batch: randomId(),
        registration,
        owner: a,
        submitter: a,
        files: [{ ...temp, kind: '凭证' }],
      },
      409,
    )
    expect(missing.body).toContain('请移除后重新上传')
    await guest.send(`${publicPath}/files/${invoice.id}`, undefined, 410)
    await guest.send(`${publicPath}/files/${proof.id}`)
    const receipt = await guest.json<History>(`${publicPath}/receipts/${r.receipt}`)
    expect(receipt.items[0]).toMatchObject({
      status: '已确认',
      files: [
        { deleted: true },
        { id: proof.id, kind: '凭证', name: expect.stringContaining('_付款截图01.pdf') },
      ],
    })
    const job = (await itemDetails(r.id)).jobs[0]
    await staff.send(`${admin}/ocr/${job.id}/preview`, undefined, 410)
    await staff.send(`${admin}/ocr/${job.id}`, {}, 410)
    const zip = new AdmZip((await staff.send(base + '/exports/expenses')).rawPayload)
    expect(zip.getEntries().some((file) => file.entryName.endsWith('_原件已清理.txt'))).toBe(true)
    const saved = await backup(db)
    await app.close()
    await restore(db, saved)
    const restored = open(dir)
    try {
      expect(readFileSync(filePath(restored, proof.id))).toEqual(Buffer.from('%PDF-payment'))
      expect(restored.db.select().from(jobs).get()!.original[0].cents).toBe(25550)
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
