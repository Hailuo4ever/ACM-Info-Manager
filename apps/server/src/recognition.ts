import { eq, and, inArray, isNull, sql } from 'drizzle-orm'
import type { Recognize } from '@club/recognition'
import { isDeepStrictEqual } from 'node:util'
import {
  compareAmounts,
  expenseCategory,
  invoice,
  invoicePreview,
  invoiceResult,
  z,
  type Item,
  type Job,
  type Invoice,
  type MaterialCheck,
} from '@club/shared'
import { invoiceReading, type Upload } from './attachments.ts'
import { jobs, files, items, type UploadReading } from './schema.ts'
import { competition } from './contests.ts'
import { param, path, check, required, type Store, type App } from './core.ts'
import { paymentDetails } from './payment.ts'

const normalize = (value: string) => value.normalize('NFKC').replace(/\s/g, '').toUpperCase()
const identifier = (v: Pick<Invoice, 'number' | 'code'>) =>
  v.number && `${normalize(v.code)}-${normalize(v.number)}`
const reviewable = (status: string) => status === '待核对' || status === '需补件'
type Expense = Pick<Item, 'snapshot' | 'owner' | 'category'>

function reviewBill(
  bill: Invoice,
  item: Expense | undefined,
  school: string,
  tax: string,
  duplicates: string[],
) {
  const issues = new Set([...duplicates, ...(bill.warnings ?? [])])
  if (bill.uncertain || !bill.number || bill.cents === null) issues.add('需人工核对')
  if (
    bill.cents !== null &&
    bill.netCents != null &&
    bill.taxCents != null &&
    bill.netCents + bill.taxCents !== bill.cents
  )
    issues.add('不含税金额与税额之和不等于价税合计')
  if (bill.operation && /退|红|改签/.test(bill.operation)) issues.add(`${bill.operation}票据，请核对金额方向`)
  if ((bill.cents ?? 0) < 0 || bill.refundCents) issues.add('涉及负数或退款')
  if (school && normalize(school) !== normalize(bill.buyer))
    issues.add(bill.buyer ? '抬头不符' : '未识别抬头')
  if (tax && normalize(tax) !== normalize(bill.buyerTax))
    issues.add(bill.buyerTax ? '税号不符' : '未识别税号')
  if (item && bill.passenger) {
    const passenger = normalize(bill.passenger)
    const matches = item.snapshot.names.filter((name) => normalize(name) === passenger)
    if (!matches.length && item.snapshot.team) issues.add('旅客不在提交时的队伍名单中')
    if (matches.length > 1) issues.add('队内旅客同名，请核对归属')
    if (item.owner && normalize(item.snapshot.owner) !== passenger) issues.add('旅客与费用归属人不符')
  }
  const excluded = issues.size > 0
  if (
    item?.category &&
    bill.suggestedCategory &&
    bill.suggestedCategory !== '其他费用' &&
    expenseCategory(bill.suggestedCategory) !== expenseCategory(item.category)
  )
    issues.add(`类别可能不符，建议${expenseCategory(bill.suggestedCategory)}`)
  return { issues: [...issues], excluded }
}

function needsReading(file: Upload): file is Upload & { kind: MaterialCheck['kind'] } {
  return file.kind === '发票' || (file.kind === '凭证' && file.mime.startsWith('image/'))
}

// Cross-contest duplicate checks need only matching identifiers. Fetch full OCR data for the selected records below.
function submittedTokens(s: Store, wanted: Set<string>) {
  const matches = new Map<string, string[]>()
  if (!wanted.size) return matches
  function add(token: string, item: string) {
    if (!wanted.has(token)) return
    const entries = matches.get(token)
    if (entries) entries.push(item)
    else matches.set(token, [item])
  }
  const submitted = s.sqlite.prepare<
    [],
    { item: string; digest: string; code: string; number: string; position: number | null }
  >(`
    SELECT j.item, f.digest, bill.key AS position, coalesce(bill.value ->> 'code', '') AS code,
           coalesce(bill.value ->> 'number', '') AS number
    FROM ocr_jobs j JOIN files f ON f.id = j.file JOIN submissions i ON i.id = j.item
    LEFT JOIN json_each(coalesce(j.corrected, j.original)) bill
    WHERE i.status <> '已作废'
  `)
  for (const row of submitted.iterate()) {
    if (!row.position) add(row.digest, row.item)
    add(identifier(row), row.item)
  }
  return matches
}

