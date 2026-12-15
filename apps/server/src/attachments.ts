import { and, eq, isNull, lt } from 'drizzle-orm'
import { createReadStream, writeFileSync, unlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import type { FastifyRequest } from 'fastify'
import { localTime, z, type Kind, type Material } from '@club/shared'
import { check, required, digest, path, secret, type Store, type App } from './core.ts'
import { files, items, jobs } from './schema.ts'
import { authorize } from './receipts.ts'

export const filePath = (s: Pick<Store, 'dir'>, id: string) => join(s.dir, 'uploads', id)
export function verifyKinds(type: Kind, list: Material[]) {
  check(
    list.every((f) => (type === 'awards' ? f.kind === '证书' : f.kind !== '证书')),
    '附件分类错误',
    400,
  )
}
export function attach(s: Store, scope: string, batch: string, list: Material[], item: number) {
  for (const part of list) {
    const f = required(s.db.select().from(files).where(eq(files.id, part.id)).get())
    check(
      f.scope === scope && f.batch === batch && f.name === part.name && !f.item,
      '附件与本次提交不匹配',
      409,
    )
    s.db.update(files).set({ item, kind: part.kind }).where(eq(files.id, f.id)).run()
    if (part.kind === '发票')
      s.db.insert(jobs).values({ file: f.id, item, status: '排队', error: '', tries: 0, original: [] }).run()
  }
}

export function clearTemporary(s: Store) {
  const stale = s.db
    .select()
    .from(files)
    .where(and(isNull(files.item), lt(files.created, localTime(Date.now() - 86400000))))
    .all()
  for (const f of stale) {
    const p = filePath(s, f.id)
    if (existsSync(p)) unlinkSync(p)
    s.db.delete(files).where(eq(files.id, f.id)).run()
  }
}

export async function upload(s: Store, req: FastifyRequest, scope: string) {
  const { batch } = z.object({ batch: z.uuid() }).parse(req.query)
  const file = required(await req.file()),
    content = await file.toBuffer()
  const name = file.filename
    .replace(/[\\/\x00-\x1f]/g, '_')
    .trim()
    .slice(-180)
  const formats: [string, string, RegExp][] = [
    ['255044462d', 'application/pdf', /\.pdf$/i],
    ['89504e470d0a1a0a', 'image/png', /\.png$/i],
    ['ffd8ff', 'image/jpeg', /\.jpe?g$/i],
  ]
  const match = formats.find(
    ([magic, , ext]) => content.subarray(0, 8).toString('hex').startsWith(magic) && ext.test(name),
  )
  check(match, '请上传有效的 PDF、JPG 或 PNG', 400)
  const id = secret()
  writeFileSync(filePath(s, id), content, { flag: 'wx' })
  try {
    s.db
      .insert(files)
      .values({
        scope,
        batch,
        id,
        name,
        digest: digest(content),
        created: localTime(),
        kind: '',
        mime: match[1],
      })
      .run()
  } catch (error) {
    unlinkSync(filePath(s, id))
    throw error
  }
  return { id, name }
}

export function fileRoutes(app: App, s: Store) {
  const { db } = s
  for (const access of ['public', 'admin'])
    app.get(`/api/${access}/files/:id`, async (req, res) => {
      const f = required(
        db
          .select()
          .from(files)
          .where(eq(files.id, path(req).id))
          .get(),
      )
      if (access === 'public') {
        if (f.item)
          authorize(s, req, required(db.select().from(items).where(eq(items.id, f.item)).get()?.receipt))
        else check(f.batch === (req.query as { batch: string }).batch && !f.scope.startsWith('a/'))
      }
      return res
        .type(f.mime)
        .header('X-Content-Type-Options', 'nosniff')
        .header('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(f.name)}`)
        .send(createReadStream(filePath(s, f.id)))
    })
}
