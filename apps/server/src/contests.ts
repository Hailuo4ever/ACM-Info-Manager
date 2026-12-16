import { eq, desc, sql } from 'drizzle-orm'
import { isDeepStrictEqual } from 'node:util'
import { contest, contestId, gate, id, slug, z, type Contest, type User } from '@club/shared'
import { contests, files, registrations, slugs } from './schema.ts'
import { tagsByContest, setContestTags } from './contest-tags.ts'
import { path, check, required, secret, type App, type Store } from './core.ts'
export function competition(s: Store, cid: string): Contest {
  const { data, ...row } = required(s.db.select().from(contests).where(eq(contests.id, cid)).get())
  return { ...contest.parse(data), ...row, tags: tagsByContest(s, cid).get(cid) ?? [] }
}
export function allContests(s: Store) {
  const tags = tagsByContest(s)
  return s.db
    .select()
    .from(contests)
    .orderBy(desc(sql`rowid`))
    .all()
    .map(({ data, ...c }) => ({ ...contest.parse(data), ...c, tags: tags.get(c.id) ?? [] }))
}
export function canDeleteContest(s: Store, actor: User, c: Contest, submissionCount: number) {
  return (
    actor.root ||
    (!submissionCount && !s.db.select({ id: files.id }).from(files).where(eq(files.source, c.id)).get())
  )
}
export function contestRoutes(app: App, s: Store) {
  const { db } = s,
    base = '/api/admin/contests'
  app.post(base, async (req) => {
    const {
      id: cid,
      slug: short,
      tagIds,
    } = z
      .object({ id: contestId.optional(), slug: slug.optional(), tagIds: z.array(id).optional() })
      .parse(req.body)
    const old = cid ? competition(s, cid) : null
    const data = contest.parse({
      ...old,
      ...(req.body as object),
      expenses: old?.expenses,
      awards: old?.awards,
    })
    if (old && old.solo !== data.solo)
      check(
        !db.select().from(registrations).where(eq(registrations.contest, old.id)).get(),
        '已有参赛者，无法更改比赛形式',
        409,
      )
    return db.transaction(() => {
      if (cid) {
        db.update(contests).set({ data }).where(eq(contests.id, cid)).run()
        if (tagIds) setContestTags(s, cid, tagIds)
        s.log(req.user, `修改比赛 #${cid}`)
        return { id: cid }
      }
      const shortName = short || secret().slice(0, 14)
      const insert = db
        .insert(contests)
        .values({ data, slug: shortName })
        .onConflictDoNothing({ target: contests.id })
        .returning({ id: contests.id })
      for (let attempt = 0; attempt < 3; attempt++) {
        const row = insert.get()
        if (!row) continue
        db.insert(slugs).values({ slug: shortName, contest: row.id }).run()
        if (tagIds?.length) setContestTags(s, row.id, tagIds)
        s.log(req.user, `创建比赛 #${row.id}`)
        return row
      }
      check(false, '生成比赛编号失败，请重试', 409)
    })
  })
  app.post(base + '/:id/collection', async (req) => {
    const cid = path(req).id,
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
}
