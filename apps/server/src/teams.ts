import { isDeepStrictEqual } from 'node:util'
import { and, count, eq, inArray, ne, sql } from 'drizzle-orm'
import {
  positiveInt,
  teamImpact,
  text,
  type TeamImpact,
  team,
  z,
  type RosterPerson,
  type Team,
  type TeamDirectory,
  type TeamParticipation,
} from '@club/shared'
import { check, param, required, type App, type Store } from './core.ts'
import { reviseMaterial } from './materials.ts'
import {
  people,
  teams,
  teamMembers,
  registrations,
  contests,
  items,
  receipts,
  roster,
  coaches,
} from './schema.ts'

export function rosterPeople(s: Store, membersOnly = false): RosterPerson[] {
  return s.db
    .select({
      id: people.id,
      name: sql<string>`${people.data} ->> 'name'`,
      kind: people.kind,
      inactive: people.inactive,
      number: sql<string>`coalesce(${people.number}, '')`,
      className: sql<string>`${people.data} ->> 'className'`,
      college: sql<string>`${people.data} ->> 'college'`,
    })
    .from(people)
    .where(membersOnly ? eq(people.kind, 'members') : undefined)
    .all()
}

export function allTeams(s: Store, teamId?: string): Team[] {
  const members = Map.groupBy(
    s.db
      .select()
      .from(teamMembers)
      .where(teamId ? eq(teamMembers.team, teamId) : undefined)
      .orderBy(sql`${teamMembers}.rowid`)
      .all(),
    (r) => r.team,
  )
  return s.db
    .select({ id: teams.id, name: teams.name, version: teams.version })
    .from(teams)
    .where(teamId ? eq(teams.id, teamId) : undefined)
    .orderBy(sql`${teams}.rowid`)
    .all()
    .map((row) => {
      const list = members.get(row.id) ?? []
      return {
        ...row,
        people: list.map((r) => r.member),
        aliases: Object.fromEntries(list.map((r) => [r.member, r.alias])),
      }
    })
}

type Lineup = Pick<Team, 'people' | 'aliases'> & { teachers: string[] }
export function validateLineup(
  directory: Map<string, RosterPerson>,
  input: Lineup,
  prior?: Pick<Lineup, 'people' | 'teachers'>,
) {
  const names = new Set<string>()
  for (const kind of ['members', 'teachers'] as const) {
    const field = kind === 'members' ? 'people' : 'teachers'
    const ids = input[field]
    check(new Set(ids).size === ids.length, '请勿重复选择同一人', 400)
    for (const id of ids) {
      const person = directory.get(id)
      check(
        person?.kind === kind && (!person.inactive || prior?.[field].includes(id)),
        kind === 'members' ? '社员不存在或已退役' : '指导老师不存在或已停用',
        400,
      )
      if (kind === 'members') {
        const name = input.aliases[id] || person.name
        check(!names.has(name), '存在同名社员，请设置不同的显示别名', 400)
        names.add(name)
      }
    }
  }
}

function affectedEntries(s: Store, teamId: string): TeamImpact[] {
  return s.db
    .select({
      id: registrations.id,
      contest: contests.id,
      contestName: sql<string>`${contests.data} ->> 'name'`,
      start: sql<string>`coalesce(${contests.data} ->> 'start', '')`,
      materials: sql<number>`(select count(*) from ${items} where ${items.contest} = ${registrations.contest}
        and ${items.data} ->> 'registration' = ${registrations.id})`,
      receipts: sql<number>`(select count(*) from ${receipts} where ${receipts.registration} = ${registrations.id})`,
    })
    .from(registrations)
    .innerJoin(contests, eq(contests.id, registrations.contest))
    .where(eq(registrations.team, teamId))
    .orderBy(sql`${contests.data} ->> 'start' DESC`, sql`${registrations}.rowid`)
    .all()
}

