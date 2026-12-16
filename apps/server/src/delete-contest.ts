import { existsSync, lstatSync, renameSync, unlinkSync } from 'node:fs'
import { eq, inArray } from 'drizzle-orm'
import { fileId, z, type ContestDeletion, type User } from '@club/shared'
import { filePath } from './attachments.ts'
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
  const paths: string[] = []
  let bytes = 0
  const stamps = uploads.map((file) => {
    check(
      fileId.safeParse(file.id).success &&
        (!file.document || file.document === id) &&
        (!file.attached || file.attached === id),
      '附件关联异常，请检查比赛文件',
      409,
    )
    check(file.job !== '识别中' && !s.readingUploads.has(file.id), '正在识别本场材料，请稍后重试', 409)
    const original = filePath(s, file.id)
    const stat = lstatSync(original, { throwIfNoEntry: false })
    check(!stat || stat.isFile(), '附件路径异常，请检查比赛文件', 409)
    if (stat) {
      paths.push(original)
      bytes += stat.size
    }
    return [file.id, file.kind, stat?.size, stat?.mtimeMs]
  })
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
    const { token } = z.object({ token: z.string().length(64) }).parse(req.body)
    check(!s.activeArchives, '正在备份或导出文件，请稍后重试', 409)
    const staged: string[] = []
    try {
      db.transaction(
        () => {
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
          for (const file of paths) {
            check(!existsSync(file + '.deleting'), '文件正在清理，请稍后重试', 409)
            renameSync(file, file + '.deleting')
            staged.push(file)
          }
        },
        { behavior: 'immediate' },
      )
    } catch (error) {
      for (const file of staged) renameSync(file + '.deleting', file)
      throw error
    }
    let pending = 0
    for (const file of staged) {
      try {
        unlinkSync(file + '.deleting')
      } catch (error) {
        req.log.error(error)
        pending++
      }
    }
    return { ok: true, pending }
  })
}
