import { eq, and, isNotNull } from 'drizzle-orm'
import { readFile } from 'node:fs/promises'
import { isDeepStrictEqual } from 'node:util'
import { invoice, invoicePreview, invoiceResult, z, type Item, type Job, type Invoice } from '@club/shared'
import { filePath } from './attachments.ts'
import { jobs, files, items } from './schema.ts'
import { competition } from './contests.ts'
import { param, path, check, required, type Store, type App } from './core.ts'
import { paymentDetails } from './payment.ts'

const normalize = (value: string) => value.normalize('NFKC').replace(/\s/g, '').toUpperCase()
const identifier = (v: Invoice) => v.number && `${normalize(v.code)}-${normalize(v.number)}`
const reviewable = (status: string) => status === '待核对' || status === '需补件'

function reviewBill(
  bill: Invoice,
  item: Item | undefined,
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
    if (!matches.length) issues.add('旅客不在提交时的队伍名单中')
    if (matches.length > 1) issues.add('队内旅客同名，请核对归属')
    if (item.owner && normalize(item.snapshot.owner) !== passenger) issues.add('旅客与费用归属人不符')
  }
  const excluded = issues.size > 0
  if (
    item &&
    bill.suggestedCategory &&
    bill.suggestedCategory !== '其他费用' &&
    bill.suggestedCategory !== item.category
  )
    issues.add(`类别可能不符，建议${bill.suggestedCategory}`)
  return { issues: [...issues], excluded }
}

export function inspect(s: Store, records: Item[]): Job[] {
  const school = s.setting('school') || '',
    tax = s.setting('tax') || ''
  const rows = s.db.select().from(jobs).all()
  const attached = s.db
    .select({ id: files.id, digest: files.digest, kind: files.kind, item: files.item })
    .from(files)
    .where(isNotNull(files.item))
    .all()
  const hashes = new Map(attached.map((f) => [f.id, f.digest]))
  const proofs = new Set(attached.filter((f) => f.kind === '凭证').map((f) => `${f.item}/${f.digest}`))
  const submissions = new Map(records.map((v) => [v.id, v]))
  const index = new Map<string, number[]>()
  for (const row of rows) {
    if (submissions.get(row.item)?.status === '已作废') continue
    for (const token of [hashes.get(row.file), ...(row.corrected ?? row.original).map(identifier)]) {
      if (token) index.set(token, [...(index.get(token) || []), row.item])
    }
  }
  function duplicates(token: string | undefined): string[] {
    const matches = token && index.get(token)
    if (!matches || matches.length < 2) return []
    return [`疑似重票 · 材料组 ${[...new Set(matches)].map((id) => '#' + id).join('、')}`]
  }
  return rows.map(({ retry: _retry, ...row }) => {
    const hash = hashes.get(row.file)
    const common = duplicates(hash)
    if (proofs.has(`${row.item}/${hash}`)) common.push('发票与凭证文件相同，请核对凭证')
    const checks = (row.corrected ?? row.original).map((bill) =>
      reviewBill(bill, submissions.get(row.item), school, tax, [...common, ...duplicates(identifier(bill))]),
    )
    return { ...row, checks, issues: [...new Set([...common, ...checks.flatMap((v) => v.issues)])] }
  })
}

type Task = typeof jobs.$inferSelect

// A batch job can spend time in the queue and in the external Python worker.
// If its owner has finished review in either interval, restore its prior status.
function cancelIfLocked(s: Store, job: Task) {
  if (!job.retry) return false
  const row = required(s.db.select().from(items).where(eq(items.id, job.item)).get())
  const current = required(s.db.select().from(jobs).where(eq(jobs.id, job.id)).get())
  const contest = competition(s, row.contest)
  if (reviewable(row.status) && !current.corrected && !contest.archived && contest.expenses.mode !== '归档')
    return false
  s.db
    .update(jobs)
    .set({ ...job.retry, retry: null })
    .where(eq(jobs.id, job.id))
    .run()
  return true
}

