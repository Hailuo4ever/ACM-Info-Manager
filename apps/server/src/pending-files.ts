import { existsSync, readdirSync, renameSync, unlinkSync } from 'node:fs'
import { join } from 'node:path'
import type Database from 'better-sqlite3'
import { fileId } from '@club/shared'

// A crash before SQLite commits leaves the original row. A crash after commit leaves only the staged file.
export function recoverPendingFiles(dir: string, sqlite: Database.Database) {
  const folder = join(dir, 'uploads')
  const present = sqlite.prepare('SELECT 1 FROM files WHERE id = ?')
  for (const file of readdirSync(folder)) {
    if (!file.endsWith('.deleting')) continue
    const id = file.slice(0, -'.deleting'.length)
    if (!fileId.safeParse(id).success) continue
    const path = join(folder, id)
    if (present.get(id) && !existsSync(path)) renameSync(join(folder, file), path)
    else unlinkSync(join(folder, file))
  }
}
