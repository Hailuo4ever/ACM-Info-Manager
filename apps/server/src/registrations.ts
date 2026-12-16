import { and, eq, sql } from 'drizzle-orm'
import {
  contestId,
  id,
  positiveInt,
  memberIds,
  team,
  text,
  z,
  type Contest,
  type Registration,
  type RosterPerson,
} from '@club/shared'
import { path, check, required, type App, type Store } from './core.ts'
import { people, registrations, coaches, roster, items, receipts } from './schema.ts'
import { competition } from './contests.ts'
import { allTeams, rosterPeople, validateLineup } from './teams.ts'

export function allRegistrations(s: Store, cid?: string): Registration[] {
  const rows = s.db
    .select()
    .from(roster)
    .where(cid ? eq(roster.contest, cid) : undefined)
    .orderBy(sql`${roster}.rowid`)
    .all()
  const links = s.db
    .select({ registration: coaches.registration, teacher: coaches.teacher })
    .from(coaches)
    .innerJoin(registrations, eq(registrations.id, coaches.registration))
    .where(cid ? eq(registrations.contest, cid) : undefined)
    .orderBy(sql`${coaches}.rowid`)
    .all()
  const members = Map.groupBy(rows, (r) => r.registration)
  const teachers = Map.groupBy(links, (r) => r.registration)
  return s.db
    .select({ row: registrations, person: sql<string | null>`${people.data} ->> 'name'` })
    .from(registrations)
    .leftJoin(people, eq(people.id, registrations.member))
    .where(cid ? eq(registrations.contest, cid) : undefined)
    .orderBy(sql`${registrations}.rowid`)
    .all()
    .map(({ row, person }): Registration => {
      const { id, contest, waived, progress, member, alias } = row
      const common = {
        id,
        contest,
        waived,
        progress,
        teachers: (teachers.get(id) ?? []).map((t) => t.teacher),
      }
      if (member !== null)
        return { ...common, kind: 'individual', member, alias, name: alias || required(person) }
      const list = members.get(id) ?? []
      return {
        ...common,
        kind: 'team',
        team: row.team,
        name: required(row.name),
        people: list.map((r) => r.member),
        aliases: Object.fromEntries(list.map((r) => [r.member, r.alias])),
      }
    })
}

const teacherIds = z.array(id)
const teamRef = z.strictObject({ id, version: positiveInt })
const selection = z.union([
  z.strictObject({
    teams: z.array(teamRef.extend({ teachers: teacherIds.default([]) })).min(1),
  }),
  z.strictObject({
    members: z.array(id).min(1),
    teachers: teacherIds.default([]),
    aliases: team.shape.aliases,
  }),
  z.strictObject({ from: contestId }),
])
type Enrollment = Pick<Registration, 'teachers'> &
  (
    | { kind: 'individual'; member: string; alias: string }
    | ({ kind: 'team'; team: string | null } & z.infer<typeof team>)
  )
function selected(s: Store, c: Contest, input: z.infer<typeof selection>): Enrollment[] {
  if ('from' in input) {
    const rows = allRegistrations(s, input.from)
    check(
      input.from !== c.id && competition(s, input.from).solo === c.solo && rows.length,
      '请选择同一形式且已有参赛者的比赛',
      400,
    )
    check(
      rows.every((r) => r.kind === 'individual' || r.team !== null),
      '来源比赛有队伍已删除，请从队伍管理中重新选择',
      409,
    )
    return rows
  }
  if ('members' in input) {
    check(c.solo, '团体赛请选择队伍', 400)
    return input.members.map((member) => ({
      kind: 'individual',
      member,
      alias: input.aliases[member] || '',
      teachers: input.teachers,
    }))
  }
  check(!c.solo, '个人赛请选择社员', 400)
  const library = new Map(allTeams(s).map((t) => [t.id, t]))
  return input.teams.map(({ id, version, teachers }) => {
    const t = library.get(id)
    check(t && t.version === version, '队伍已变更，请刷新后重选', 409)
    return { ...t, teachers, kind: 'team', team: id }
  })
}

function hasRecords(s: Store, r: Registration) {
  return !!(
    s.db
      .select({ id: items.id })
      .from(items)
      .where(and(eq(items.contest, r.contest), sql`${items.data} ->> 'registration' = ${r.id}`))
      .get() || s.db.select({ id: receipts.id }).from(receipts).where(eq(receipts.registration, r.id)).get()
  )
}
function saveRegistration(
  s: Store,
  contest: string,
  row: Enrollment,
  directory: Map<string, RosterPerson>,
  used: Set<string>,
  names: Set<string>,
  prior?: Registration,
) {
  const { db } = s
  const replacing = row.kind === 'team' && prior?.kind === 'team' && row.team !== prior.team
  const members = row.kind === 'team' ? row.people : [row.member]
  const aliases = row.kind === 'team' ? row.aliases : { [row.member]: row.alias }
  validateLineup(
    directory,
    { people: members, aliases, teachers: row.teachers },
    prior && { people: replacing ? [] : memberIds(prior), teachers: prior.teachers },
  )
  for (const member of members) {
    check(!used.has(member), `${directory.get(member)!.name} 已在本场参赛名单中`, 409)
    used.add(member)
  }
  const name = row.kind === 'team' ? row.name : row.alias || directory.get(row.member)!.name
  if (row.kind === 'individual') {
    check(!names.has(name), '存在同名参赛人，请设置显示别名', 409)
    names.add(name)
  }
  const values = row.kind === 'team' ? { team: row.team, name } : { member: row.member, alias: row.alias }
  let registration: string
  if (prior) {
    registration = prior.id
    db.delete(coaches).where(eq(coaches.registration, registration)).run()
    if (row.kind === 'individual' && prior.kind === 'individual' && row.alias !== prior.alias)
      db.update(registrations).set({ alias: row.alias }).where(eq(registrations.id, registration)).run()
    if (replacing) {
      db.delete(roster).where(eq(roster.registration, registration)).run()
      db.update(registrations)
        .set({
          team: row.team,
          name,
          waived: prior.waived.filter((id) => members.includes(id)),
          progress: '收集中',
        })
        .where(eq(registrations.id, registration))
        .run()
    } else if (row.kind === 'team')
      for (const member of members) {
        const alias = row.aliases[member] || ''
        if (prior.kind === 'team' && prior.aliases[member] !== alias)
          db.update(roster)
            .set({ alias })
            .where(and(eq(roster.registration, registration), eq(roster.member, member)))
            .run()
      }
  } else {
    registration = db
      .insert(registrations)
      .values({ ...values, contest, waived: [], progress: '收集中' })
      .returning()
      .get().id
  }
  if ((!prior || replacing) && row.kind === 'team')
    for (const member of members)
      db.insert(roster)
        .values({ registration, contest, member, alias: row.aliases[member] || '' })
        .run()
  for (const teacher of row.teachers) db.insert(coaches).values({ registration, teacher }).run()
  return name
}

