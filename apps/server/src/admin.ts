import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import {
  estimate,
  expenseCategory,
  type PendingMaterial,
  type SearchIndex,
  memberIds,
  registrationLabels,
  progress,
  total,
  types,
  type ContestCounts,
  type ContestDetails,
  type ContestSummary,
  type FinanceData,
  type LineupData,
  type ReceiptSummary,
  type ReviewData,
  type ReviewDetails,
  type Registration,
} from '@club/shared'
import { param, path, required, type App, type Store } from './core.ts'
import { contests, items, people, receipts, registrations, unpack } from './schema.ts'
import { allTeams, rosterPeople } from './teams.ts'
import { allRegistrations } from './registrations.ts'
import { allContests, canDeleteContest, competition } from './contests.ts'
import { contestDocuments } from './attachments.ts'
import { records } from './collection.ts'
import { inspect } from './recognition.ts'

// Lists and progress meters only need attribution, status and approved amounts.
function activity(s: Store, contest?: string) {
  return s.db
    .select({
      contest: items.contest,
      type: items.type,
      status: items.status,
      registration: sql<string>`${items.data} ->> 'registration'`,
      owner: sql<string | null>`${items.data} ->> 'owner'`,
      teacher: sql<string | null>`${items.data} ->> 'teacher'`,
      approved: sql<number | null>`${items.data} ->> 'approved'`,
    })
    .from(items)
    .where(contest ? eq(items.contest, contest) : undefined)
    .all()
}
function counts(lineup: Registration[], rows: ReturnType<typeof activity>): ContestCounts {
  const byRegistration = Map.groupBy(rows, (row) => row.registration)
  const pending = rows.filter((row) => row.status === '待核对')
  const members = lineup.reduce((n, t) => n + memberIds(t).length, 0)
  return {
    registrations: lineup.length,
    members,
    teachers: new Set(lineup.flatMap((t) => t.teachers)).size,
    submitted:
      members - lineup.reduce((n, t) => n + progress(t, byRegistration.get(t.id) ?? []).missing.length, 0),
    awardsDone: lineup.filter((t) => t.progress !== '收集中').length,
    pending: {
      expenses: pending.filter((row) => row.type === 'expenses').length,
      awards: pending.filter((row) => row.type === 'awards').length,
    },
    approved: total(rows),
    submissions: rows.length,
  }
}
const personName = sql<string>`${people.data} ->> 'name'`
export function adminRoutes(app: App, s: Store) {
  const { db } = s
  const base = '/api/admin/contests/:id'
  app.get('/api/admin/session', async (req) => req.user)
  app.get('/api/admin/pending', async (): Promise<PendingMaterial[]> =>
    db
      .select({
        id: items.id,
        contest: items.contest,
        type: items.type,
        created: items.created,
        category: sql<string>`${items.data} ->> 'category'`,
        cents: sql<number>`${items.data} ->> 'cents'`,
        submitter: sql<string>`${items.data} ->> '$.snapshot.submitter'`,
        team: sql<string | null>`${items.data} ->> '$.snapshot.team'`,
        owner: sql<string>`${items.data} ->> '$.snapshot.owner'`,
      })
      .from(items)
      .where(eq(items.status, '待核对'))
      .orderBy(desc(items.created), desc(sql`${items}.rowid`))
      .all()
      .map((row) => (row.type === 'expenses' ? { ...row, category: expenseCategory(row.category) } : row)),
  )
  app.get('/api/admin/search-index', async (): Promise<SearchIndex> => ({
    contests: db
      .select({
        id: contests.id,
        name: sql<string>`${contests.data} ->> 'name'`,
        start: sql<string>`${contests.data} ->> 'start'`,
      })
      .from(contests)
      .orderBy(desc(sql`${contests}.rowid`))
      .all(),
    teams: allTeams(s).map(({ id, name, people }) => ({ id, name, people })),
    people: rosterPeople(s).map(({ id, name, number, kind }) => ({ id, name, number, kind })),
  }))
  app.get('/api/admin/contests', async (): Promise<ContestSummary[]> => {
    const byContest = Map.groupBy(allRegistrations(s), (t) => t.contest)
    const submissions = Map.groupBy(activity(s), (item) => item.contest)
    return allContests(s).map(
      ({ id, name, start, location, tags, organizer, slug, solo, expenses, awards }) => ({
        id,
        name,
        start,
        location,
        tags,
        organizer,
        slug,
        solo,
        expenses: { mode: expenses.mode, deadline: expenses.deadline },
        awards: { mode: awards.mode, deadline: awards.deadline },
        counts: counts(byContest.get(id) ?? [], submissions.get(id) ?? []),
      }),
    )
  })
  app.get(base, async (req): Promise<ContestDetails> => {
    const contest = competition(s, path(req).id)
    const organizers = db
      .selectDistinct({ name: sql<string>`${contests.data} ->> 'organizer'` })
      .from(contests)
      .all()
    const summary = counts(allRegistrations(s, contest.id), activity(s, contest.id))
    return {
      contest,
      canDelete: canDeleteContest(s, req.user, contest, summary.submissions),
      organizers: organizers.map((o) => o.name).filter(Boolean),
      counts: summary,
      documents: contestDocuments(s, contest.id),
    }
  })
  app.get(base + '/registrations', async (req): Promise<LineupData> => {
    const c = competition(s, path(req).id)
    const sources = db
      .selectDistinct({ id: contests.id, name: sql<string>`${contests.data} ->> 'name'` })
      .from(contests)
      .innerJoin(registrations, eq(contests.id, registrations.contest))
      .where(and(sql`${contests.id} <> ${c.id}`, sql`${contests.data} ->> 'solo' = ${Number(c.solo)}`))
      .all()
    return {
      sources,
      registrations: allRegistrations(s, c.id),
      receiptRegistrations: db
        .selectDistinct({ id: receipts.registration })
        .from(receipts)
        .where(eq(receipts.contest, c.id))
        .all()
        .map((r) => r.id),
      teams: c.solo ? [] : allTeams(s),
      items: activity(s, c.id).map(({ registration, type, status, owner, teacher }) => ({
        registration,
        type,
        status,
        owner,
        teacher,
      })),
      people: rosterPeople(s),
    }
  })
  app.get(base + '/receipts', async (req): Promise<ReceiptSummary[]> => {
    const { id } = competition(s, path(req).id)
    return db
      .select({ id: receipts.id, team: registrations.name, submitter: personName, created: receipts.created })
      .from(receipts)
      .innerJoin(registrations, eq(registrations.id, receipts.registration))
      .innerJoin(people, eq(people.id, receipts.submitter))
      .where(eq(receipts.contest, id))
      .orderBy(desc(sql`${receipts}.rowid`))
      .all()
  })
  app.get(base + '/summary', async (req): Promise<FinanceData> => {
    const { id } = competition(s, path(req).id)
    const rows = allRegistrations(s, id)
    const groups = Map.groupBy(rows, (row) => row.name)
    const ids = rows.filter((row) => groups.get(row.name)!.length > 1).flatMap(memberIds)
    const members = ids.length
      ? db.select({ id: people.id, name: personName }).from(people).where(inArray(people.id, ids)).all()
      : []
    return {
      registrations: registrationLabels(rows, members),
      items: records(s, 'expenses', id, true).map(
        ({ type, status, registration, owner, category, approved, snapshot }) => ({
          type,
          status,
          registration,
          owner,
          category,
          approved,
          snapshot: { team: snapshot.team, owner: snapshot.owner },
        }),
      ),
    }
  })
  for (const type of types) {
    app.get(`${base}/${type}`, async (req): Promise<ReviewData> => {
      const { id } = competition(s, path(req).id)
      const lineup = allRegistrations(s, id)
      const ids = [...new Set(lineup.flatMap((r) => [...memberIds(r), ...r.teachers]))]
      const rows = records(s, type, id)
      const jobs = type === 'expenses' ? inspect(s, rows) : []
      const byItem = Map.groupBy(jobs, (job) => job.item)
      return {
        registrations: lineup,
        people: db
          .select({ id: people.id, name: personName })
          .from(people)
          .where(inArray(people.id, ids))
          .all(),
        jobs: jobs.map(({ id, status }) => ({ id, status })),
        items: rows.map((row) => {
          const {
            id,
            version,
            registration,
            snapshot,
            category,
            owner,
            teacher,
            cents,
            approved,
            status,
            award,
            date,
          } = row
          const related = byItem.get(id) ?? []
          const result = estimate(related)
          const issues = related.flatMap((job) =>
            [...job.issues, job.corrected ? '' : job.error].filter(Boolean),
          )
          if (type === 'expenses' && !result.partial && result.amount !== cents) issues.push('金额差异')
          const explained = !!row.uploadIssues?.length || row.additions.some((a) => a.uploadIssues?.length)
          return {
            id,
            version,
            registration,
            snapshot,
            category,
            owner,
            teacher,
            cents,
            approved,
            status,
            award,
            date,
            result,
            explained,
            issues: [...new Set(issues)],
          }
        }),
      }
    })
  }
  app.get('/api/admin/items/:id', async (req): Promise<ReviewDetails> => {
    const item = unpack(
      required(
        db
          .select()
          .from(items)
          .where(eq(items.id, param(req)))
          .get(),
      ),
    )
    return { item, jobs: item.type === 'expenses' ? inspect(s, [item]) : [] }
  })
}
