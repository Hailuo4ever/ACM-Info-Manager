import { createHash, randomBytes, createCipheriv, createDecipheriv } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { eq } from 'drizzle-orm'
import { localTime, randomId, type User } from '@club/shared'
import * as tables from './schema.ts'
import { renameUploads } from './filenames.ts'
import { recoverPendingFiles } from './pending-files.ts'
import type { FastifyInstance, FastifyRequest } from 'fastify'

export function check(ok: unknown, message = '没有操作权限', status = 403): asserts ok {
  if (!ok) throw Object.assign(Error(message), { statusCode: status })
}
export function required<T>(item: T | null | undefined): T {
  check(item != null, '记录不存在', 404)
  return item
}
export const secret = () => randomBytes(32).toString('hex')
export const digest = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
export function readKey(dir: string) {
  const key = Buffer.from(readFileSync(join(dir, 'field.key'), 'utf8').trim(), 'hex')
  check(key.length === 32, 'field.key 应为 32 字节密钥', 500)
  return key
}
export function open(dir: string) {
  for (const sub of ['uploads', 'backups', 'database']) mkdirSync(join(dir, sub), { recursive: true })
  const keyPath = join(dir, 'field.key')
  if (!existsSync(keyPath) && !existsSync(join(dir, 'database/club.sqlite')))
    writeFileSync(keyPath, secret(), { mode: 0o600, flag: 'wx' })
  const key = readKey(dir)
  const sqlite = new Database(join(dir, 'database/club.sqlite'))
  try {
    return initialize(dir, key, sqlite)
  } catch (error) {
    sqlite.close()
    throw error
  }
}
function initialize(dir: string, key: Buffer, sqlite: Database.Database) {
  sqlite.pragma('journal_mode = WAL')
  sqlite.function('random_id', randomId)
  const db = drizzle(sqlite, { schema: tables })
  sqlite.pragma('foreign_keys = OFF')
  migrate(db, { migrationsFolder: join(import.meta.dirname, '../migrations') })
  sqlite.pragma('foreign_keys = ON')
  check(!sqlite.prepare('PRAGMA foreign_key_check').get(), '数据库关联异常', 500)
  function log(user: User, action: string) {
    db.insert(tables.logs).values({ user: user.id, action, created: localTime() }).run()
  }
  function encrypt(value: string) {
    if (!value) return ''
    const iv = randomBytes(12),
      cipher = createCipheriv('aes-256-gcm', key, iv)
    const data = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()])
    return Buffer.concat([iv, cipher.getAuthTag(), data]).toString('base64')
  }
  function decrypt(value: string) {
    if (!value) return ''
    const b = Buffer.from(value, 'base64'),
      cipher = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
    cipher.setAuthTag(b.subarray(12, 28))
    return Buffer.concat([cipher.update(b.subarray(28)), cipher.final()]).toString('utf8')
  }
  function setting(name: string) {
    return db.select().from(tables.settings).where(eq(tables.settings.name, name)).get()?.value
  }
  function set(name: string, value: string) {
    db.insert(tables.settings)
      .values({ name, value })
      .onConflictDoUpdate({ target: tables.settings.name, set: { value } })
      .run()
  }
  if (!setting('key')) set('key', digest(key))
  check(setting('key') === digest(key), 'field.key 与数据库不匹配', 500)
  sqlite.transaction(() => recoverPendingFiles(dir, sqlite)).immediate()
  const renameScope = setting('renameUploads')
  if (renameScope) renameUploads(sqlite, renameScope === '1')
  return {
    db,
    sqlite,
    dir,
    log,
    encrypt,
    decrypt,
    setting,
    set,
    activeArchives: 0,
    readingUploads: new Set<string>(),
  }
}
export type Store = ReturnType<typeof open>
export type App = FastifyInstance
declare module 'fastify' {
  interface FastifyRequest {
    user: User
  }
}
export const path = (req: FastifyRequest) => req.params as Record<string, string>
export const param = (req: FastifyRequest) => path(req).id
