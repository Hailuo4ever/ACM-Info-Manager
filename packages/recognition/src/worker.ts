import { readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { fileId as attachmentId } from '@club/shared'
import { recognize } from './document.ts'
import type { Request, Reply } from './index.ts'

process.once('disconnect', () => process.exit())
process.on('message', async ({ fileId, mode }: Request) => {
  let result: Reply = null
  try {
    attachmentId.parse(fileId)
    const path = join(process.argv[2], fileId)
    const { size } = await stat(path)
    if (!size || size > 20 * 1024 * 1024) throw Error('附件大小无效')
    result = await recognize(await readFile(path), mode)
  } catch {
    // Parser exceptions can include the original document text.
    result = null
  }
  if (process.connected) process.send!(result)
})
