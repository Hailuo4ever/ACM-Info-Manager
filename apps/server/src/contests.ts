import { eq, desc } from 'drizzle-orm'
import { isDeepStrictEqual } from 'node:util'
import { contest, gate, id, label, slug, team, z, type Team, type Contest } from '@club/shared'
import { contests, coaches, roster, teams, slugs, people, items } from './schema.ts'
import { param, path, check, required, secret, type App, type Store } from './core.ts'
export function competition(s: Store, cid: number): Contest {
  const { data, ...row } = required(s.db.select().from(contests).where(eq(contests.id, cid)).get())
  return { ...contest.parse(data), ...row }
}
export function allContests(s: Store) {
  return s.db
    .select()
    .from(contests)
    .orderBy(desc(contests.id))
    .all()
    .map(({ data, ...c }) => ({ ...contest.parse(data), ...c }))
}
export function allTeams(s: Store, cid?: number): Team[] {
  const rows = s.db.select().from(roster).all(),
    links = s.db.select().from(coaches).all()
  return s.db
    .select()
    .from(teams)
    .all()
    .filter((t) => !cid || t.contest === cid)
    .map((t) => {
      const list = rows.filter((r) => r.team === t.id)
      return {
        ...t,
        people: list.map((r) => r.member),
        aliases: Object.fromEntries(list.map((r) => [r.member, r.alias])),
        teachers: links.filter((r) => r.team === t.id).map((r) => r.teacher),
      }
    })
}
export function contestRoutes(app: App, s: Store) {
  const { db } = s,
    base = '/api/admin/contests'
  app.post(base, async (req) => {
    const { id: cid, slug: short } = z.object({ id: id.optional(), slug: slug.optional() }).parse(req.body)
    const old = cid ? competition(s, cid) : null
    check(!old?.archived, '比赛已归档', 409)
    const data = contest.parse({
      ...old,
      ...(req.body as object),
      expenses: old?.expenses,
      awards: old?.awards,
    })
    if (old && old.solo !== data.solo) check(!allTeams(s, cid).length, '已编队，无法更改比赛形式', 409)
    return db.transaction(() => {
      if (cid) {
        db.update(contests).set({ data }).where(eq(contests.id, cid)).run()
        s.log(req.user, `修改比赛 #${cid}`)
        return { id: cid }
      }
      const shortName = short || secret().slice(0, 14)
      const row = db.insert(contests).values({ data, slug: shortName }).returning().get()
      db.insert(slugs).values({ slug: shortName, contest: row.id }).run()
      s.log(req.user, `创建比赛 #${row.id}`)
      return { id: row.id }
    })
  })
  app.post(base + '/:id/delete', async (req) =>
    db.transaction(() => {
      const c = competition(s, param(req))
      check(
        !c.archived &&
          !allTeams(s, c.id).length &&
          !db.select().from(items).where(eq(items.contest, c.id)).get(),
        '仅可删除尚未编队且没有材料的比赛',
        409,
      )
      db.delete(contests).where(eq(contests.id, c.id)).run()
      s.log(req.user, `删除空比赛 #${c.id} ${c.name}`)
      return { ok: true }
    }),
  )
  app.post(base + '/:id/teams/:team/delete', async (req) =>
    db.transaction(() => {
      const c = competition(s, param(req))
      const t = required(allTeams(s, c.id).find((t) => t.id === Number(path(req).team)))
      check(
        !c.archived &&
          !db
            .select()
            .from(items)
            .where(eq(items.contest, c.id))
            .all()
            .some((i) => i.data.team === t.id),
        '已归档或已有材料，无法删除队伍',
        409,
      )
      db.delete(roster).where(eq(roster.team, t.id)).run()
      db.delete(coaches).where(eq(coaches.team, t.id)).run()
      db.delete(teams).where(eq(teams.id, t.id)).run()
      s.log(req.user, `比赛 #${c.id} 删除队伍 #${t.id} ${t.name}`)
      return { ok: true }
    }),
  )
  app.post(base + '/:id/collection', async (req) => {
    const cid = param(req),
      old = competition(s, cid)
    const settings = z.object({ slug, expenses: gate, awards: gate })
    const { previous, ...input } = settings.extend({ previous: settings.optional() }).parse(req.body)
    return db.transaction(() => {
      check(
        !previous || isDeepStrictEqual(previous, settings.parse(old)),
        '收集设置已被其他管理员修改，请刷新后重新编辑',
        409,
      )
      if (old.slug !== input.slug) db.insert(slugs).values({ contest: cid, slug: input.slug }).run()
      const data = contest.parse({ ...old, ...input })
      db.update(contests)
        .set({
          slug: input.slug,
          data,
          archived: input.expenses.mode === '归档' && input.awards.mode === '归档',
        })
        .where(eq(contests.id, cid))
        .run()
      s.log(
        req.user,
        `更改比赛 #${cid} 入口 ${input.slug} · 报销${input.expenses.mode} · 证书${input.awards.mode}`,
      )
      return { ok: true, settings: input }
    })
  })
  app.post(base + '/:id/teams', async (req) => {
    const c = competition(s, param(req))
    check(!c.archived, '比赛已归档', 409)
    const input = z
      .object({
        rows: z.array(team.extend({ id: id.optional(), name: label.optional() })).min(1),
        reason: z.string().trim().default(''),
      })
      .parse(req.body)
    const persons = db.select().from(people).all()
    const prior = allTeams(s, c.id)
    return db.transaction(() => {
      for (const row of input.rows) {
        const old = row.id ? required(prior.find((t) => t.id === row.id)) : null
        check(!c.solo || row.people.length === 1, '个人赛每队一人', 400)
        const valid = (pid: number, teacher: boolean) =>
          persons.some(
            (p) =>
              p.id === pid &&
              p.kind === (teacher ? 'teachers' : 'members') &&
              (!p.archived || (teacher ? old?.teachers : old?.people)?.includes(pid)),
          )
        check(
          row.people.every((mid) => valid(mid, false)) && row.teachers.every((mid) => valid(mid, true)),
          '人员信息无效或已归档',
          400,
        )
        const names = row.people.map(
          (mid) => row.aliases[mid] || persons.find((p) => p.id === mid)!.data.name,
        )
        check(new Set(names).size === names.length, '队内重名，请设置显示别名', 400)
        const name = row.name || (c.solo ? `${names[0]} · 个人` : null)
        check(name, '请填写队名', 400)
        let tid = old?.id
        if (tid && old) {
          if (
            db
              .select()
              .from(items)
              .where(eq(items.contest, c.id))
              .all()
              .some((i) => i.data.team === tid)
          )
            check(input.reason, '已有材料，请填写调整原因', 400)
          db.delete(roster).where(eq(roster.team, tid)).run()
          db.delete(coaches).where(eq(coaches.team, tid)).run()
          db.update(teams)
            .set({ name, waived: old.waived.filter((mid) => row.people.includes(mid)) })
            .where(eq(teams.id, tid))
            .run()
        } else
          tid = db
            .insert(teams)
            .values({ name, contest: c.id, waived: [], progress: '收集中' })
            .returning()
            .get().id
        for (const mid of row.people)
          db.insert(roster)
            .values({ team: tid, contest: c.id, member: mid, alias: row.aliases[mid] || '' })
            .run()
        for (const teacher of row.teachers) db.insert(coaches).values({ team: tid, teacher }).run()
        s.log(req.user, `比赛 #${c.id} 编队 #${tid} ${name} ${input.reason}`)
      }
      return { ok: true }
    })
  })
  app.post(base + '/:id/progress', async (req) => {
    const { team, waived, progress } = z
      .object({
        team: id,
        waived: z.array(id).transform((ids) => [...new Set(ids)]),
        progress: z.enum(['收集中', '已收齐', '无需提交']),
      })
      .parse(req.body)
    const t = required(allTeams(s, param(req)).find((t) => t.id === team))
    check(waived.every((mid) => t.people.includes(mid)))
    const c = competition(s, param(req))
    check(
      c.expenses.mode !== '归档' ||
        (waived.length === t.waived.length && waived.every((id) => t.waived.includes(id))),
      '报销材料已归档',
      409,
    )
    check(c.awards.mode !== '归档' || progress === t.progress, '获奖证书已归档', 409)
    db.update(teams).set({ waived, progress }).where(eq(teams.id, t.id)).run()
    s.log(req.user, `队伍 #${team} 更新收集进度`)
    return { ok: true }
  })
}
