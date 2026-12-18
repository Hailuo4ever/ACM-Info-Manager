import { sql } from 'drizzle-orm'
import { expenseCategory } from '@club/shared'
import {
  check,
  index,
  integer,
  primaryKey,
  text,
  sqliteTable as table,
  unique,
  uniqueIndex,
} from 'drizzle-orm/sqlite-core'
import type {
  Item,
  Contest,
  ContestTag,
  Profile,
  Kind,
  Status,
  RecordData,
  Invoice,
  Directory,
  Payment,
  InvoiceResult,
} from '@club/shared'
const key = () =>
  text()
    .primaryKey()
    .default(sql`(random_id())`)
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
  user: text()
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
    inactive: flag(),
  },
  (t) => [unique().on(t.kind, t.number)],
)
export const contests = table(
  'contests',
  {
    id: key(),
    slug: str().unique(),
    data: json<Omit<Contest, 'id' | 'slug' | 'tags'>>(),
  },
  (t) => [
    check(
      'contests_id_format',
      sql`length(${t.id}) = 16 AND ${t.id} NOT GLOB '*[^0-9a-z]*' AND ${t.id} GLOB '*[0-9]*' AND ${t.id} GLOB '*[a-z]*'`,
    ),
  ],
)
const competition = () =>
  text()
    .notNull()
    .references(() => contests.id)
export const slugs = table('collection_links', {
  slug: text().primaryKey(),
  contest: text().references(() => contests.id, { onDelete: 'set null' }),
})
const person = () =>
  text()
    .notNull()
    .references(() => people.id)
export const contestTags = table('contest_tags', {
  id: key(),
  name: str().unique(),
  color: str().$type<ContestTag['color']>(),
  position: integer().notNull().default(0),
  version: integer().notNull().default(1),
})
export const contestTagLinks = table(
  'contest_tag_links',
  {
    contest: text()
      .notNull()
      .references(() => contests.id, { onDelete: 'cascade' }),
    tag: text()
      .notNull()
      .references(() => contestTags.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.contest, t.tag] }), index('contest_tag_links_tag').on(t.tag)],
)
export const teams = table(
  'teams',
  {
    id: key(),
    name: str(),
    memberKey: str(),
    version: integer().notNull().default(1),
  },
  (t) => [unique().on(t.name, t.memberKey)],
)
const teamId = () =>
  text()
    .notNull()
    .references(() => teams.id)
export const teamMembers = table(
  'team_members',
  {
    id: key(),
    team: teamId(),
    member: person(),
    alias: str(),
  },
  (t) => [unique().on(t.team, t.member)],
)
export const registrations = table(
  'registrations',
  {
    id: key(),
    contest: competition(),
    team: text().references(() => teams.id, { onDelete: 'set null' }),
    // Keep the registered team name for historical entries after team deletion.
    name: text(),
    member: text().references(() => people.id),
    alias: str().default(''),
    waived: json<string[]>(),
    progress: str(),
  },
  (t) => [
    unique().on(t.contest, t.team),
    unique().on(t.contest, t.member),
    index('registrations_team').on(t.team),
    check(
      'registration_kind',
      sql`(${t.name} IS NOT NULL AND ${t.member} IS NULL AND ${t.alias} = '') OR
  (${t.team} IS NULL AND ${t.name} IS NULL AND ${t.member} IS NOT NULL)`,
    ),
  ],
)
const registrationId = () =>
  text()
    .notNull()
    .references(() => registrations.id)
export const roster = table(
  'registration_members',
  { id: key(), contest: competition(), registration: registrationId(), member: person(), alias: str() },
  (t) => [unique().on(t.contest, t.member)],
)
export const coaches = table(
  'registration_teachers',
  { id: key(), registration: registrationId(), teacher: person() },
  (t) => [unique().on(t.registration, t.teacher)],
)
export const receipts = table(
  'receipts',
  {
    id: key(),
    contest: competition(),
    registration: registrationId(),
    submitter: person(),
    token: str().unique(),
    created: str(),
  },
  (t) => [index('receipts_contest').on(t.contest)],
)
export const items = table(
  'submissions',
  {
    id: key(),
    contest: competition(),
    type: str().$type<Kind>(),
    batch: str().unique(),
    receipt: text().references(() => receipts.id),
    admin: text().references(() => users.id),
    data: json<RecordData>(),
    created: str(),
    status: str().$type<Status>(),
    version: integer().notNull(),
  },
  (t) => [index('submissions_contest_type').on(t.contest, t.type)],
)
const submission = () =>
  text()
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
export type UploadReading = (InvoiceResult & { payment: Payment | null }) | { error: string }

export const files = table(
  'files',
  {
    id: text().primaryKey(),
    name: str(),
    mime: str(),
    digest: str(),
    recognition: text({ mode: 'json' }).$type<UploadReading>(),
    batch: str(),
    scope: str(),
    source: text().references(() => contests.id),
    created: str(),
    item: text().references(() => items.id),
    contest: text().references(() => contests.id),
    kind: str(),
  },
  (t) => [
    uniqueIndex('files_contest_digest').on(t.contest, t.digest),
    index('files_item').on(t.item),
    index('files_source').on(t.source),
  ],
)
export const jobs = table(
  'ocr_jobs',
  {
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
  },
  (t) => [index('ocr_jobs_item').on(t.item)],
)
export const logs = table('audit_logs', {
  id: key(),
  user: text()
    .notNull()
    .references(() => users.id),
  action: str(),
  created: str(),
})
export const settings = table('settings', { name: text().primaryKey(), value: str() })

export function unpack({ data, batch, admin, ...row }: typeof items.$inferSelect): Item {
  return {
    ...row,
    ...data,
    category: row.type === 'expenses' ? expenseCategory(data.category) : data.category,
  }
}