function duplicateTokens(s: Store, list: Upload[]) {
  const seen = new Set<string>()
  const duplicates = new Set<string>()
  for (const file of list) {
    if (file.kind !== '发票') continue
    const reading = file.recognition
    const numbers = reading && 'invoices' in reading ? reading.invoices.map(identifier) : []
    for (const token of [file.digest, ...numbers]) {
      if (!token) continue
      if (seen.has(token)) duplicates.add(token)
      seen.add(token)
    }
  }
  if (list.some((file) => needsReading(file) && !file.recognition)) return duplicates
  for (const token of submittedTokens(s, seen).keys()) duplicates.add(token)
  return duplicates
}

function supplementChecks(s: Store, item: Item, list: Upload[], checks: MaterialCheck[]) {
  const kinds = new Map(item.files.map((file) => [file.id, file.kind]))
  const original = s.db
    .select({ id: files.id, digest: files.digest, mime: files.mime, recognition: files.recognition })
    .from(files)
    .where(eq(files.item, item.id))
    .all()
  const invoices = new Set(original.filter((f) => kinds.get(f.id) === '发票').map((f) => f.digest))
  const proofs = new Set(original.filter((f) => kinds.get(f.id) === '凭证').map((f) => f.digest))
  for (const file of list) {
    if (file.kind !== '发票' && file.kind !== '凭证') continue
    if (!(file.kind === '发票' ? proofs : invoices).has(file.digest)) continue
    let check = checks.find((c) => c.id === file.id)
    if (!check) {
      check = { id: file.id, kind: file.kind, cents: null, issues: [] }
      checks.push(check)
    }
    check.issues.push('与原组的' + (file.kind === '发票' ? '付款截图' : '发票') + '相同，请核对分类')
  }
  const invoice = checks.find((c) => c.kind === '发票')
  if (invoice) {
    const prior = s.db.select().from(jobs).where(eq(jobs.item, item.id)).all()
    const bills = prior.flatMap((job) => job.corrected ?? job.original)
    const incomplete = prior.some((job) => !job.corrected && job.status !== '已识别')
    invoice.priorCents =
      incomplete || bills.some((bill) => bill.cents === null)
        ? null
        : bills.reduce((total, bill) => total + bill.cents!, 0)
  }
  const payment = checks.find((c) => c.kind === '凭证')
  if (payment) {
    const amounts = original
      .filter((f) => kinds.get(f.id) === '凭证' && f.mime.startsWith('image/'))
      .map((f) => (f.recognition && 'payment' in f.recognition ? f.recognition.payment?.cents : undefined))
    payment.priorCents = amounts.some((value) => value == null)
      ? null
      : amounts.reduce<number>((sum, value) => sum + value!, 0)
  }
}

const duplicateIssue = '疑似重票，请核对是否重复提交'

export function checkUploads(s: Store, list: Upload[], expense: Expense | Item): MaterialCheck[] {
  const school = s.setting('school') || ''
  const tax = s.setting('tax') || ''
  const proofs = new Set(list.filter((f) => f.kind === '凭证').map((f) => f.digest))
  const duplicates = duplicateTokens(s, list)
  const checks: MaterialCheck[] = []
  for (const file of list.filter(needsReading)) {
    const { id, kind, digest, recognition } = file
    const result: MaterialCheck = { id, kind, cents: null, issues: [] }
    checks.push(result)
    if (!recognition) {
      result.pending = true
      continue
    }
    if (kind === '发票' && proofs.has(digest)) result.issues.push('发票与付款截图文件相同，请核对付款截图')
    if (kind === '发票' && duplicates.has(digest)) result.issues.push(duplicateIssue)
    if ('error' in recognition) {
      result.failed = true
      result.issues.push(recognition.error)
      continue
    }
    const { invoices, payment } = recognition
    if (kind === '凭证') {
      if (payment) result.cents = payment.cents
      else result.issues.push(invoices.length ? '这份付款截图像是发票，请核对分类' : '未能识别实付金额')
      continue
    }
    const { error } = invoiceReading(recognition)
    if (error) result.issues.push(error)
    if (invoices.some((bill) => duplicates.has(identifier(bill)))) result.issues.push(duplicateIssue)
    for (const bill of invoices) {
      const { issues } = reviewBill(bill, expense, school, tax, [])
      if (!bill.number) result.issues.push('未识别发票号码')
      if (bill.cents === null) result.issues.push('未识别发票金额')
      result.issues.push(...issues)
    }
    if (!error && invoices.every((bill) => bill.cents !== null))
      result.cents = invoices.reduce((total, bill) => total + bill.cents!, 0)
    result.issues = [...new Set(result.issues)]
    if (result.issues.length > 1) result.issues = result.issues.filter((issue) => issue !== '需人工核对')
  }
  if ('id' in expense && list.length) supplementChecks(s, expense, list, checks)
  return checks
}

