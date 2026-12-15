import Fastify from 'fastify'
import cookies from '@fastify/cookie'
import multipart from '@fastify/multipart'
import serve from '@fastify/static'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import cron from 'node-cron'
import { localTime, z, type Board } from '@club/shared'
import { open } from './core.ts'
import { receipts } from './schema.ts'
import { auth } from './auth.ts'
import { allContests, allTeams, contestRoutes } from './contests.ts'
import { directory, directoryRoutes } from './directory.ts'
import { collectionRoutes, allItems } from './collection.ts'
import { recognitionRoutes, inspect } from './recognition.ts'
import { exportRoutes } from './exports.ts'
import { fileRoutes, clearTemporary } from './attachments.ts'
import { receiptRoutes } from './receipts.ts'
import { backup } from './backup.ts'
export async function build(dir: string, initial?: string, jobs = false) {
  const app = Fastify({ bodyLimit: 8 * 1024 * 1024 }),
    s = open(dir)
  app.addHook('onClose', async () => {
    s.sqlite.close()
  })
  await app.register(cookies)
  await app.register(multipart, { limits: { fileSize: 20 * 1024 * 1024, files: 1 } })
  app.setErrorHandler((err, req, res) => {
    const e = err as Error & { statusCode?: number; code?: string }
    if (e instanceof z.ZodError) {
      const issue = e.issues[0]
      return res.code(400).send({ message: `${issue.path.join('.')} ${issue.message}` })
    }
    if (e.code?.startsWith('SQLITE_CONSTRAINT'))
      return res.code(409).send({ message: '记录冲突，请检查编号、短地址、队名或重复队员' })
    if (e.statusCode && e.statusCode < 500)
      return res.code(e.statusCode).send({ message: e.statusCode === 413 ? '文件不能超过 20 MB' : e.message })
    console.error(req.method, req.routeOptions.url, e.message)
    return res.code(500).send({ message: '服务出错，请查看运行日志' })
  })
  await auth(app, s, initial)
  app.get('/api/admin/board', async (req): Promise<Board> => {
    const items = allItems(s)
    return {
      user: req.user,
      contests: allContests(s),
      teams: allTeams(s),
      people: directory(s),
      items,
      jobs: inspect(s, items),
      school: s.setting('school') || '',
      tax: s.setting('tax') || '',
      backup: s.setting('backup')?.replace(/失败[\s\S]*/, '失败') || '尚未备份',
      receipts: s.db
        .select({
          id: receipts.id,
          team: receipts.team,
          submitter: receipts.submitter,
          created: receipts.created,
        })
        .from(receipts)
        .all(),
    }
  })
  directoryRoutes(app, s)
  contestRoutes(app, s)
  fileRoutes(app, s)
  receiptRoutes(app, s)
  collectionRoutes(app, s)
  recognitionRoutes(app, s, jobs)
  exportRoutes(app, s)
  if (jobs) {
    const task = cron.schedule(
      '0 3 * * *',
      async () => {
        try {
          clearTemporary(s)
          await backup(s)
          s.set('backup', localTime() + ' 成功')
        } catch (e) {
          s.set('backup', localTime() + ' 失败 · ' + (e as Error).message)
        }
      },
      { timezone: 'Asia/Shanghai', noOverlap: true },
    )
    app.addHook('onClose', async () => {
      await task.destroy()
    })
  }
  const root = resolve(import.meta.dirname, '../../web/dist')
  if (existsSync(root)) {
    await app.register(serve, { root })
    app.setNotFoundHandler((req, res) =>
      req.method === 'GET' && !req.url.startsWith('/api/')
        ? res.sendFile('index.html')
        : res.code(404).send({ message: '页面不存在' }),
    )
  }
  return app
}
