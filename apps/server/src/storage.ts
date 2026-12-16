import { lstatSync, readdirSync, statfsSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import { eq, ne, sql } from 'drizzle-orm'
import {
  localTime,
  z,
  type StorageDeletion,
  type StorageFile,
  type StorageReport,
  type User,
} from '@club/shared'
import { check, digest, required, type App, type Store } from './core.ts'
import { changes, contests, files, items, jobs } from './schema.ts'

type Target = { file: StorageFile; path: string; upload?: string }

function inventory(s: Store) {
  const disk = statfsSync(s.dir)
  const report: StorageReport = {
    total: disk.blocks * disk.bsize,
    available: disk.bavail * disk.bsize,
    uploads: 0,
    backups: 0,
    database: 0,
    contests: [],
    files: [],
  }
  const targets = new Map<string, Target>()
  const entries = s.db
    .select({
      id: files.id,
      name: files.name,
      created: files.created,
      kind: files.kind,
      source: files.source,
      document: files.contest,
      item: files.item,
      version: items.version,
      status: items.status,
      participant: sql<
        string | null
      >`coalesce(${items.data} ->> '$.snapshot.team', ${items.data} ->> '$.snapshot.names[0]')`,
      job: jobs.status,
    })
    .from(files)
    .leftJoin(items, eq(files.item, items.id))
    .leftJoin(jobs, eq(files.id, jobs.file))
    .where(ne(files.kind, '已清理'))
    .all()
  const uploads = new Map(entries.map((f) => [f.id, f]))
  report.contests = s.db
    .select({ id: contests.id, name: sql<string>`${contests.data} ->> 'name'` })
    .from(contests)
    .all()

  // The client selects a version of a listed file. It never specifies a filesystem path.
  for (const folder of ['uploads', 'backups', 'database'] as const) {
    const dir = join(s.dir, folder)
    for (const name of readdirSync(dir)) {
      const path = join(dir, name)
      const stat = lstatSync(path, { throwIfNoEntry: false })
      if (!stat?.isFile()) continue
      const bytes = stat.size
      report[folder] += bytes
      if (folder === 'database') continue
      const stamp = [folder, name, bytes, stat.mtimeMs]
      if (folder === 'backups') {
        if (!/^[0-9]+-[0-9a-f]{6}\.zip$/.test(name)) continue
        const key = digest(JSON.stringify(stamp))
        targets.set(key, { path, file: { key, name, bytes, kind: '备份', created: localTime(stat.mtimeMs) } })
        continue
      }
      const row = uploads.get(name)
      if (!row) continue
      const key = digest(JSON.stringify([...stamp, row.kind, row.item, row.version, row.document]))
      const file: StorageFile = {
        key,
        name: row.name,
        bytes,
        created: row.created,
        contest: row.source ?? undefined,
        kind: (row.kind || '临时附件') as StorageFile['kind'],
        item: row.item ?? undefined,
        participant: row.participant ?? undefined,
        status: row.status ?? undefined,
        busy: s.readingUploads.has(row.id) || row.job === '识别中' || row.job === '排队',
      }
      targets.set(key, { path, file, upload: row.id })
    }
  }
  report.files = Array.from(targets.values(), (target) => target.file).sort((a, b) => b.bytes - a.bytes)
  return { report, targets }
}

function removeFile(s: Store, user: User, { upload, file, path }: Target) {
  const { db } = s
  const reason = `清理${file.kind} · ${file.name}（${file.bytes} 字节）`
  db.transaction(() => {
    if (file.item && upload) {
      const row = required(db.select().from(items).where(eq(items.id, file.item)).get())
      const attachments = row.data.files.map((f) => (f.id === upload ? { ...f, deleted: true } : f))
      db.insert(changes)
        .values({
          item: row.id,
          actor: user.login,
          time: localTime(),
          reason,
          before: row.data,
          status: row.status,
        })
        .run()
      db.update(items)
        .set({ data: { ...row.data, files: attachments }, version: row.version + 1 })
        .where(eq(items.id, row.id))
        .run()
      db.update(files).set({ kind: '已清理', recognition: null }).where(eq(files.id, upload)).run()
    } else if (upload) {
      db.delete(files).where(eq(files.id, upload)).run()
    }
    s.log(user, file.item ? `材料 #${file.item} · ${reason}` : reason)
    // An OS error (e.g. a locked file) rolls back this file's record and audit entry.
    unlinkSync(path)
  })
}

export function storageRoutes(app: App, s: Store) {
  app.get('/api/admin/storage', async (req) => {
    check(req.user.root)
    return inventory(s).report
  })
  app.post('/api/admin/storage/delete', async (req): Promise<StorageDeletion> => {
    check(req.user.root)
    const { keys } = z.object({ keys: z.array(z.string().regex(/^[0-9a-f]{64}$/)).min(1) }).parse(req.body)
    check(!s.activeArchives, '正在备份或导出文件，请稍后重试', 409)
    const { targets } = inventory(s)
    const selected = [...new Set(keys)].map((key) => {
      const target = targets.get(key)
      check(target && !target.file.busy, '文件状态已变化，请刷新后重新选择', 409)
      return target
    })
    const result: StorageDeletion = { deleted: 0, bytes: 0, failed: [] }
    for (const target of selected) {
      try {
        removeFile(s, req.user, target)
        result.deleted++
        result.bytes += target.file.bytes
      } catch (error) {
        req.log.error(error)
        result.failed.push(target.file.name)
      }
    }
    return result
  })
}