export function requireExplanation(
  s: Store,
  list: Upload[],
  expense: (Expense & { cents: number }) | Item,
  note: string,
  reported?: boolean,
) {
  const checks = checkUploads(s, list, expense)
  check(!checks.some((file) => file.pending), '请等待材料识别完成后再提交', 409)
  const issues = compareAmounts(checks, expense.cents).issues
  for (const result of checks) {
    if (result.issues.length) {
      const file = list.find((file) => file.id === result.id)!
      issues.push(`${file.name} · ${result.issues.join('、')}`)
    }
  }
  if (reported) issues.push('队员反馈识别有误')
  // Independent draft previews cannot see repeat invoices in another group of the same submission.
  check(
    !issues.length || note.trim(),
    checks.some((file) => file.issues.includes(duplicateIssue))
      ? `${duplicateIssue}。确认无误后请填写补充说明`
      : '请填写补充说明，说明识别差异和实际情况',
    400,
  )
  return issues.length ? issues : undefined
}

export function inspect(s: Store, records: Item[]): Job[] {
  if (!records.length) return []
  const school = s.setting('school') || '',
    tax = s.setting('tax') || ''
  const submissions = new Map(records.map((v) => [v.id, v]))
  const ids = [...submissions.keys()]
  const rows = s.db
    .select()
    .from(jobs)
    .where(inArray(jobs.item, ids))
    .orderBy(sql`${jobs}.rowid`)
    .all()
  const hashes = new Map(
    s.db
      .select({ id: files.id, digest: files.digest })
      .from(files)
      .where(inArray(files.item, ids))
      .all()
      .map((f) => [f.id, f.digest]),
  )
  const proofs = new Set(
    records.flatMap((item) =>
      item.files.filter((file) => file.kind === '凭证').map((file) => `${item.id}/${hashes.get(file.id)}`),
    ),
  )
  const tokens = new Set<string>()
  for (const row of rows) {
    tokens.add(hashes.get(row.file)!)
    for (const bill of row.corrected ?? row.original) {
      const number = identifier(bill)
      if (number) tokens.add(number)
    }
  }
  const index = submittedTokens(s, tokens)
  function duplicates(token: string | undefined): string[] {
    const matches = token && index.get(token)
    if (!matches || matches.length < 2) return []
    return [`疑似重票 · 材料组 ${[...new Set(matches)].map((id) => '#' + id).join('、')}`]
  }
  return rows.map(({ retry: _retry, ...row }) => {
    const hash = hashes.get(row.file)
    const common = duplicates(hash)
    if (proofs.has(`${row.item}/${hash}`)) common.push('发票与付款截图文件相同，请核对付款截图')
    const checks = (row.corrected ?? row.original).map((bill) =>
      reviewBill(bill, submissions.get(row.item), school, tax, [...common, ...duplicates(identifier(bill))]),
    )
    return { ...row, checks, issues: [...new Set([...common, ...checks.flatMap((v) => v.issues)])] }
  })
}

type Task = typeof jobs.$inferSelect

// A batch job can spend time in the queue and in the recognition worker.
// If its owner has finished review in either interval, restore its prior status.
function cancelIfLocked(s: Store, job: Task) {
  if (!job.retry) return false
  const row = required(s.db.select().from(items).where(eq(items.id, job.item)).get())
  const current = required(s.db.select().from(jobs).where(eq(jobs.id, job.id)).get())
  if (reviewable(row.status) && !current.corrected) return false
  s.db
    .update(jobs)
    .set({ ...job.retry, retry: null })
    .where(eq(jobs.id, job.id))
    .run()
  return true
}

