import { and, desc, eq, sql } from 'drizzle-orm'
import type { FastifyRequest, FastifyReply } from 'fastify'
import { localTime, z, label, type Registration } from '@club/shared'
import { cookie } from './auth.ts'
import { check, required, secret, digest, param, type Store, type App } from './core.ts'
import { competition } from './contests.ts'
import { receipts, items, unpack } from './schema.ts'

const receiptName = (id: string) => `collection_${id}`
export const remember = (res: FastifyReply, id: string, token: string) =>
  res.setCookie(receiptName(id), token, { ...cookie, maxAge: 365 * 86400 })
export function hasReceipt(req: FastifyRequest, r: typeof receipts.$inferSelect) {
  return digest(req.cookies[receiptName(r.id)] || '') === r.token
}
export function authorize(s: Store, req: FastifyRequest, rid: string) {
  const receipt = required(s.db.select().from(receipts).where(eq(receipts.id, rid)).get())
  check(hasReceipt(req, receipt), '请使用对应的私密回执')
  return receipt
}

export function receiptForSubmitter(s: Store, req: FastifyRequest, t: Registration, submitter: string) {
  const known = s.db
    .select()
    .from(receipts)
    .where(and(eq(receipts.registration, t.id), eq(receipts.submitter, submitter)))
    .all()
    .find((r) => hasReceipt(req, r))
  const token = known ? req.cookies[receiptName(known.id)]! : secret()
  const id =
    known?.id ??
    s.db
      .insert(receipts)
      .values({
        contest: t.contest,
        registration: t.id,
        submitter,
        token: digest(token),
        created: localTime(),
      })
      .returning()
      .get().id
  return { id, token }
}
export function receiptRoutes(app: App, s: Store) {
  const { db } = s
  app.post('/api/public/receipts/open', async (req, res) => {
    const token = z.object({ token: label }).parse(req.body).token
    const r = required(
      db
        .select()
        .from(receipts)
        .where(eq(receipts.token, digest(token)))
        .get(),
    )
    remember(res, r.id, token)
    return { id: r.id }
  })
  app.get('/api/public/receipts/:id', async (req) => {
    const r = authorize(s, req, param(req)),
      c = competition(s, r.contest)
    const rows = db
      .select()
      .from(items)
      .where(eq(items.receipt, r.id))
      .orderBy(desc(sql`${items}.rowid`))
      .all()
      .map(unpack)
    const first = required(rows[0])
    return {
      id: r.id,
      name: c.name,
      slug: c.slug,
      expenses: c.expenses,
      awards: c.awards,
      team: first.snapshot.team,
      person: first.snapshot.submitter,
      items: rows.map(
        ({
          id,
          type,
          category,
          created,
          status,
          files,
          note,
          reason,
          cents,
          approved,
          snapshot,
          additions,
          version,
        }) => ({
          id,
          type,
          category,
          created,
          status,
          files,
          note,
          reason,
          cents,
          approved,
          owner: snapshot.owner,
          additions,
          version,
        }),
      ),
    }
  })
  app.post('/api/admin/receipts/:id/reissue', async (req) => {
    const token = secret()
    check(
      db
        .update(receipts)
        .set({ token: digest(token) })
        .where(eq(receipts.id, param(req)))
        .run().changes,
      '回执不存在',
      404,
    )
    s.log(req.user, `重发回执 #${param(req)}`)
    return { token }
  })
}
