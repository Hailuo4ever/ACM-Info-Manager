import { existsSync, lstatSync, renameSync, unlinkSync } from 'node:fs'
import type { FastifyRequest } from 'fastify'
import { fileId, z } from '@club/shared'
import { filePath } from './attachments.ts'
import { check, type Store } from './core.ts'

export const deletionConfirmation = z.object({ token: z.string().length(64) })

export function planFiles(s: Store, uploads: { id: string; kind: string; job: string | null }[]) {
  const paths: string[] = []
  let bytes = 0
  const stamps = uploads.map((file) => {
    check(fileId.safeParse(file.id).success, '附件编号异常，请检查文件', 409)
    check(file.job !== '识别中' && !s.readingUploads.has(file.id), '正在识别材料，请稍后重试', 409)
    const original = filePath(s, file.id)
    const stat = lstatSync(original, { throwIfNoEntry: false })
    check(!stat || stat.isFile(), '附件路径异常，请检查比赛文件', 409)
    if (stat) {
      paths.push(original)
      bytes += stat.size
    }
    return [file.id, file.kind, stat?.size, stat?.mtimeMs]
  })
  return { paths, bytes, stamps }
}

// Stage originals before SQLite commits. Startup recovery also handles an interrupted cleanup.
export function deleteWithFiles(s: Store, req: FastifyRequest, remove: () => string[]) {
  check(!s.activeArchives, '正在备份或导出文件，请稍后重试', 409)
  const staged: string[] = []
  try {
    s.db.transaction(
      () => {
        for (const file of remove()) {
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
}