function teamHistory(s: Store, teamId: string): TeamParticipation[] {
  const { db } = s
  const history = affectedEntries(s, teamId)
  if (!history.length) return []
  const personName = sql<string>`${people.data} ->> 'name'`
  const members = db
    .select({ registration: roster.registration, name: personName })
    .from(roster)
    .innerJoin(people, eq(people.id, roster.member))
    .innerJoin(registrations, eq(registrations.id, roster.registration))
    .where(eq(registrations.team, teamId))
    .orderBy(sql`${roster}.rowid`)
    .all()
  const teachers = db
    .select({ registration: coaches.registration, name: personName })
    .from(coaches)
    .innerJoin(people, eq(people.id, coaches.teacher))
    .innerJoin(registrations, eq(registrations.id, coaches.registration))
    .where(eq(registrations.team, teamId))
    .orderBy(sql`${coaches}.rowid`)
    .all()
  const awards = db
    .select({
      registration: registrations.id,
      name: sql<string>`coalesce(nullif(${items.data} ->> '$.award.level',''),${items.data} ->> 'category')`,
    })
    .from(items)
    .innerJoin(registrations, eq(registrations.id, sql`${items.data} ->> 'registration'`))
    .where(
      and(
        eq(registrations.team, teamId),
        eq(items.type, 'awards'),
        eq(items.status, '已确认'),
        sql`${items.data} ->> 'teacher' IS NULL`,
      ),
    )
    .all()
  const names = (rows: typeof members, id: string) =>
    rows.filter((r) => r.registration === id).map((r) => r.name)
  return history.map(({ id, contest, contestName, start }) => ({
    contest,
    contestName,
    start,
    members: names(members, id),
    teachers: names(teachers, id),
    awards: names(awards, id),
  }))
}

const editTeam = team.extend({
  version: positiveInt,
  entries: z.array(teamImpact),
  reason: text.default(''),
})

function correctRoster(s: Store, prior: Team, input: z.infer<typeof editTeam>, entries: TeamImpact[]) {
  const { db } = s
  check(
    !entries.some((entry) => entry.materials || entry.receipts),
    '已有材料或回执，队员已锁定。换人参赛请复制新建。',
    409,
  )
  const directory = new Map(rosterPeople(s, true).map((p) => [p.id, p]))
  const allowed = { people: prior.people, teachers: [] }
  validateLineup(directory, { ...input, teachers: [] }, allowed)
  const removed = prior.people.filter((member) => !input.people.includes(member))
  for (const entry of entries) {
    const conflict = db
      .select({ member: roster.member })
      .from(roster)
      .where(
        and(
          eq(roster.contest, entry.contest),
          ne(roster.registration, entry.id),
          inArray(roster.member, input.people),
        ),
      )
      .get()
    if (conflict)
      check(false, `${directory.get(conflict.member)!.name} 已在「${entry.contestName}」的其他队伍中`, 409)
    const original = db.select().from(roster).where(eq(roster.registration, entry.id)).all()
    const aliases = { ...input.aliases }
    // Keep any aliases that the organizer explicitly set for this contest.
    for (const row of original) if (row.alias !== prior.aliases[row.member]) aliases[row.member] = row.alias
    validateLineup(directory, { people: input.people, aliases, teachers: [] }, allowed)
    if (removed.length) {
      db.delete(roster)
        .where(and(eq(roster.registration, entry.id), inArray(roster.member, removed)))
        .run()
      const { waived } = required(
        db
          .select({ waived: registrations.waived })
          .from(registrations)
          .where(eq(registrations.id, entry.id))
          .get(),
      )
      db.update(registrations)
        .set({ waived: waived.filter((id) => input.people.includes(id)) })
        .where(eq(registrations.id, entry.id))
        .run()
    }
    for (const member of input.people) {
      const alias = aliases[member] || ''
      const old = original.find((row) => row.member === member)
      if (!old)
        db.insert(roster).values({ registration: entry.id, contest: entry.contest, member, alias }).run()
      else if (old.alias !== alias) db.update(roster).set({ alias }).where(eq(roster.id, old.id)).run()
    }
  }
  if (removed.length)
    db.delete(teamMembers)
      .where(and(eq(teamMembers.team, prior.id), inArray(teamMembers.member, removed)))
      .run()
  for (const member of input.people) {
    const alias = input.aliases[member] || ''
    if (!prior.people.includes(member)) db.insert(teamMembers).values({ team: prior.id, member, alias }).run()
    else if (prior.aliases[member] !== alias)
      db.update(teamMembers)
        .set({ alias })
        .where(and(eq(teamMembers.team, prior.id), eq(teamMembers.member, member)))
        .run()
  }
}

function correctName(s: Store, teamId: string, name: string, actor: string, reason: string) {
  const { db } = s
  db.update(registrations).set({ name }).where(eq(registrations.team, teamId)).run()
  const records = db
    .select({ row: items })
    .from(items)
    .innerJoin(registrations, eq(registrations.id, sql`${items.data} ->> 'registration'`))
    .where(eq(registrations.team, teamId))
    .all()
  for (const { row } of records) {
    const snapshot = { ...row.data.snapshot, team: name }
    reviseMaterial(
      s,
      row,
      row.version,
      actor,
      { ...row.data, snapshot },
      row.status,
      `更正队名为「${name}」 · ${reason}`,
    )
  }
}

