import { sql } from 'drizzle-orm'
import { integer, text, sqliteTable as table, unique, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type { Item, Contest, Profile, Kind, Status, RecordData, Invoice, Directory } from '@club/shared'
const key = () => integer().primaryKey({ autoIncrement: true })
const json = <T>() => text({ mode: 'json' }).$type<T>().notNull()
const str = () => text().notNull()
const flag = () => integer({ mode: 'boolean' }).notNull().default(false)
export const users = table(
  'admins',
  { id: key(), login: str(), root: flag(), hash: str(), disabled: flag(), deleted: flag() },
  (t) => [
    uniqueIndex('admins_login_unique')
      .on(t.login)
      .where(sql`${t.deleted} = 0`),
  ],
)
export const sessions = table('sessions', {
  token: text().primaryKey(),
  user: integer()
    .notNull()
    .references(() => users.id),
  expires: integer().notNull(),
})
export const people = table(
  'directory',
  {
    id: key(),
    kind: str().$type<Directory>(),
    data: json<Profile>(),
    number: text(),
    updated: str(),
    created: str(),
    archived: flag(),
  },
  (t) => [unique().on(t.kind, t.number)],
)
export const contests = table('contests', {
  id: key(),
  slug: str().unique(),
  archived: flag(),
  data: json<Omit<Contest, 'id' | 'slug' | 'archived'>>(),
})
const competition = () =>
  integer()
    .notNull()
    .references(() => contests.id)
export const slugs = table('collection_links', {
  slug: text().primaryKey(),
  contest: integer().references(() => contests.id, { onDelete: 'set null' }),
})
export const teams = table(
  'teams',
  { id: key(), contest: competition(), name: str(), waived: json<number[]>(), progress: str() },
  (t) => [unique().on(t.contest, t.name)],
)
const group = () =>
  integer()
    .notNull()
    .references(() => teams.id)
const person = () =>
  integer()
    .notNull()
    .references(() => people.id)
export const roster = table(
  'team_members',
  { id: key(), contest: competition(), team: group(), member: person(), alias: str() },
  (t) => [unique().on(t.contest, t.member)],
)
export const coaches = table('team_teachers', { id: key(), team: group(), teacher: person() }, (t) => [
  unique().on(t.team, t.teacher),
])
export const receipts = table('receipts', {
  id: key(),
  contest: competition(),
  team: group(),
  submitter: person(),
  token: str().unique(),
  created: str(),
})
export const items = table('submissions', {
  id: key(),
  contest: competition(),
  type: str().$type<Kind>(),
  batch: str().unique(),
  receipt: integer().references(() => receipts.id),
  admin: integer().references(() => users.id),
  data: json<RecordData>(),
  created: str(),
  status: str().$type<Status>(),
  version: integer().notNull(),
})
const submission = () =>
  integer()
    .notNull()
    .references(() => items.id)
export const changes = table('changes', {
  id: key(),
  item: submission(),
  actor: str(),
  time: str(),
  reason: str(),
  before: json<RecordData>(),
  status: str(),
})
export const files = table('files', {
  id: text().primaryKey(),
  name: str(),
  mime: str(),
  digest: str(),
  batch: str(),
  scope: str(),
  created: str(),
  item: integer().references(() => items.id),
  kind: str(),
})
export const jobs = table('ocr_jobs', {
  id: key(),
  item: submission(),
  file: str()
    .unique()
    .references(() => files.id),
  status: str(),
  error: str(),
  tries: integer().notNull(),
  original: json<Invoice[]>(),
  corrected: text({ mode: 'json' }).$type<Invoice[]>(),
  retry: text({ mode: 'json' }).$type<{ status: string; error: string; tries: number }>(),
  ignored: json<number[]>().default([]),
})
export const logs = table('audit_logs', {
  id: key(),
  user: integer()
    .notNull()
    .references(() => users.id),
  action: str(),
  created: str(),
})
export const settings = table('settings', { name: text().primaryKey(), value: str() })

export function unpack({ data, batch, ...row }: typeof items.$inferSelect): Item {
  return { ...row, ...data }
}
