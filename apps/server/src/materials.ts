import { eq } from 'drizzle-orm'
import { localTime, type Item, type RecordData } from '@club/shared'
import { check, type Store } from './core.ts'
import { changes, files, items } from './schema.ts'
import { nameMaterials } from './filenames.ts'

export function saveMaterialNames(s: Store, contest: string, id: string, data: RecordData) {
  const normalized = nameMaterials(contest, id, data)
  normalized.files.forEach((file, index) => {
    if (file.name !== data.files[index].name)
      s.db.update(files).set({ name: file.name }).where(eq(files.id, file.id)).run()
  })
  return normalized
}

// The caller's transaction also covers files, registrations and audit entries.
export function reviseMaterial(
  s: Store,
  old: typeof items.$inferSelect,
  version: number,
  actor: string,
  data: RecordData,
  status: Item['status'],
  reason: string,
) {
  check(old.version === version, '材料已经更新，请刷新后重试', 409)
  s.db
    .insert(changes)
    .values({ item: old.id, actor, time: localTime(), reason, before: old.data, status: old.status })
    .run()
  s.db
    .update(items)
    .set({ status, data: saveMaterialNames(s, old.contest, old.id, data), version: version + 1 })
    .where(eq(items.id, old.id))
    .run()
  return { id: old.id }
}