async function readUpload(file: Upload, read: Recognize): Promise<UploadReading> {
  try {
    const image = file.mime.startsWith('image/')
    const raw = await read({ fileId: file.id, mode: image ? 'payment' : 'invoice', priority: 'upload' })
    // Only the sanitized invoice fields and the payment summary belong in storage.
    const result = invoiceResult.parse(raw)
    const payment =
      image && !result.invoices.length
        ? paymentDetails(invoicePreview.parse(raw).pages.flatMap((page) => page.rows))
        : null
    return { ...result, payment }
  } catch (error) {
    return { error: error instanceof TypeError ? '识别暂不可用' : '未能读取文件，请核对原件' }
  }
}

export function uploadScanner(app: App, s: Store, read: Recognize) {
  const active = s.readingUploads
  const pending = new Set<Promise<void>>()
  app.addHook('onClose', async () => {
    await Promise.allSettled(pending)
  })
  return function scan(list: Upload[], retry = false) {
    for (const file of list) {
      if (!needsReading(file) || active.has(file.id)) continue
      const staged = and(eq(files.id, file.id), isNull(files.item))
      if (file.recognition) {
        if (!retry || !('error' in file.recognition)) continue
        s.db.update(files).set({ recognition: null }).where(staged).run()
        file.recognition = null
      }
      active.add(file.id)
      const task = readUpload(file, read)
        .then((recognition) => {
          s.db.update(files).set({ recognition }).where(staged).run()
        })
        .catch((error) => console.error(error.message))
        .finally(() => {
          active.delete(file.id)
          pending.delete(task)
        })
      pending.add(task)
    }
  }
}

