import { resolve } from 'node:path'
import { restore } from './backup.ts'

if (!process.argv[2]) throw Error('请指定备份 ZIP 路径')
await restore(resolve(process.env.DATA_DIR || 'data'), process.argv[2])
