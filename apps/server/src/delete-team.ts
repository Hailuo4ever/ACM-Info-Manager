import { and, eq, inArray, isNull, notInArray, or, sql } from 'drizzle-orm'
import type { TeamDeletion, User } from '@club/shared'
import { check, digest, param, required, type App, type Store } from './core.ts'
import { deletionConfirmation, deleteWithFiles, planFiles } from './delete-files.ts'
import { changes, files, items, jobs, receipts, registrations, teamMembers, teams } from './schema.ts'

function deletionPlan(s: Store, id: string, actor: User) {
  const { db } = s
  const team = required(db.select().from(teams).where(eq(teams.id, id)).get())
  const entries = db
    .select({ id: registrations.id, contest: registrations.contest })
    .from(registrations)
    .where(eq(registrations.team, id))
    .orderBy(registrations.id)
    .all()

  // Review can change attribution without moving the receipt. Only the current
  // registration and two explicit null owners identify a whole-team submission.
  const submissions = db
    .select({ id: items.id, version: items.version, receipt: items.receipt, contest: items.contest })
    .from(items)
    .innerJoin(registrations, eq(registrations.id, sql`${items.data} ->> 'registration'`))
    .where(
      and(
        eq(registrations.team, id),
        eq(registrations.contest, items.contest),
        sql`json_type(${items.data}, '$.owner') = 'null' AND json_type(${items.data}, '$.teacher') = 'null'`,
      ),
    )
    .orderBy(items.id)
    .all()
  check(actor.root || !submissions.length, '已有全队材料的队伍需由主管理员删除')
  const itemIds = submissions.map((row) => row.id)
  const touched = [...new Set(submissions.flatMap((row) => (row.receipt ? [row.receipt] : [])))]
  const shared = db
    .selectDistinct({ receipt: items.receipt })
    .from(items)
    .where(and(inArray(items.receipt, touched), notInArray(items.id, itemIds)))
    .all()
  const retained = new Set(shared.map((row) => row.receipt))
  const expired = touched.filter((receipt) => !retained.has(receipt))

  // Unsubmitted supplements can only be attributed when the entire receipt expires.
  const uploads = db
    .select({
      id: files.id,
      kind: files.kind,
      item: files.item,
      source: files.source,
      document: files.contest,
      job: jobs.status,
    })
    .from(files)
    .leftJoin(jobs, eq(files.id, jobs.file))
    .where(
      or(
        inArray(files.item, itemIds),
        and(
          isNull(files.item),
          eq(files.kind, ''),
          inArray(
            files.scope,
            expired.map((rid) => 'r/' + rid),
          ),
        ),
      ),
    )
    .orderBy(files.id)
    .all()
  const contests = new Map(submissions.map((row) => [row.id, row.contest]))
  for (const file of uploads)
    check(
      file.document === null && (!file.item || file.source === contests.get(file.item)),
      '附件关联异常，请检查队伍文件',
      409,
    )
  const { paths, bytes, stamps } = planFiles(s, uploads)
  const preview: TeamDeletion = {
    token: digest(JSON.stringify([actor.id, team, entries, submissions, expired, stamps])),
    name: team.name,
    version: team.version,
    registrations: entries.length,
    submissions: submissions.length,
    receipts: expired.length,
    files: paths.length,
    bytes,
  }
  return { preview, paths, itemIds, expired, fileIds: uploads.map((f) => f.id) }
}

export function teamDeletionRoutes(app: App, s: Store) {
  const { db } = s
  const route = '/api/admin/teams/:id/delete'
  app.get(route, async (req) => deletionPlan(s, param(req), req.user).preview)
  app.post(route, async (req) => {
    const id = param(req)
    const { token } = deletionConfirmation.parse(req.body)
    return deleteWithFiles(s, req, () => {
      const { preview, paths, itemIds, expired, fileIds } = deletionPlan(s, id, req.user)
      check(token === preview.token, '队伍或材料已变化，请重新确认删除范围', 409)
      db.delete(changes).where(inArray(changes.item, itemIds)).run()
      db.delete(jobs).where(inArray(jobs.item, itemIds)).run()
      db.delete(files).where(inArray(files.id, fileIds)).run()
      db.delete(items).where(inArray(items.id, itemIds)).run()
      db.delete(receipts).where(inArray(receipts.id, expired)).run()
      // ON DELETE SET NULL keeps the historical roster and personal materials intact.
      db.delete(teamMembers).where(eq(teamMembers.team, id)).run()
      db.delete(teams).where(eq(teams.id, id)).run()
      s.log(
        req.user,
        `删除队伍 #${id} ${preview.name} · ${preview.submissions} 组全队材料 · ${preview.receipts} 张回执 · ${preview.files} 个文件`,
      )
      return paths
    })
  })
}
