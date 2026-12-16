import { count, eq, inArray, max } from 'drizzle-orm'
import { contestTag, id, positiveInt, z, type ContestTag, type TagDetails } from '@club/shared'
import { check, param, required, type App, type Store } from './core.ts'
import { contestTags, contestTagLinks as links } from './schema.ts'

export function tagsByContest(s: Store, contest?: string) {
  const rows = s.db
    .select({
      contest: links.contest,
      id: contestTags.id,
      name: contestTags.name,
      color: contestTags.color,
      position: contestTags.position,
    })
    .from(links)
    .innerJoin(contestTags, eq(links.tag, contestTags.id))
    .where(contest ? eq(links.contest, contest) : undefined)
    .orderBy(contestTags.position, links.tag)
    .all()
  const tags = new Map<string, ContestTag[]>()
  for (const { contest, ...tag } of rows) {
    const list = tags.get(contest)
    if (list) list.push(tag)
    else tags.set(contest, [tag])
  }
  return tags
}

export function setContestTags(s: Store, contest: string, selected: string[]) {
  const ids = [...new Set(selected)]
  const { db } = s
  if (ids.length) {
    const found = db.select({ count: count() }).from(contestTags).where(inArray(contestTags.id, ids)).get()!
    check(found.count === ids.length, '分组已被删除，请重新选择', 409)
  }
  db.delete(links).where(eq(links.contest, contest)).run()
  for (const tag of ids) db.insert(links).values({ contest, tag }).run()
}

export function contestTagRoutes(app: App, s: Store) {
  const { db } = s
  const base = '/api/admin/contest-tags'
  app.get(base, async (): Promise<TagDetails[]> =>
    db
      .select({
        id: contestTags.id,
        name: contestTags.name,
        color: contestTags.color,
        position: contestTags.position,
        version: contestTags.version,
        count: count(links.contest),
      })
      .from(contestTags)
      .leftJoin(links, eq(contestTags.id, links.tag))
      .groupBy(contestTags.id)
      .orderBy(contestTags.position, contestTags.id)
      .all(),
  )
  app.post(base + '/reorder', async (req) => {
    const { previous, order } = z.strictObject({ previous: z.array(id), order: z.array(id) }).parse(req.body)
    return db.transaction(() => {
      const current = db
        .select({ id: contestTags.id })
        .from(contestTags)
        .orderBy(contestTags.position, contestTags.id)
        .all()
      check(
        current.length === previous.length && current.every((tag, index) => tag.id === previous[index]),
        '分组顺序已变化，请重新排序',
        409,
      )
      const selected = new Set(order)
      check(
        order.length === current.length &&
          selected.size === order.length &&
          current.every((tag) => selected.has(tag.id)),
        '请按完整分组列表排序',
        400,
      )
      order.forEach((tag, index) =>
        db
          .update(contestTags)
          .set({ position: index + 1 })
          .where(eq(contestTags.id, tag))
          .run(),
      )
      s.log(req.user, `调整比赛分组顺序 ${order.join('、')}`)
      return { ok: true }
    })
  })
  function current(tagId: string, version: number) {
    const tag = required(db.select().from(contestTags).where(eq(contestTags.id, tagId)).get())
    check(tag.version === version, '分组已更改，请刷新后重试', 409)
    return tag
  }
  app.post(base, async (req) => {
    const {
      id: tagId,
      version,
      ...values
    } = contestTag.extend({ id: id.optional(), version: positiveInt.optional() }).parse(req.body)
    return db.transaction(() => {
      const prior = tagId ? current(tagId, required(version)) : undefined
      const existing = db
        .select({ id: contestTags.id })
        .from(contestTags)
        .where(eq(contestTags.name, values.name))
        .get()
      check(!existing || existing.id === tagId, '已有同名比赛分组', 409)
      const row = prior
        ? db
            .update(contestTags)
            .set({ ...values, version: prior.version + 1 })
            .where(eq(contestTags.id, prior.id))
            .returning()
            .get()
        : db
            .insert(contestTags)
            .values({
              ...values,
              position:
                (db
                  .select({ last: max(contestTags.position) })
                  .from(contestTags)
                  .get()?.last ?? 0) + 1,
            })
            .returning()
            .get()
      s.log(req.user, `${prior ? '修改' : '创建'}比赛分组 #${row.id} ${row.name}`)
      return row
    })
  })
  app.post(base + '/:id/delete', async (req) => {
    const input = z.object({ version: positiveInt, count: z.int().nonnegative() }).parse(req.body)
    return db.transaction(() => {
      const tag = current(param(req), input.version)
      const usage = db.select({ count: count() }).from(links).where(eq(links.tag, tag.id)).get()!
      check(usage.count === input.count, '分组使用情况有变，请刷新后重试', 409)
      db.delete(contestTags).where(eq(contestTags.id, tag.id)).run()
      s.log(req.user, `删除比赛分组 #${tag.id} ${tag.name}，解除 ${usage.count} 场比赛的关联`)
      return { ok: true }
    })
  })
}