export function teamRoutes(app: App, s: Store) {
  const { db } = s
  const base = '/api/admin/teams'
  function current(teamId: string, version: number) {
    const row = required(db.select().from(teams).where(eq(teams.id, teamId)).get())
    check(row.version === version, '队伍已变更，请刷新后重试', 409)
    return row
  }
  function uniqueTeam(name: string, memberKey: string, existing?: string) {
    const match = db
      .select({ id: teams.id })
      .from(teams)
      .where(and(eq(teams.name, name), eq(teams.memberKey, memberKey)))
      .get()
    check(!match || match.id === existing, '已有同名且成员完全相同的队伍，请直接使用该队伍', 409)
  }
  app.get(base, async (): Promise<TeamDirectory> => {
    const counts = db
      .select({ id: registrations.team, count: count() })
      .from(registrations)
      .groupBy(registrations.team)
      .all()
    const byTeam = new Map(counts.map((row) => [row.id, row.count]))
    return {
      teams: allTeams(s).map((t) => ({ ...t, count: byTeam.get(t.id) ?? 0 })),
      people: rosterPeople(s, true),
    }
  })
  app.get(base + '/:id/history', async (req) => teamHistory(s, param(req)))
  app.post(base, async (req) => {
    const input = team.parse(req.body)
    return db.transaction(() => {
      const memberKey = JSON.stringify(input.people.toSorted())
      uniqueTeam(input.name, memberKey)
      validateLineup(new Map(rosterPeople(s, true).map((p) => [p.id, p])), { ...input, teachers: [] })
      const row = db.insert(teams).values({ name: input.name, memberKey }).returning().get()
      for (const member of input.people)
        db.insert(teamMembers)
          .values({ team: row.id, member, alias: input.aliases[member] || '' })
          .run()
      s.log(req.user, `创建队伍 #${row.id} ${row.name}`)
      return { id: row.id, version: row.version }
    })
  })
  app.get(base + '/:id/edit', async (req) => {
    const team = required(allTeams(s, param(req))[0])
    return { team, entries: affectedEntries(s, team.id) }
  })
  app.post(base + '/:id/edit', async (req) => {
    const input = editTeam.parse(req.body)
    return db.transaction(
      () => {
        const prior = required(allTeams(s, param(req))[0])
        check(prior.version === input.version, '队伍已变更，请重新打开编辑窗口', 409)
        const entries = affectedEntries(s, prior.id)
        check(
          isDeepStrictEqual(entries, input.entries),
          '参赛记录或交件情况已变更，请重新打开编辑窗口核对',
          409,
        )
        if (entries.length) check(input.reason, '请填写更正原因', 400)
        const memberKey = JSON.stringify(input.people.toSorted())
        const changedRoster =
          memberKey !== JSON.stringify(prior.people.toSorted()) ||
          input.people.some((member) => (input.aliases[member] || '') !== prior.aliases[member])
        if (!changedRoster && prior.name === input.name) return { id: prior.id, version: prior.version }
        uniqueTeam(input.name, memberKey, prior.id)
        if (changedRoster) correctRoster(s, prior, input, entries)
        if (prior.name !== input.name && entries.length)
          correctName(s, prior.id, input.name, req.user.login, input.reason)
        const version = prior.version + 1
        db.update(teams).set({ name: input.name, memberKey, version }).where(eq(teams.id, prior.id)).run()
        const lineup = changedRoster ? ` · 队员 ${prior.people.join('、')} → ${input.people.join('、')}` : ''
        s.log(
          req.user,
          `更正队伍 #${prior.id} ${prior.name} → ${input.name}${lineup} · ${entries.length} 场 ${input.reason}`,
        )
        return { id: prior.id, version }
      },
      { behavior: 'immediate' },
    )
  })
  app.post(base + '/:id/delete', async (req) => {
    const { version } = z.object({ version: positiveInt }).parse(req.body)
    return db.transaction(() => {
      const row = current(param(req), version)
      db.delete(teamMembers).where(eq(teamMembers.team, row.id)).run()
      db.delete(teams).where(eq(teams.id, row.id)).run()
      s.log(req.user, `删除队伍 #${row.id} ${row.name}`)
      return { ok: true }
    })
  })
}