export async function runNext(s: Store, read: Recognize) {
  const { db } = s
  const job = db
    .select()
    .from(jobs)
    .where(eq(jobs.status, '排队'))
    .orderBy(jobs.tries, sql`${jobs}.rowid`)
    .get()
  if (!job || cancelIfLocked(s, job)) return
  const tries = job.tries + 1
  if (
    !db
      .update(jobs)
      .set({ status: '识别中', tries })
      .where(and(eq(jobs.id, job.id), eq(jobs.status, '排队')))
      .run().changes
  )
    return
  try {
    const result = invoiceResult.parse(
      await read({ fileId: job.file, mode: 'invoice', priority: 'background' }),
    )
    const { invoices, missed } = result
    if (cancelIfLocked(s, job)) return
    if (
      job.original.length &&
      (!invoices.length || (missed.length && invoices.length < job.original.length))
    ) {
      db.update(jobs)
        .set({ status: '识别失败', error: '重识别未能读全，已保留原结果', retry: null })
        .where(eq(jobs.id, job.id))
        .run()
      return
    }
    db.update(jobs)
      .set({ ...invoiceReading(result), retry: null })
      .where(eq(jobs.id, job.id))
      .run()
  } catch (error) {
    if (cancelIfLocked(s, job)) return
    db.update(jobs)
      .set({
        status: tries < 3 ? '排队' : '识别失败',
        retry: tries < 3 ? job.retry : null,
        error:
          (error instanceof TypeError ? '识别暂不可用' : '请人工核对或重试') +
          (job.original.length ? '，已保留原结果' : ''),
      })
      .where(eq(jobs.id, job.id))
      .run()
  }
}
export function recognitionRoutes(app: App, s: Store, enabled: boolean, read: Recognize) {
  const { db } = s
  // Concurrent previews of the same attachment share a single read. Mark it busy until it finishes.
  const previews = new Map<string, Promise<unknown>>()
  function preview(fileId: string, mode: 'preview' | 'payment') {
    const pending = previews.get(fileId)
    if (pending) return pending
    s.readingUploads.add(fileId)
    const request = read({ fileId, mode, priority: 'interactive' }).finally(() => {
      previews.delete(fileId)
      s.readingUploads.delete(fileId)
    })
    previews.set(fileId, request)
    return request
  }
  if (enabled) {
    db.update(jobs).set({ status: '排队' }).where(eq(jobs.status, '识别中')).run()
    let pending: Promise<void> | undefined
    const timer = setInterval(() => {
      if (!pending)
        pending = runNext(s, read)
          .catch((e) => console.error(e.message))
          .finally(() => {
            pending = undefined
          })
    }, 1800)
    app.addHook('onClose', async () => {
      clearInterval(timer)
      await pending
    })
  }
  // Read legacy attachments on demand without changing reviewed records or queue state.
  app.get('/api/admin/ocr/:id/preview', async (req, res) => {
    const job = required(
      db
        .select({ file: jobs.file, kind: files.kind })
        .from(jobs)
        .innerJoin(files, eq(files.id, jobs.file))
        .where(eq(jobs.id, param(req)))
        .get(),
    )
    check(job.kind !== '已清理', '原件已清理', 410)
    res.header('Cache-Control', 'no-store')
    try {
      return invoicePreview.parse(await preview(job.file, 'preview'))
    } catch {
      return res.code(503).send({ message: '暂时无法读取原件中的补充信息' })
    }
  })
  app.get('/api/admin/files/:id/payment', async (req, res) => {
    const file = required(
      db
        .select()
        .from(files)
        .where(eq(files.id, path(req).id))
        .get(),
    )
    check(file.item && file.kind === '凭证' && file.mime.startsWith('image/'), '请选择已提交的付款截图', 400)
    if (file.recognition && 'payment' in file.recognition && file.recognition.payment)
      return { payment: file.recognition.payment }
    try {
      const { invoices, pages } = invoicePreview.parse(await preview(file.id, 'payment'))
      return { payment: invoices.length ? null : paymentDetails(pages.flatMap((page) => page.rows)) }
    } catch {
      return res.code(503).send({ message: '暂时无法识别支付截图' })
    }
  })
  app.post('/api/admin/contests/:id/ocr/retry', async (req) =>
    db.transaction(() => {
      const contest = competition(s, path(req).id)
      const rows = db
        .select({ job: jobs, status: items.status, kind: files.kind })
        .from(jobs)
        .innerJoin(items, eq(items.id, jobs.item))
        .innerJoin(files, eq(files.id, jobs.file))
        .where(and(eq(items.contest, contest.id), eq(items.type, 'expenses')))
        .all()
      const ids: string[] = []
      for (const { job, status, kind } of rows) {
        if (
          kind === '已清理' ||
          !reviewable(status) ||
          job.corrected ||
          ['排队', '识别中'].includes(job.status)
        )
          continue
        const retry = { status: job.status, error: job.error, tries: job.tries }
        db.update(jobs).set({ status: '排队', tries: 0, error: '', retry }).where(eq(jobs.id, job.id)).run()
        ids.push(job.id)
      }
      const skipped = rows.length - ids.length
      s.log(req.user, `比赛 #${contest.id} 批量重识别 ${ids.length} 份，跳过 ${skipped} 份`)
      return { queued: ids.length, skipped, ids }
    }),
  )
  app.post('/api/admin/ocr/:id', async (req) => {
    const job = required(
      db
        .select()
        .from(jobs)
        .where(eq(jobs.id, param(req)))
        .get(),
    )
    const row = required(db.select().from(items).where(eq(items.id, job.item)).get())
    check(row.status !== '已作废', '记录已锁定', 409)
    const { corrected, previous } = z
      .object({
        corrected: z
          .array(invoice.omit({ evidence: true, warnings: true }))
          .min(1)
          .optional(),
        previous: z.array(invoice).nullable().optional(),
      })
      .parse(req.body)
    if (corrected) {
      check(
        previous === undefined || isDeepStrictEqual(previous, job.corrected),
        '发票已被其他管理员修正，请刷新并重新核对',
        409,
      )
      db.update(jobs).set({ corrected }).where(eq(jobs.id, job.id)).run()
    } else {
      check(!row.data.files.find((file) => file.id === job.file)?.deleted, '原件已清理', 410)
      check(!['识别中', '排队'].includes(job.status), '任务已在队列中', 409)
      db.update(jobs).set({ status: '排队', tries: 0, error: '' }).where(eq(jobs.id, job.id)).run()
    }
    s.log(req.user, `${corrected ? '修正识别结果' : '重新识别'} #${job.id}`)
    return { ok: true }
  })
}
