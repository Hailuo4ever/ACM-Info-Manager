import { eq, desc } from 'drizzle-orm'
import type { FastifyRequest, FastifyReply } from 'fastify'
import {
  request,
  awardInfo,
  attachment,
  localTime,
  state,
  types,
  id,
  z,
  text,
  label,
  type Contest,
  type RecordData,
  type Item,
  type Kind,
  type Team,
} from '@club/shared'
import { check, param, path, required, type App, type Store } from './core.ts'
import { items, people, receipts, teams, changes, contests, unpack } from './schema.ts'
import { competition, allTeams } from './contests.ts'
import { authorize, hasReceipt, receiptForSubmitter, remember } from './receipts.ts'
import { upload, attach, verifyKinds } from './attachments.ts'

export function allItems(s: Store) {
  return s.db.select().from(items).orderBy(desc(items.id)).all().map(unpack)
}
function validateOwner(type: Kind, t: Team, owner: number | null, teacher: number | null) {
  check(owner === null || t.people.includes(owner), '费用或证书归属必须在本队', 400)
  check(
    teacher === null || (type === 'awards' && owner === null && t.teachers.includes(teacher)),
    '请选择本队指导老师',
    400,
  )
}
function snapshot(s: Store, t: Team, submitter: number | null, owner: number | null, teacher: number | null) {
  const names = new Map(
    s.db
      .select()
      .from(people)
      .all()
      .map((p) => [p.id, p.data.name]),
  )
  return {
    team: t.name,
    submitter: submitter ? names.get(submitter)! : '管理员',
    owner: owner || teacher ? names.get((owner || teacher)!)! : '全队',
    people: t.people,
    teachers: t.teachers,
    names: t.people.map((mid) => names.get(mid)!),
  }
}
function markReceived(s: Store, t: Team, type: Kind, owner: number | null, teacher: number | null) {
  if (type === 'awards' && !teacher)
    s.db.update(teams).set({ progress: '收集中' }).where(eq(teams.id, t.id)).run()
  if (type === 'expenses' && owner)
    s.db
      .update(teams)
      .set({ waived: t.waived.filter((mid) => mid !== owner) })
      .where(eq(teams.id, t.id))
      .run()
}
export function collectionRoutes(app: App, s: Store) {
  const { db } = s,
    entry = '/api/public/s/:slug',
    receipt = '/api/public/receipts/:id',
    admin = '/api/admin/contests/:id'
  const getItem = (key: number) => required(db.select().from(items).where(eq(items.id, key)).get())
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
  function update(
    old: typeof items.$inferSelect,
    version: number,
    actor: string,
    data: RecordData,
    status: Item['status'],
    reason: string,
  ) {
    check(old.version === version, '材料已经更新，请刷新后重试', 409)
    db.insert(changes)
      .values({ item: old.id, actor, time: localTime(), reason, before: old.data, status: old.status })
      .run()
    db.update(items)
      .set({ status, data, version: version + 1 })
      .where(eq(items.id, old.id))
      .run()
    return { id: old.id }
  }
  app.get(entry, async (req) => {
    const c = bySlug(req),
      names = new Map(
        db
          .select()
          .from(people)
          .all()
          .map((p) => [p.id, p.data.name]),
      )
    const { name, start, location, expenses, awards, categories, prizes, slug } = c
    const history = db
      .select()
      .from(receipts)
      .where(eq(receipts.contest, c.id))
      .all()
      .filter((r) => hasReceipt(req, r))
      .map((r) => r.id)
    const open = [expenses, awards].some((g) => state(g) === '收集中')
    return {
      name,
      start,
      location,
      expenses,
      awards,
      categories,
      prizes: prizes.filter((p) => p !== '优秀指导教师'),
      slug,
      history,
      teams: open
        ? allTeams(s, c.id).map((t) => ({
            id: t.id,
            name: t.name,
            people: t.people.map((id) => ({ id, name: t.aliases[id] || names.get(id) })),
          }))
        : [],
    }
  })
  app.post(entry + '/uploads', async (req) => {
    const c = bySlug(req)
    check(
      [c.expenses, c.awards].some((g) => state(g) === '收集中'),
      '收集已截止',
      409,
    )
    return upload(s, req, 's/' + c.slug)
  })
  app.post('/api/admin/uploads', async (req) => upload(s, req, 'a/' + req.user.id))
  app.post(receipt + '/uploads', async (req) => {
    const r = authorize(s, req, param(req)),
      c = competition(s, r.contest)
    check(
      db
        .select()
        .from(items)
        .where(eq(items.receipt, r.id))
        .all()
        .some((v) => v.status === '需补件' && c[v.type].mode !== '归档'),
    )
    return upload(s, req, 'r/' + r.id)
  })
  for (const type of types) {
    function create(c: Contest, req: FastifyRequest, res: FastifyReply, internal: boolean) {
      const { batch, awardDate, ...input } = request.parse(req.body)
      const scope = internal ? 'a/' + req.user.id : 's/' + c.slug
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
        check(internal ? c[type].mode !== '归档' : state(c[type]) === '收集中', '收集已截止', 409)
        const t = required(allTeams(s, c.id).find((t) => t.id === input.team))
        const { owner, submitter, teacher } = input
        check(
          (internal || (submitter && !teacher)) && (!submitter || t.people.includes(submitter)),
          '请核对队伍与姓名',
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
        let rid: number | null = null,
          token = ''
        if (!internal && submitter) {
          const receipt = receiptForSubmitter(s, req, t, submitter)
          token = receipt.token
          rid = receipt.id
        }
        const data = {
          ...input,
          ...(type === 'awards' && awardDate ? { award: { date: awardDate, level: '', note: '' } } : {}),
          snapshot: snapshot(s, t, submitter, owner, teacher),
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
        attach(s, scope, batch, input.files, row.id)
        markReceived(s, t, type, owner, teacher)
        if (rid) remember(res, rid, token)
        if (internal) s.log(req.user, `代录材料 #${row.id}`)
        return { id: row.id, receipt: rid, token }
      })
    }
    app.post(`${entry}/${type}`, async (req, res) => create(bySlug(req), req, res, false))
    app.post(`${admin}/${type}`, async (req, res) => create(competition(s, param(req)), req, res, true))
  }
  app.post(receipt + '/supplement', async (req) => {
    const r = authorize(s, req, param(req))
    const input = z
      .object({ item: id, version: id, batch: z.uuid(), files: z.array(attachment), note: text.default('') })
      .parse(req.body)
    return db.transaction(() => {
      const old = getItem(input.item)
      check(old.receipt === r.id)
      check(
        old.status === '需补件' && competition(s, r.contest)[old.type].mode !== '归档',
        '当前不可补件',
        409,
      )
      check(input.files.length || input.note, '请补充附件或说明', 400)
      verifyKinds(old.type, input.files)
      attach(s, 'r/' + r.id, input.batch, input.files, old.id)
      const data = {
        ...old.data,
        reason: '',
        files: [...old.data.files, ...input.files],
        additions: [
          ...old.data.additions,
          { note: input.note, files: input.files.map((f) => f.id), time: localTime() },
        ],
      }
      return update(old, input.version, `回执 #${r.id}`, data, '待核对', '追加补件')
    })
  })
  app.get('/api/admin/items/:id/history', async (req) =>
    db
      .select()
      .from(changes)
      .where(eq(changes.item, param(req)))
      .orderBy(desc(changes.id))
      .all(),
  )
  app.post('/api/admin/items/:id/award', async (req) => {
    const { version, award } = z.object({ version: id, award: awardInfo }).parse(req.body)
    return db.transaction(() => {
      const old = getItem(param(req))
      check(
        old.type === 'awards' &&
          old.status === '已确认' &&
          competition(s, old.contest).awards.mode !== '归档',
        '该证书当前不可编辑',
        409,
      )
      s.log(req.user, `修改获奖信息 #${old.id}`)
      return update(old, version, req.user.login, { ...old.data, award }, old.status, '修改获奖信息')
    })
  })
  app.post('/api/admin/items/:id/review', async (req) => {
    const input = z
      .object({
        version: id,
        status: z.enum(['待核对', '需补件', '已作废', '已确认']),
        approved: z.int().min(0).max(99999999999).optional(),
        reason: text.default(''),
        owner: id.nullable().optional(),
        teacher: id.nullable().optional(),
        team: id.optional(),
        category: label.optional(),
        memo: text.optional(),
        date: text.optional(),
        award: awardInfo.optional(),
        code: text.optional(),
        batch: z.uuid().optional(),
        files: z.array(attachment).default([]),
      })
      .parse(req.body)
    return db.transaction(() => {
      const old = getItem(param(req)),
        c = competition(s, old.contest),
        prev = old.data
      check(c[old.type].mode !== '归档' && old.status !== '已作废', '记录已锁定', 409)
      check(old.status !== '已确认' || ['待核对', '已作废'].includes(input.status), '请先重新核对', 409)
      const { status, version, approved, files, batch, ...fields } = input
      check(!fields.award || old.type === 'awards', '请选择获奖证书', 400)
      const data = {
        ...prev,
        ...fields,
        approved: status === '已确认' && old.type === 'expenses' ? (input.approved ?? prev.cents) : null,
      }
      const reassigned = data.team !== prev.team || data.owner !== prev.owner || data.teacher !== prev.teacher
      if (status === '需补件') check(old.receipt, '代录材料请由管理员追加附件', 400)
      if (['需补件', '已作废'].includes(status) || reassigned || data.category !== prev.category)
        check(input.reason, '请填写处理原因', 400)
      const target = required(allTeams(s, c.id).find((t) => t.id === data.team))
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
        attach(s, 'a/' + req.user.id, required(batch), files, old.id)
        data.files = [...data.files, ...files]
      }
      if (old.type === 'expenses' && data.category !== prev.category)
        check(c.categories.includes(data.category), '类别无效', 400)
      if (old.type === 'awards' && status === '需补件')
        markReceived(s, target, old.type, data.owner, data.teacher)
      s.log(req.user, `材料 #${old.id} · ${status} ${input.reason}`)
      return update(old, version, req.user.login, data, status, input.reason)
    })
  })
}
