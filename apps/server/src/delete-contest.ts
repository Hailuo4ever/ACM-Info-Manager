import { eq, inArray } from 'drizzle-orm'
import type { ContestDeletion, User } from '@club/shared'
import { deletionConfirmation, deleteWithFiles, planFiles } from './delete-files.ts'
import { canDeleteContest, competition } from './contests.ts'
import { allRegistrations } from './registrations.ts'
import { check, digest, path, type App, type Store } from './core.ts'
import { changes, coaches, contests, files, items, jobs, receipts, registrations, roster } from './schema.ts'

function deletionPlan(s: Store, id: string, actor: User) {
  const { db } = s
  const contest = competition(s, id)
  const entries = allRegistrations(s, id)
  const submissions = db
    .select({ id: items.id, version: items.version })
    .from(items)
    .where(eq(items.contest, id))
    .orderBy(items.id)
    .all()
  check(canDeleteContest(s, actor, contest, submissions.length), '已有材料或附件的比赛需由主管理员删除')
  const issued = db
    .select({ id: receipts.id })
    .from(receipts)
    .where(eq(receipts.contest, id))
    .orderBy(receipts.id)
    .all()
  const uploads = db
    .select({
      id: files.id,
      kind: files.kind,
      job: jobs.status,
      document: files.contest,
      attached: items.contest,
    })
    .from(files)
    .leftJoin(jobs, eq(files.id, jobs.file))
    .leftJoin(items, eq(files.item, items.id))
    .where(eq(files.source, id))
    .orderBy(files.id)
    .all()
  for (const file of uploads)
    check(
      (!file.document || file.document === id) && (!file.attached || file.attached === id),
      '附件关联异常，请检查比赛文件',
      409,
    )
  const { paths, bytes, stamps } = planFiles(s, uploads)
  const preview: ContestDeletion = {
    token: digest(JSON.stringify([actor.id, contest, entries, submissions, issued, stamps])),
    registrations: entries.length,
    submissions: submissions.length,
    receipts: issued.length,
    files: paths.length,
    bytes,
  }
  return { preview, paths, contest }
}

export function deletionRoutes(app: App, s: Store) {
  const { db } = s
  const route = '/api/admin/contests/:id/delete'
  app.get(route, async (req) => deletionPlan(s, path(req).id, req.user).preview)
  app.post(route, async (req) => {
    const id = path(req).id
    const { token } = deletionConfirmation.parse(req.body)
    return deleteWithFiles(s, req, () => {
      const { preview, paths, contest } = deletionPlan(s, id, req.user)
      check(token === preview.token, '比赛数据已变化，请重新确认删除范围', 409)
      const submissions = db.select({ id: items.id }).from(items).where(eq(items.contest, id))
      const entries = db
        .select({ id: registrations.id })
        .from(registrations)
        .where(eq(registrations.contest, id))
      db.delete(changes).where(inArray(changes.item, submissions)).run()
      db.delete(jobs).where(inArray(jobs.item, submissions)).run()
      db.delete(files).where(eq(files.source, id)).run()
      db.delete(items).where(eq(items.contest, id)).run()
      db.delete(receipts).where(eq(receipts.contest, id)).run()
      db.delete(coaches).where(inArray(coaches.registration, entries)).run()
      db.delete(roster).where(eq(roster.contest, id)).run()
      db.delete(registrations).where(eq(registrations.contest, id)).run()
      db.delete(contests).where(eq(contests.id, id)).run()
      s.log(
        req.user,
        `删除比赛 #${id} ${contest.name} · ${preview.registrations} 条参赛记录 · ${preview.submissions} 组材料 · ${preview.receipts} 张回执 · ${paths.length} 个文件`,
      )
      return paths
    })
  })
}
