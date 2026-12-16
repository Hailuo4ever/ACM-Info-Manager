import { hash, verify } from 'argon2'
import { eq, and, gt, desc, sql } from 'drizzle-orm'
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { id, label, text, z, type User } from '@club/shared'
import { users, sessions } from './schema.ts'
import { check, required, digest, param, secret, type App, type Store } from './core.ts'
export const cookie = {
  path: '/',
  httpOnly: true,
  sameSite: 'lax' as const,
  secure: process.env.SECURE_COOKIE === '1',
}
const password = z.string().min(8, '密码至少 8 位').max(128)
const invoiceSettings = z.object({ school: text, tax: text })
const available = and(eq(users.deleted, false), eq(users.disabled, false))
export async function auth(app: App, s: Store, initial?: string) {
  const { db } = s
  if (!db.select().from(users).get()) {
    const pass = initial || secret().slice(0, 20)
    const encoded = await hash(password.parse(pass))
    if (!initial) writeFileSync(join(s.dir, 'initial-password.txt'), pass, { mode: 0o600, flag: 'wx' })
    db.insert(users).values({ login: 'admin', root: true, hash: encoded }).run()
  }
  app.addHook('onRequest', async (req, res) => {
    res.header('Referrer-Policy', 'no-referrer')
    const route = req.routeOptions.url || ''
    if (!route.startsWith('/api/')) return
    res.header('Cache-Control', 'no-store')
    if (!['GET', 'HEAD'].includes(req.method)) check(req.headers['x-club'] === '1', '请从本站提交')
    if (route.startsWith('/api/public/') || route === '/api/auth/login') return
    const admin = db
      .select({ id: users.id, login: users.login, root: users.root })
      .from(users)
      .innerJoin(sessions, eq(sessions.user, users.id))
      .where(
        and(eq(sessions.token, digest(req.cookies.sid || '')), gt(sessions.expires, Date.now()), available),
      )
      .get()
    check(admin, '请登录管理员账号', 401)
    req.user = admin
  })
  app.post('/api/auth/login', async (req, res) => {
    const input = z.object({ login: label, password: z.string().max(128) }).parse(req.body)
    const a = db
      .select()
      .from(users)
      .where(and(eq(users.login, input.login), available))
      .get()
    check(a && (await verify(a.hash, input.password)), '账号或密码错误', 401)
    check(
      db
        .select()
        .from(users)
        .where(and(eq(users.id, a.id), eq(users.hash, a.hash), available))
        .get(),
    )
    const token = secret()
    db.insert(sessions)
      .values({ token: digest(token), user: a.id, expires: Date.now() + 604800000 })
      .run()
    res.setCookie('sid', token, { ...cookie, maxAge: 604800 })
    return { ok: true }
  })
  app.post('/api/auth/logout', async (req, res) => {
    db.delete(sessions)
      .where(eq(sessions.token, digest(req.cookies.sid!)))
      .run()
    res.clearCookie('sid', { path: '/' })
    return { ok: true }
  })
  app.post('/api/auth/password', async (req) => {
    const input = z.object({ current: z.string(), password }).parse(req.body)
    const admin = required(
      db
        .select()
        .from(users)
        .where(and(eq(users.id, req.user.id), available))
        .get(),
    )
    check(await verify(admin.hash, input.current), '原密码错误', 400)
    const encoded = await hash(input.password)
    check(
      db
        .update(users)
        .set({ hash: encoded })
        .where(and(eq(users.id, admin.id), eq(users.hash, admin.hash), available))
        .run().changes,
    )
    db.delete(sessions).where(eq(sessions.user, admin.id)).run()
    return { ok: true }
  })
  app.get('/api/admin/settings', async (req) => ({
    school: s.setting('school') || '',
    tax: s.setting('tax') || '',
    backup: s.setting('backup')?.replace(/失败[\s\S]*/, '失败') || '尚未备份',
    accounts: req.user.root
      ? db
          .select({ id: users.id, login: users.login, disabled: users.disabled, root: users.root })
          .from(users)
          .where(eq(users.deleted, false))
          .orderBy(desc(users.root), sql`${users}.rowid`)
          .all()
      : [],
  }))

  function updateAccount(actor: User, target: string, action: '启用' | '停用' | '删除') {
    check(actor.root && actor.id !== target)
    return db.transaction(() => {
      // Keep the actor ID for existing submissions and audit records, even if the login is reused.
      const change =
        action === '删除' ? { deleted: true, disabled: true, hash: '' } : { disabled: action === '停用' }
      const account = db
        .update(users)
        .set(change)
        .where(and(eq(users.id, target), eq(users.root, false), eq(users.deleted, false)))
        .returning({ login: users.login })
        .get()
      check(account, '管理员账号不存在或已删除', 404)
      if (change.disabled) db.delete(sessions).where(eq(sessions.user, target)).run()
      s.log(actor, `${action}管理员 ${account.login} #${target}`)
      return { ok: true }
    })
  }
  app.post('/api/admin/accounts/:id/delete', async (req) => updateAccount(req.user, param(req), '删除'))
  app.post('/api/admin/accounts', async (req) => {
    check(req.user.root)
    const input = z
      .union([z.object({ id, disabled: z.boolean() }), z.object({ login: label, password })])
      .parse(req.body)
    if ('id' in input) return updateAccount(req.user, input.id, input.disabled ? '停用' : '启用')
    const encoded = await hash(input.password)
    return db.transaction(() => {
      const account = db
        .insert(users)
        .values({ login: input.login, hash: encoded })
        .onConflictDoNothing()
        .returning({ id: users.id })
        .get()
      check(account, '该登录账号已存在', 409)
      s.log(req.user, `新增管理员 ${input.login} #${account.id}`)
      return { ok: true }
    })
  })
  app.post('/api/admin/settings', async (req) => {
    const { school, tax, previous } = invoiceSettings
      .extend({ previous: invoiceSettings.optional() })
      .parse(req.body)
    return db.transaction(() => {
      if (previous) {
        check(
          previous.school === (s.setting('school') || '') && previous.tax === (s.setting('tax') || ''),
          '核对信息已更新，请重新载入后再编辑',
          409,
        )
      }
      s.set('school', school)
      s.set('tax', tax.toUpperCase())
      s.log(req.user, '更新发票核对配置')
      return { ok: true }
    })
  })
}
