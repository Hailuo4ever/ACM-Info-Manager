import { and, eq, isNull, lt } from 'drizzle-orm'
import { createReadStream, writeFileSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyRequest } from 'fastify'
import {
  attachment,
  id as batchId,
  localTime,
  randomId,
  z,
  type Kind,
  type Material,
  type InvoiceResult,
} from '@club/shared'
import { check, required, digest, path, type Store, type App } from './core.ts'
import { uploadName } from './filenames.ts'
import { contests, files, items, jobs } from './schema.ts'
import { authorize } from './receipts.ts'

export const filePath = (s: Pick<Store, 'dir'>, id: string) => join(s.dir, 'uploads', id)
export function contestDocuments(s: Store, contest: string) {
  return s.db.select({ id: files.id, name: files.name }).from(files).where(eq(files.contest, contest)).all()
}
function checkContest(s: Store, id: string) {
  required(s.db.select({ id: contests.id }).from(contests).where(eq(contests.id, id)).get())
}
export function verifyKinds(type: Kind, list: Material[]) {
  check(
    list.every((f) => (type === 'awards' ? f.kind === '证书' : f.kind !== '证书')),
    '附件分类错误',
    400,
  )
}
export type Upload = typeof files.$inferSelect & { kind: Material['kind'] }

export function stagedFiles(s: Store, scope: string, batch: string, list: Material[]): Upload[] {
  check(new Set(list.map((part) => part.id)).size === list.length, '请勿重复添加同一附件', 409)
  return list.map((part) => {
    const f = s.db.select().from(files).where(eq(files.id, part.id)).get()
    check(f, `附件「${part.name}」已过期或已清理，请移除后重新上传`, 409)
    check(
      f.scope === scope && f.batch === batch && f.name === part.name && !f.item && !f.contest && !f.kind,
      '附件与本次提交不匹配',
      409,
    )
    return { ...f, kind: part.kind }
  })
}

export function invoiceReading({ invoices, missed, ignored }: InvoiceResult) {
  const error = missed.length ? `第 ${missed.join('、')} 页需复核` : !invoices.length ? '未识别发票' : ''
  const status = error || invoices.some((i) => !i.number || i.cents === null) ? '部分识别' : '已识别'
  return { status, original: invoices, error, ignored }
}

export function attach(s: Store, list: Upload[], item: string) {
  for (const { id, kind, recognition } of list) {
    const reading = recognition && 'invoices' in recognition ? recognition : null
    s.db
      .update(files)
      .set({ item, kind, recognition: kind === '凭证' && reading?.payment ? reading : null })
      .where(eq(files.id, id))
      .run()
    if (kind !== '发票') continue
    const result = reading
      ? { ...invoiceReading(reading), tries: 1 }
      : { status: '排队', tries: 0, error: '', original: [] }
    s.db
      .insert(jobs)
      .values({ file: id, item, ...result })
      .run()
  }
}

export function clearTemporary(s: Store) {
  const stale = s.db
    .select({ id: files.id })
    .from(files)
    .where(
      and(isNull(files.item), isNull(files.contest), lt(files.created, localTime(Date.now() - 86400000))),
    )
    .all()
  for (const f of stale) {
    if (s.readingUploads.has(f.id)) continue
    const p = filePath(s, f.id)
    if (existsSync(p)) unlinkSync(p)
    s.db.delete(files).where(eq(files.id, f.id)).run()
  }
}

export async function upload(s: Store, req: FastifyRequest, scope: string, source: string, document = false) {
  const { batch, kind } = z
    .object({ batch: batchId, kind: attachment.shape.kind.optional() })
    .parse(req.query)
  const file = required(await req.file()),
    content = await file.toBuffer()
  // The contest or the last submission on a receipt may disappear during upload.
  const contest = document ? source : undefined
  checkContest(s, source)
  if (scope.startsWith('r/')) authorize(s, req, scope.slice(2))
  const filename = file.filename.trim()
  const formats: [string, string, RegExp][] = [
    ['255044462d', 'application/pdf', /\.pdf$/i],
    ['89504e470d0a1a0a', 'image/png', /\.png$/i],
    ['ffd8ff', 'image/jpeg', /\.jpe?g$/i],
  ]
  if (contest)
    formats.push(
      ['504b0304', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', /\.docx$/i],
      ['504b0304', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', /\.xlsx$/i],
    )
  const match = formats.find(
    ([magic, , ext]) => content.subarray(0, 8).toString('hex').startsWith(magic) && ext.test(filename),
  )
  check(match, contest ? '请上传 PDF、JPG、PNG、DOCX 或 XLSX' : '请上传有效的 PDF、JPG 或 PNG', 400)
  const hash = digest(content)
  if (contest) {
    const existing = s.db
      .select()
      .from(files)
      .where(and(eq(files.contest, contest), eq(files.digest, hash)))
      .get()
    if (existing) return { id: existing.id, name: existing.name }
  }
  const id = randomId()
  const name = uploadName(id, filename, contest, kind)
  writeFileSync(filePath(s, id), content, { flag: 'wx' })
  try {
    s.db
      .insert(files)
      .values({
        scope,
        source,
        batch,
        id,
        name,
        digest: hash,
        contest,
        created: localTime(),
        kind: contest ? '比赛附件' : '',
        mime: match[1],
      })
      .run()
  } catch (error) {
    unlinkSync(filePath(s, id))
    throw error
  }
  return { id, name }
}

export function fileRoutes(app: App, s: Store) {
  const { db } = s
  const documents = '/api/admin/contests/:id/documents'
  app.post(documents, async (req) => {
    const contest = path(req).id
    const file = await upload(s, req, `a/contest/${contest}`, contest, true)
    s.log(req.user, `上传比赛 #${contest} 附件`)
    return file
  })
  app.post(documents + '/:file/remove', async (req) =>
    db.transaction(() => {
      const contest = path(req).id
      checkContest(s, contest)
      const result = db
        .update(files)
        .set({ contest: null, kind: '已移除', created: localTime() })
        .where(and(eq(files.id, path(req).file), eq(files.contest, contest)))
        .run()
      check(result.changes, '比赛附件不存在', 404)
      s.log(req.user, `移除比赛 #${contest} 附件`)
      return { ok: true }
    }),
  )
  for (const access of ['public', 'admin'])
    app.get(`/api/${access}/files/:id`, async (req, res) => {
      const f = required(
        db
          .select()
          .from(files)
          .where(eq(files.id, path(req).id))
          .get(),
      )
      check(f.kind !== '已移除', '附件已移除', 404)
      if (access === 'public') {
        if (f.item)
          authorize(s, req, required(db.select().from(items).where(eq(items.id, f.item)).get()?.receipt))
        else check(f.batch === (req.query as { batch: string }).batch && !f.scope.startsWith('a/'))
      }
      check(f.kind !== '已清理', '原件已清理', 410)
      const download = (req.query as { download?: string }).download === '1' || /\.(docx|xlsx)$/i.test(f.name)
      return res
        .type(f.mime)
        .header('X-Content-Type-Options', 'nosniff')
        .header(
          'Content-Disposition',
          `${download ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(f.name)}`,
        )
        .send(createReadStream(filePath(s, f.id)))
    })
}
