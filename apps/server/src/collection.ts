import { and, eq, desc, inArray, sql } from 'drizzle-orm'
import type { FastifyRequest, FastifyReply } from 'fastify'
import {
  request,
  awardInfo,
  attachment,
  localTime,
  state,
  types,
  id,
  positiveInt,
  z,
  text,
  label,
  type Contest,
  type Kind,
  memberIds,
  type Registration,
  type Entry,
} from '@club/shared'
import { check, param, path, required, type App, type Store } from './core.ts'
import { items, people, receipts, registrations, changes, contests, unpack } from './schema.ts'
import { reviseMaterial, saveMaterialNames } from './materials.ts'
import { competition } from './contests.ts'
import { allRegistrations } from './registrations.ts'
import { authorize, hasReceipt, receiptForSubmitter, remember } from './receipts.ts'
import { upload, attach, stagedFiles, verifyKinds } from './attachments.ts'
import type { Recognize } from '@club/recognition'
import { checkUploads, requireExplanation, uploadScanner } from './recognition.ts'

export function records(s: Store, type: Kind, contest?: string, confirmed = false) {
  return s.db
    .select()
    .from(items)
    .where(
      and(
        eq(items.type, type),
        contest ? eq(items.contest, contest) : undefined,
        confirmed ? eq(items.status, '已确认') : undefined,
      ),
    )
    .orderBy(desc(sql`${items}.rowid`))
    .all()
    .map(unpack)
}
function validateOwner(type: Kind, t: Registration, owner: string | null, teacher: string | null) {
  if (t.kind === 'individual' && teacher === null) check(owner === t.member, '个人赛材料须归属该参赛人', 400)
  check(owner === null || memberIds(t).includes(owner), '请核对费用或证书归属人', 400)
  check(
    teacher === null || (type === 'awards' && owner === null && t.teachers.includes(teacher)),
    '请选择对应的指导老师',
    400,
  )
}
function snapshot(
  s: Store,
  t: Registration,
  submitter: string | null,
  owner: string | null,
  teacher: string | null,
) {
  const names = new Map(
    s.db
      .select()
      .from(people)
      .where(inArray(people.id, [...memberIds(t), ...t.teachers]))
      .all()
      .map((p) => [p.id, p.data.name]),
  )
  return {
    team: t.kind === 'team' ? t.name : null,
    submitter: submitter ? names.get(submitter)! : '管理员',
    owner: owner || teacher ? names.get((owner || teacher)!)! : '全队',
    people: memberIds(t),
    teachers: t.teachers,
    names: memberIds(t).map((mid) => names.get(mid)!),
  }
}
function markReceived(s: Store, t: Registration, type: Kind, owner: string | null, teacher: string | null) {
  if (type === 'awards' && !teacher)
    s.db.update(registrations).set({ progress: '收集中' }).where(eq(registrations.id, t.id)).run()
  if (type === 'expenses' && owner)
    s.db
      .update(registrations)
      .set({ waived: t.waived.filter((mid) => mid !== owner) })
      .where(eq(registrations.id, t.id))
      .run()
}
export function collectionRoutes(app: App, s: Store, read: Recognize) {
  const { db } = s,
    entry = '/api/public/s/:slug',
    receipt = '/api/public/receipts/:id',
    admin = '/api/admin/contests/:id'
  const getItem = (key: string) => required(db.select().from(items).where(eq(items.id, key)).get())
  const adminScope = (req: FastifyRequest, c: Contest) => `a/${req.user.id}/${c.id}`
  const scan = uploadScanner(app, s, read)
  const bySlug = (req: FastifyRequest) =>
    competition(
      s,
      required(
        db
          .select()
          .from(contests)
          .where(eq(contests.slug, path(req).slug))
          .get(),
      ).id,
    )
  app.get(entry, async (req): Promise<Entry> => {
    const c = bySlug(req)
    const { name, start, location, expenses, awards, categories, prizes, slug } = c
    const history = db
      .select()
      .from(receipts)
      .where(eq(receipts.contest, c.id))
      .all()
      .filter((r) => hasReceipt(req, r))
      .map((r) => r.id)
    const open = [expenses, awards].some((g) => state(g) === '收集中')
    const listed = open ? allRegistrations(s, c.id) : []
    const members = listed.flatMap((r) => (r.kind === 'team' ? r.people : []))
    const names = new Map(
      members.length
        ? db
            .select({ id: people.id, name: sql<string>`${people.data} ->> 'name'` })
            .from(people)
            .where(inArray(people.id, members))
            .all()
            .map((p) => [p.id, p.name])
        : [],
    )
    return {
      name,
      start,
      location,
      expenses,
      awards,
      categories,
      prizes: prizes.filter((p) => p !== '优秀指导教师'),
      slug,
      solo: c.solo,
      history,
      registrations: listed.map((r) =>
        r.kind === 'individual'
          ? { id: r.id, kind: r.kind, member: r.member, name: r.name }
          : {
              id: r.id,
              kind: r.kind,
              name: r.name,
              people: r.people.map((id) => ({ id, name: r.aliases[id] || names.get(id)! })),
            },
      ),
    }
  })
  async function memberUpload(req: FastifyRequest, scope: string, contest: string, expenses: boolean) {
    const { batch, kind } = z.object({ batch: id, kind: attachment.shape.kind.optional() }).parse(req.query)
    if (kind && kind !== '证书') check(expenses, '当前不可上传报销材料', 409)
    const file = await upload(s, req, scope, contest)
    if (kind && kind !== '证书') scan(stagedFiles(s, scope, batch, [{ ...file, kind }]))
    return file
  }
  app.post(entry + '/uploads', async (req) => {
    const c = bySlug(req)
    check(
      [c.expenses, c.awards].some((g) => state(g) === '收集中'),
      '收集已截止',
      409,
    )
    return memberUpload(req, 's/' + c.slug, c.id, state(c.expenses) === '收集中')
  })
  app.post(admin + '/uploads', async (req) => {
    const c = competition(s, path(req).id)
    return upload(s, req, adminScope(req, c), c.id)
  })
  app.post(receipt + '/uploads', async (req) => {
    const r = authorize(s, req, param(req)),
      c = competition(s, r.contest)
    const pending = db
      .select()
      .from(items)
      .where(eq(items.receipt, r.id))
      .all()
      .filter((v) => v.status === '需补件')
    check(pending.length)
    return memberUpload(
      req,
      'r/' + r.id,
      c.id,
      pending.some((v) => v.type === 'expenses'),
    )
  })
  const checkInput = z.object({
    batch: id,
    files: z.array(attachment).min(1),
    retry: z.boolean().default(false),
  })
  app.post(entry + '/check', async (req) => {
    const c = bySlug(req)
    check(state(c.expenses) === '收集中', '收集已截止', 409)
    const input = checkInput
      .extend({
        registration: id,
        submitter: id,
        owner: id.nullable(),
        category: text.default(''),
      })
      .parse(req.body)
    const registration = required(allRegistrations(s, c.id).find((t) => t.id === input.registration))
    check(memberIds(registration).includes(input.submitter), '请核对参赛人姓名', 400)
    validateOwner('expenses', registration, input.owner, null)
    verifyKinds('expenses', input.files)
    const list = stagedFiles(s, 's/' + c.slug, input.batch, input.files)
    scan(list, input.retry)
    return checkUploads(s, list, {
      owner: input.owner,
      category: input.category,
      snapshot: snapshot(s, registration, input.submitter, input.owner, null),
    })
  })
  app.post(receipt + '/check', async (req) => {
    const r = authorize(s, req, param(req))
    const input = checkInput.extend({ item: id, version: positiveInt }).parse(req.body)
    const old = getItem(input.item)
    check(old.receipt === r.id)
    check(
      old.type === 'expenses' && old.status === '需补件' && old.version === input.version,
      '当前不可补件，请刷新回执',
      409,
    )
    verifyKinds('expenses', input.files)
    const list = stagedFiles(s, 'r/' + r.id, input.batch, input.files)
    scan(list, input.retry)
    return checkUploads(s, list, unpack(old))
  })
  for (const type of types) {
    function create(c: Contest, req: FastifyRequest, res: FastifyReply, internal: boolean) {
      const { batch, awardDate, reported, ...input } = request.parse(req.body)
      const scope = internal ? adminScope(req, c) : 's/' + c.slug
      return db.transaction(() => {
        const prior = db.select().from(items).where(eq(items.batch, batch)).get()
        if (prior) {
          check(
            prior.contest === c.id &&
              prior.type === type &&
              (internal ? prior.admin === req.user.id : !!prior.receipt && authorize(s, req, prior.receipt)),
            '该批次已经提交',
            409,
          )
          return { id: prior.id, receipt: prior.receipt }
        }
        check(internal || state(c[type]) === '收集中', '收集已截止', 409)
        const t = required(allRegistrations(s, c.id).find((t) => t.id === input.registration))
        const { owner, submitter, teacher } = input
        check(
          (internal || (submitter && !teacher)) && (!submitter || memberIds(t).includes(submitter)),
          '请核对参赛人姓名',
          400,
        )
        validateOwner(type, t, owner, teacher)
        verifyKinds(type, input.files)
        if (type === 'expenses') {
          check(input.cents > 0 && c.categories.includes(input.category), '请核对申报金额和费用类别', 400)
          check(
            ['发票', '凭证'].every((k) => input.files.some((f) => f.kind === k)),
            '请同时提交发票与凭证',
            400,
          )
        } else input.cents = 0
        const list = stagedFiles(s, scope, batch, input.files)
        const names = snapshot(s, t, submitter, owner, teacher)
        // A file can change categories between upload and submission.
        if (!internal && type === 'expenses') scan(list)
        const uploadIssues =
          !internal && type === 'expenses'
            ? requireExplanation(s, list, { ...input, snapshot: names }, input.note, reported)
            : undefined
        let rid: string | null = null,
          token = ''
        if (!internal && submitter) {
          const receipt = receiptForSubmitter(s, req, t, submitter)
          token = receipt.token
          rid = receipt.id
        }
        const data = {
          ...input,
          ...(type === 'awards' && awardDate ? { award: { date: awardDate, level: '', note: '' } } : {}),
          snapshot: names,
          uploadIssues,
          approved: null,
          additions: [],
          memo: '',
          date: '',
          code: '',
          reason: '',
        }
        const row = db
          .insert(items)
          .values({
            batch,
            contest: c.id,
            receipt: rid,
            admin: internal ? req.user.id : null,
            data,
            type,
            created: localTime(),
            status: '待核对',
            version: 1,
          })
          .returning()
          .get()
        attach(s, list, row.id)
        db.update(items)
          .set({ data: saveMaterialNames(s, c.id, row.id, data) })
          .where(eq(items.id, row.id))
          .run()
        markReceived(s, t, type, owner, teacher)
        if (rid) remember(res, rid, token)
        if (internal) s.log(req.user, `代录材料 #${row.id}`)
        return { id: row.id, receipt: rid, token }
      })
    }
    app.post(`${entry}/${type}`, async (req, res) => create(bySlug(req), req, res, false))
    app.post(`${admin}/${type}`, async (req, res) => create(competition(s, path(req).id), req, res, true))
  }
  app.post(receipt + '/supplement', async (req) => {
    const r = authorize(s, req, param(req))
    const input = z
      .object({
        item: id,
        version: positiveInt,
        batch: id,
        files: z.array(attachment),
        note: text.default(''),
        reported: z.boolean().optional(),
      })
      .parse(req.body)
    return db.transaction(() => {
      const old = getItem(input.item)
      check(old.receipt === r.id)
      check(old.status === '需补件', '当前不可补件', 409)
      check(input.files.length || input.note, '请补充附件或说明', 400)
      verifyKinds(old.type, input.files)
      const list = stagedFiles(s, 'r/' + r.id, input.batch, input.files)
      if (old.type === 'expenses') scan(list)
      const uploadIssues =
        old.type === 'expenses'
          ? requireExplanation(s, list, unpack(old), input.note, input.reported)
          : undefined
      attach(s, list, old.id)
      const data = {
        ...old.data,
        reason: '',
        files: [...old.data.files, ...input.files],
        additions: [
          ...old.data.additions,
          { note: input.note, files: input.files.map((f) => f.id), time: localTime(), uploadIssues },
        ],
      }
      return reviseMaterial(s, old, input.version, `回执 #${r.id}`, data, '待核对', '追加补件')
    })
  })
  app.get('/api/admin/items/:id/history', async (req) =>
    db
      .select({
        id: changes.id,
        actor: changes.actor,
        time: changes.time,
        reason: changes.reason,
        status: changes.status,
        team: sql<string | null>`${changes.before} ->> '$.snapshot.team'`,
        owner: sql<string>`${changes.before} ->> '$.snapshot.owner'`,
        category: sql<string>`${changes.before} ->> 'category'`,
        approved: sql<number | null>`${changes.before} ->> 'approved'`,
      })
      .from(changes)
      .where(eq(changes.item, param(req)))
      .orderBy(desc(sql`${changes}.rowid`))
      .all(),
  )
  app.post('/api/admin/items/:id/award', async (req) => {
    const { version, award } = z.object({ version: positiveInt, award: awardInfo }).parse(req.body)
    return db.transaction(() => {
      const old = getItem(param(req))
      check(old.type === 'awards' && old.status === '已确认', '该证书当前不可编辑', 409)
      s.log(req.user, `修改获奖信息 #${old.id}`)
      return reviseMaterial(
        s,
        old,
        version,
        req.user.login,
        { ...old.data, award },
        old.status,
        '修改获奖信息',
      )
    })
  })
  app.post('/api/admin/items/:id/review', async (req) => {
    const input = z
      .object({
        version: positiveInt,
        status: z.enum(['待核对', '需补件', '已作废', '已确认']),
        approved: z.int().min(0).max(99999999999).optional(),
        reason: text.default(''),
        owner: id.nullable().optional(),
        teacher: id.nullable().optional(),
        registration: id.optional(),
        category: label.optional(),
        memo: text.optional(),
        date: text.optional(),
        award: awardInfo.optional(),
        code: text.optional(),
        batch: id.optional(),
        files: z.array(attachment).default([]),
      })
      .parse(req.body)
    return db.transaction(() => {
      const old = getItem(param(req)),
        c = competition(s, old.contest),
        prev = old.data
      check(old.status !== '已作废', '记录已锁定', 409)
      check(old.status !== '已确认' || ['待核对', '已作废'].includes(input.status), '请先重新核对', 409)
      const { status, version, approved, files, batch, ...fields } = input
      check(!fields.award || old.type === 'awards', '请选择获奖证书', 400)
      const data = {
        ...prev,
        ...fields,
        approved: status === '已确认' && old.type === 'expenses' ? (input.approved ?? prev.cents) : null,
      }
      const reassigned =
        data.registration !== prev.registration || data.owner !== prev.owner || data.teacher !== prev.teacher
      if (status === '需补件') check(old.receipt, '代录材料请由管理员追加附件', 400)
      if (['需补件', '已作废'].includes(status) || reassigned || data.category !== prev.category)
        check(input.reason, '请填写处理原因', 400)
      const target = required(allRegistrations(s, c.id).find((t) => t.id === data.registration))
      if (reassigned) {
        validateOwner(old.type, target, data.owner, data.teacher)
        data.snapshot = {
          ...snapshot(s, target, null, data.owner, data.teacher),
          submitter: prev.snapshot.submitter,
        }
        markReceived(s, target, old.type, data.owner, data.teacher)
      }
      if (files.length) {
        verifyKinds(old.type, files)
        attach(s, stagedFiles(s, adminScope(req, c), required(batch), files), old.id)
        data.files = [...data.files, ...files]
      }
      if (old.type === 'expenses' && data.category !== prev.category)
        check(c.categories.includes(data.category), '类别无效', 400)
      if (old.type === 'awards' && status === '需补件')
        markReceived(s, target, old.type, data.owner, data.teacher)
      s.log(req.user, `材料 #${old.id} · ${status} ${input.reason}`)
      return reviseMaterial(s, old, version, req.user.login, data, status, input.reason)
    })
  })
}
