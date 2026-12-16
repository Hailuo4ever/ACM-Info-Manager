import {
  createWriteStream,
  renameSync,
  unlinkSync,
  existsSync,
  readFileSync,
  writeFileSync,
  mkdirSync,
  mkdtempSync,
  cpSync,
} from 'node:fs'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import archiver from 'archiver'
import AdmZip from 'adm-zip'
import Database from 'better-sqlite3'
import { fileId } from '@club/shared'
import { ne } from 'drizzle-orm'
import { files } from './schema.ts'
import { check, digest, secret, type Store, open, readKey } from './core.ts'
import { filePath } from './attachments.ts'

export async function backup(s: Store, beforeRestore = false) {
  const name = join(s.dir, 'backups', `${Date.now()}-${secret().slice(0, 6)}.zip`)
  const tmp = name + '.sqlite'
  s.sqlite.prepare('VACUUM INTO ?').run(tmp)
  const zip = archiver('zip')
  zip.on('warning', (e) => zip.destroy(e))
  const writing = pipeline(zip, createWriteStream(name + '.partial'))
  zip.file(tmp, { name: 'club.sqlite' })
  zip.append('collection-1', { name: 'version' })
  for (const f of s.db.select({ id: files.id }).from(files).where(ne(files.kind, '已清理')).all()) {
    if (beforeRestore && !existsSync(filePath(s, f.id))) continue
    zip.file(filePath(s, f.id), { name: `uploads/${f.id}` })
  }
  s.activeArchives++
  try {
    await Promise.all([zip.finalize(), writing])
    renameSync(name + '.partial', name)
    return name
  } finally {
    s.activeArchives--
    unlinkSync(tmp)
  }
}
async function preserveCurrent(source: Store | string) {
  const dir = typeof source === 'string' ? source : source.dir
  const target = join(dir, 'database/club.sqlite')
  if (!existsSync(target)) return
  let current: Store
  try {
    current = typeof source === 'string' ? open(dir) : source
  } catch (error) {
    if (!(error instanceof Database.SqliteError) || !['SQLITE_NOTADB', 'SQLITE_CORRUPT'].includes(error.code))
      throw error
    // A damaged database cannot be vacuumed. Preserve its raw files separately.
    const saved = mkdtempSync(join(dir, 'backups', 'damaged-'))
    cpSync(join(dir, 'database'), join(saved, 'database'), { recursive: true })
    cpSync(join(dir, 'uploads'), join(saved, 'uploads'), { recursive: true })
    for (const suffix of ['-wal', '-shm', '-journal']) {
      if (existsSync(target + suffix)) renameSync(target + suffix, join(saved, 'detached' + suffix))
    }
    return
  }
  try {
    await backup(current, true)
  } finally {
    current.sqlite.close()
  }
}

export async function restore(source: Store | string, path: string) {
  const dir = typeof source === 'string' ? source : source.dir
  const fingerprint = digest(readKey(dir))
  const zip = new AdmZip(path)
  check(zip.readAsText('version') === 'collection-1', '备份版本不匹配')
  for (const sub of ['database', 'uploads', 'backups']) mkdirSync(join(dir, sub), { recursive: true })
  const target = join(dir, 'database/club.sqlite')
  const tmp = join(dir, '.restore-' + secret() + '.tmp')
  writeFileSync(tmp, zip.readFile('club.sqlite')!, { flag: 'wx' })
  let incoming: Database.Database | undefined
  try {
    incoming = new Database(tmp)
    check(incoming.pragma('integrity_check', { simple: true }) === 'ok', '备份损坏')
    check(!incoming.prepare('PRAGMA foreign_key_check').get(), '备份关联异常')
    check(
      (incoming.prepare("select value from settings where name='key'").get() as { value: string }).value ===
        fingerprint,
      '请提供原 field.key',
    )
    const rows = incoming.prepare("select id,digest from files where kind <> '已清理'").all() as {
      id: string
      digest: string
    }[]
    for (const item of rows) {
      check(fileId.safeParse(item.id).success)
      const data = zip.readFile(`uploads/${item.id}`)
      check(data && digest(data) === item.digest, '附件缺失或损坏')
    }
    incoming.exec('DELETE FROM sessions; PRAGMA wal_checkpoint(TRUNCATE)')
    incoming.close()
    await preserveCurrent(source)
    for (const item of rows) {
      const file = filePath({ dir }, item.id)
      if (existsSync(file) && digest(readFileSync(file)) === item.digest) continue
      const staging = file + '.' + secret() + '.tmp'
      writeFileSync(staging, zip.readFile(`uploads/${item.id}`)!, { flag: 'wx' })
      renameSync(staging, file)
    }
    renameSync(tmp, target)
  } finally {
    if (incoming?.open) incoming.close()
    if (existsSync(tmp)) unlinkSync(tmp)
  }
}
