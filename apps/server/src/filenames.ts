import { materialLabel, type Material, type RecordData } from '@club/shared'
import type Database from 'better-sqlite3'

export function safeSegment(value: string) {
  const clean = value
    .normalize('NFC')
    .replace(/[<>:"/\\|?*\x00-\x1f.]+/g, '_')
    .trim()
  const segment = Array.from(clean).slice(0, 14).join('').trimEnd() || '附件'
  return /^(CON|PRN|AUX|NUL|COM\d|LPT\d)$/i.test(segment) ? '_' + segment : segment
}

function extension(name: string) {
  return name
    .slice(name.lastIndexOf('.'))
    .toLowerCase()
    .replace(/\.jpeg$/, '.jpg')
}

export function uploadName(id: string, name: string, contest?: string | null, kind?: Material['kind']) {
  const label = contest ? `${contest}_比赛附件` : kind ? materialLabel(kind) : '附件'
  return `${label}_${id.slice(0, 10)}${extension(name)}`
}

// Team, attribution and category can be corrected together after submission.
export function nameMaterials(contest: string, item: string, data: RecordData): RecordData {
  const parts = [data.snapshot.team, data.snapshot.owner, data.category]
    .filter((v): v is string => v !== null)
    .map(safeSegment)
  const prefix = [contest, ...parts, 'M' + item].join('_')
  const counters = { 发票: 0, 凭证: 0, 行程单: 0, 证书: 0 }
  const files = data.files.map((file) => {
    const index = String(++counters[file.kind]).padStart(2, '0')
    return { ...file, name: `${prefix}_${materialLabel(file.kind)}${index}${extension(file.name)}` }
  })
  function renameIssues(issues?: string[]) {
    return issues?.map((issue) => {
      const index = data.files.findIndex((file) => issue.startsWith(file.name + ' · '))
      return index < 0 ? issue : files[index].name + issue.slice(data.files[index].name.length)
    })
  }
  return {
    ...data,
    files,
    uploadIssues: renameIssues(data.uploadIssues),
    additions: data.additions.map((a) => ({ ...a, uploadIssues: renameIssues(a.uploadIssues) })),
  }
}

export function renameUploads(sqlite: Database.Database, includeTemporary: boolean) {
  const rename = sqlite.prepare('UPDATE files SET name = ? WHERE id = ?')
  const update = sqlite.prepare('UPDATE submissions SET data = ? WHERE id = ?')
  const history = sqlite.prepare('UPDATE changes SET "before" = ? WHERE id = ?')
  const rows = sqlite.prepare<[], { id: string; contest: string; data: string }>(
    'SELECT id, contest, data FROM submissions',
  )
  const changes = sqlite.prepare<[string], { id: string; before: string }>(
    'SELECT id, "before" FROM changes WHERE item = ?',
  )
  const other = sqlite.prepare<[], { id: string; name: string; contest: string | null }>(
    'SELECT id, name, contest FROM files WHERE item IS NULL',
  )
  sqlite.transaction(() => {
    for (const { id, contest, data } of rows.all()) {
      const named = nameMaterials(contest, id, JSON.parse(data))
      for (const file of named.files) rename.run(file.name, file.id)
      update.run(JSON.stringify(named), id)
      for (const change of changes.all(id)) {
        history.run(JSON.stringify(nameMaterials(contest, id, JSON.parse(change.before))), change.id)
      }
    }
    for (const file of other.all()) {
      if (file.contest || includeTemporary) rename.run(uploadName(file.id, file.name, file.contest), file.id)
    }
    sqlite.prepare("DELETE FROM settings WHERE name = 'renameUploads'").run()
  })()
}
