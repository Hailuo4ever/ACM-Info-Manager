import Fastify from 'fastify'
import cookies from '@fastify/cookie'
import multipart from '@fastify/multipart'
import serve from '@fastify/static'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import cron from 'node-cron'
import { localTime, z } from '@club/shared'
import { createRecognizer, type Recognize } from '@club/recognition'
import { open } from './core.ts'
import { adminRoutes } from './admin.ts'
import { auth } from './auth.ts'
import { contestRoutes } from './contests.ts'
import { contestTagRoutes } from './contest-tags.ts'
import { teamRoutes } from './teams.ts'
import { registrationRoutes } from './registrations.ts'
import { deletionRoutes } from './delete-contest.ts'
import { teamDeletionRoutes } from './delete-team.ts'
import { directoryRoutes } from './directory.ts'
import { collectionRoutes } from './collection.ts'
import { recognitionRoutes } from './recognition.ts'
import { exportRoutes } from './exports.ts'
import { fileRoutes, clearTemporary } from './attachments.ts'
import { receiptRoutes } from './receipts.ts'
import { backup } from './backup.ts'
import { storageRoutes } from './storage.ts'
export async function build(dir: string, initial?: string, jobs = false, read?: Recognize) {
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
  adminRoutes(app, s)
  directoryRoutes(app, s)
  contestRoutes(app, s)
  contestTagRoutes(app, s)
  teamRoutes(app, s)
  teamDeletionRoutes(app, s)
  registrationRoutes(app, s)
  deletionRoutes(app, s)
  fileRoutes(app, s)
  receiptRoutes(app, s)
  const worker = createRecognizer(resolve(dir, 'uploads'))
  collectionRoutes(app, s, read ?? worker.recognize)
  recognitionRoutes(app, s, jobs, read ?? worker.recognize)
  // Fastify closes in reverse order. Release queued requests before waiting for DB writes.
  app.addHook('onClose', worker.close)
  exportRoutes(app, s)
  storageRoutes(app, s)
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