export function registrationRoutes(app: App, s: Store) {
  const { db } = s
  const base = '/api/admin/contests/:id/registrations'
  app.post(base, async (req) =>
    db.transaction(() => {
      const c = competition(s, path(req).id)
      const prior = allRegistrations(s, c.id)
      const directory = new Map(rosterPeople(s).map((p) => [p.id, p]))
      const used = new Set(prior.flatMap(memberIds))
      const names = new Set(prior.map((r) => r.name))
      for (const row of selected(s, c, selection.parse(req.body))) {
        const name = saveRegistration(s, c.id, row, directory, used, names)
        s.log(req.user, `比赛 #${c.id} 添加${c.solo ? '参赛人' : '队伍'} ${name}`)
      }
      return { ok: true }
    }),
  )
  app.post(base + '/:registration', async (req) =>
    db.transaction(() => {
      const c = competition(s, path(req).id)
      const entries = allRegistrations(s, c.id)
      const prior = required(entries.find((r) => r.id === path(req).registration))
      const { reason, teachers, replacement, ...input } = z
        .strictObject({
          alias: prior.kind === 'individual' ? text.optional() : z.never().optional(),
          aliases:
            prior.kind === 'team' ? team.shape.aliases.removeDefault().optional() : z.never().optional(),
          replacement:
            prior.kind === 'team'
              ? teamRef.extend({ previous: id.nullable() }).optional()
              : z.never().optional(),
          teachers: teacherIds.optional(),
          reason: text.default(''),
        })
        .parse(req.body)
      const hasSubmissions = hasRecords(s, prior)
      if (replacement) {
        check(!hasSubmissions, '已有材料或回执，无法更换参赛队伍', 409)
        check(
          prior.kind === 'team' && prior.team === replacement.previous,
          '参赛队伍已变更，请刷新后重试',
          409,
        )
        check(prior.team !== replacement.id, '请选择其他队伍', 400)
      }
      if (hasSubmissions) check(reason, '已有材料，请填写调整原因', 400)
      const coaches = teachers ?? prior.teachers
      let row: Enrollment
      if (replacement) {
        row = selected(s, c, {
          teams: [{ id: replacement.id, version: replacement.version, teachers: coaches }],
        })[0]
      } else if (prior.kind === 'team') {
        row = { ...prior, teachers: coaches, aliases: { ...prior.aliases, ...input.aliases } }
      } else {
        row = { ...prior, alias: input.alias ?? prior.alias, teachers: coaches }
      }
      const others = entries.filter((r) => r.id !== prior.id)
      const directory = new Map(rosterPeople(s).map((p) => [p.id, p]))
      const name = saveRegistration(
        s,
        c.id,
        row,
        directory,
        new Set(others.flatMap(memberIds)),
        new Set(others.map((r) => r.name)),
        prior,
      )
      const change = replacement
        ? `更换队伍 ${prior.name} → ${name} #${replacement.id}`
        : `调整参赛名单 ${name} ${reason}`
      s.log(req.user, `比赛 #${c.id} 参赛记录 #${prior.id} ${change}`)
      return { ok: true }
    }),
  )
  app.post(base + '/:registration/delete', async (req) =>
    db.transaction(() => {
      const c = competition(s, path(req).id)
      const row = required(allRegistrations(s, c.id).find((r) => r.id === path(req).registration))
      check(!hasRecords(s, row), '已有材料，无法移出参赛名单', 409)
      db.delete(roster).where(eq(roster.registration, row.id)).run()
      db.delete(coaches).where(eq(coaches.registration, row.id)).run()
      db.delete(registrations).where(eq(registrations.id, row.id)).run()
      s.log(req.user, `比赛 #${c.id} 移出参赛名单 #${row.id} ${row.name}`)
      return { ok: true }
    }),
  )
  app.post('/api/admin/contests/:id/progress', async (req) => {
    const { registration, waived, progress } = z
      .object({
        registration: id,
        waived: z.array(id).transform((ids) => [...new Set(ids)]),
        progress: z.enum(['收集中', '已收齐', '无需提交']),
      })
      .parse(req.body)
    const c = competition(s, path(req).id)
    const r = required(allRegistrations(s, c.id).find((r) => r.id === registration))
    check(
      waived.every((mid) => memberIds(r).includes(mid)),
      '请核对参赛名单',
      400,
    )
    db.update(registrations).set({ waived, progress }).where(eq(registrations.id, r.id)).run()
    s.log(req.user, `比赛 #${c.id} 参赛记录 #${registration} 更新收集进度`)
    return { ok: true }
  })
}