async function readDocument(s: Store, file: string, url: string, preview = false) {
  const res = await fetch(`${url}/recognize${preview ? '?preview=true' : ''}`, {
    method: 'POST',
    body: await readFile(filePath(s, file)),
    signal: AbortSignal.timeout(120000),
  })
  if (!res.ok) throw Error('解析失败，请人工核对')
  return res.json()
}

export async function runNext(s: Store, url: string) {
  const { db } = s
  const job = db.select().from(jobs).where(eq(jobs.status, '排队')).orderBy(jobs.tries, jobs.id).get()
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
    const { invoices, missed, ignored } = invoiceResult.parse(await readDocument(s, job.file, url))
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
    const error = missed.length ? `第 ${missed.join('、')} 页需复核` : !invoices.length ? '未识别发票' : ''
    db.update(jobs)
      .set({
        status: error || invoices.some((i) => !i.number || i.cents === null) ? '部分识别' : '已识别',
        original: invoices,
        error,
        ignored,
        retry: null,
      })
      .where(eq(jobs.id, job.id))
      .run()
  } catch (error) {
    if (cancelIfLocked(s, job)) return
    db.update(jobs)
      .set({
        status: tries < 3 ? '排队' : '识别失败',
        retry: tries < 3 ? job.retry : null,
        error:
          (error instanceof TypeError ? '识别服务暂不可用' : '请人工核对或重试') +
          (job.original.length ? '，已保留原结果' : ''),
      })
      .where(eq(jobs.id, job.id))
      .run()
  }
}
export function recognitionRoutes(app: App, s: Store, enabled: boolean) {
  const { db } = s
  const url = process.env.OCR_URL || 'http://127.0.0.1:8100'
  if (enabled) {
    db.update(jobs).set({ status: '排队' }).where(eq(jobs.status, '识别中')).run()
    let pending: Promise<void> | undefined
    const timer = setInterval(() => {
      if (!pending)
        pending = runNext(s, url)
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
        .select({ file: jobs.file })
        .from(jobs)
        .where(eq(jobs.id, param(req)))
        .get(),
    )
    res.header('Cache-Control', 'no-store')
    try {
      return invoicePreview.parse(await readDocument(s, job.file, url, true))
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
    check(file.item && file.kind === '凭证' && file.mime.startsWith('image/'), '请选择已提交的图片凭证', 400)
    try {
      const { invoices, pages } = invoicePreview.parse(await readDocument(s, file.id, url, true))
      return { payment: invoices.length ? null : paymentDetails(pages.flatMap((page) => page.rows)) }
    } catch {
      return res.code(503).send({ message: '暂时无法识别支付截图' })
    }
  })
  app.post('/api/admin/contests/:id/ocr/retry', async (req) =>
    db.transaction(() => {
      const contest = competition(s, param(req))
      check(!contest.archived && contest.expenses.mode !== '归档', '报销已归档', 409)
      const rows = db
        .select({ job: jobs, status: items.status })
        .from(jobs)
        .innerJoin(items, eq(items.id, jobs.item))
        .where(and(eq(items.contest, contest.id), eq(items.type, 'expenses')))
        .all()
      const ids: number[] = []
      for (const { job, status } of rows) {
        if (!reviewable(status) || job.corrected || ['排队', '识别中'].includes(job.status)) continue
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
    check(row.status !== '已作废' && competition(s, row.contest).expenses.mode !== '归档', '记录已锁定', 409)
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
      check(!['识别中', '排队'].includes(job.status), '任务已在队列中', 409)
      db.update(jobs).set({ status: '排队', tries: 0, error: '' }).where(eq(jobs.id, job.id)).run()
    }
    s.log(req.user, `${corrected ? '修正识别结果' : '重新识别'} #${job.id}`)
    return { ok: true }
  })
}
