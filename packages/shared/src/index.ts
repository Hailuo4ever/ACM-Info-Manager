import { z } from 'zod'
export { z }
const idFormat = /^(?=.*[a-z])(?=.*[0-9])[a-z0-9]{16}$/
export const id = z.string().regex(idFormat, '编号无效')

// Web Crypto works on Node and on phones opening an HTTP address on the LAN.
export function randomId(): string {
  const bytes = new Uint8Array(24)
  let value: string
  do {
    value = ''
    for (const byte of crypto.getRandomValues(bytes)) {
      // 252 is the largest multiple of 36 below 256. Reject the uneven tail.
      if (byte >= 252) continue
      value += (byte % 36).toString(36)
      if (value.length === 16) break
    }
  } while (!idFormat.test(value))
  return value
}

export const positiveInt = z.int().positive()
export const fileId = z.union([id, z.string().regex(/^[a-f0-9]{64}$/)])
export const text = z.string().trim().max(500)
export const label = text.min(1)
export const localTime = (ms = Date.now()) => new Date(ms + 28800000).toISOString().slice(0, 19)
export const yuan = (n: number) =>
  `¥${(n / 100).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
export function cents(value: string) {
  if (!/^\d{1,9}(\.\d{1,2})?$/.test(value.trim())) throw Error('请填写有效金额，最多两位小数')
  const [whole, part = ''] = value.trim().split('.')
  return Number(whole) * 100 + Number(part.padEnd(2, '0'))
}
export interface User {
  id: string
  login: string
  root: boolean
}
export const kinds = ['members', 'teachers'] as const
export type Directory = (typeof kinds)[number]
export const fields = {
  name: '姓名',
  college: '学院',
  number: '学号',
  className: '班级',
  qq: 'QQ号',
  degree: '学历',
  email: '邮箱',
  document: '身份证号',
  phone: '手机号',
}
export type Key = keyof typeof fields
const commonProfile = {
  name: label,
  number: text.default(''),
  college: text.default(''),
  phone: text.default(''),
}
export const profiles = {
  members: z.object({
    ...commonProfile,
    className: text.default(''),
    qq: text.default(''),
  }),
  teachers: z.object({
    ...commonProfile,
    degree: text.default(''),
    email: z.union([z.email(), z.literal('')]).default(''),
    document: text.default(''),
  }),
}
export function directoryFields(kind: Directory) {
  return (Object.keys(fields) as Key[])
    .filter((key) => key in profiles[kind].shape)
    .map((key) => ({ key, title: key === 'number' && kind === 'teachers' ? '工号' : fields[key] }))
}
type Member = z.infer<typeof profiles.members>
type Teacher = z.infer<typeof profiles.teachers>
export type Profile = (Member | Teacher) & Partial<Member & Teacher>
export type Person = Profile & { id: string; kind: Directory; inactive: boolean; updated: string }
export const types = ['expenses', 'awards'] as const
export type Kind = (typeof types)[number]
export const titles = { expenses: '报销材料', awards: '获奖证书' }
export const gate = z.object({
  mode: z.enum(['开放', '关闭']).default('关闭'),
  deadline: z.union([z.iso.datetime({ local: true }), z.literal('')]).default(''),
  note: z.string().trim().max(2000).default(''),
})
export type Gate = z.infer<typeof gate>
export const state = (g: Pick<Gate, 'mode' | 'deadline'>) =>
  g.mode === '关闭' || (g.deadline && g.deadline.slice(0, 16) < localTime().slice(0, 16))
    ? '已截止'
    : '收集中'
export const slug = z
  .string()
  .regex(/^[a-z0-9_-]{3,64}$/, '短地址应为 3～64 位小写字母、数字、下划线或短横线')
export const defaultCategories = ['报名费', '铁路交通费', '飞机票', '住宿费', '打车费', '餐费', '其他费用']
export function expenseCategory(category: string) {
  return category === '市内交通费' ? '打车费' : category
}
// Older contests may have enabled only a subset, or added their own categories.
export function expenseCategories(categories: string[] = []) {
  return [...new Set([...defaultCategories, ...categories.map(expenseCategory)])]
}
export const defaultPrizes = ['金奖', '银奖', '铜奖', '一等奖', '二等奖', '三等奖', '优胜奖', '优秀指导教师']
export const optionalDate = z.union([z.iso.date(), z.literal('')]).default('')
export const contest = z
  .object({
    name: label,
    start: optionalDate,
    end: optionalDate,
    level: text.default(''),
    organizer: text.default(''),
    location: text.default(''),
    solo: z.boolean().default(false),
    note: text.default(''),
    categories: z.array(label).default([]).transform(expenseCategories),
    prizes: z.array(label).default(defaultPrizes),
    expenses: gate.prefault({}),
    awards: gate.prefault({}),
  })
  .refine((c) => !c.end || c.end >= c.start, '结束日期应晚于或等于开始日期')
export const contestId = id
export const tagColors = ['blue', 'green', 'purple', 'orange', 'cyan', 'magenta', 'red', 'gold'] as const
export const contestTag = z.object({ name: label, color: z.enum(tagColors) })
export type ContestTag = z.infer<typeof contestTag> & { id: string; position: number }
export type TagDetails = ContestTag & { count: number; version: number }
export type Contest = z.infer<typeof contest> & { id: string; slug: string; tags: ContestTag[] }
export const team = z.strictObject({
  name: label,
  people: z.array(id).min(1),
  aliases: z.record(id, text).default({}),
})
export type Team = z.infer<typeof team> & { id: string; version: number }
export const teamImpact = z.object({
  id,
  contest: id,
  contestName: label,
  start: z.string(),
  materials: z.int().nonnegative(),
  receipts: z.int().nonnegative(),
})
export type TeamImpact = z.infer<typeof teamImpact>
export type TeamParticipation = {
  contest: string
  contestName: string
  start: string
  members: string[]
  teachers: string[]
  awards: string[]
}
export type Registration = {
  id: string
  contest: string
  name: string
  teachers: string[]
  waived: string[]
  progress: string
} & (
  | { kind: 'team'; team: string | null; people: string[]; aliases: Record<string, string> }
  | { kind: 'individual'; member: string; alias: string }
)
export function memberIds(r: Registration) {
  return r.kind === 'individual' ? [r.member] : r.people
}
export type NamedPerson = Pick<Person, 'id' | 'name'>
export type PublicRegistration = { id: string; name: string } & (
  { kind: 'team'; people: NamedPerson[]; teamDeleted?: boolean } | { kind: 'individual'; member: string }
)
// Only add public member names when multiple entries use the same contest name.
export function registrationLabels(rows: (Registration | PublicRegistration)[], people: NamedPerson[] = []) {
  const byName = Map.groupBy(rows, (row) => row.name)
  const names = new Map(people.map((person) => [person.id, person.name]))
  const labels = rows.map((row) => {
    const { id, name } = row
    if (row.kind === 'individual' || byName.get(name)!.length === 1) return { id, name }
    const members =
      'aliases' in row
        ? row.people.map((member) => row.aliases[member] || names.get(member))
        : row.people.map((member) => member.name)
    return { id, name: `${name} · ${members.join('、')}` }
  })
  const byLabel = Map.groupBy(labels, (label) => label.name)
  return labels.map(({ id, name }) => ({ id, name: byLabel.get(name)!.length > 1 ? `${name} #${id}` : name }))
}
export type Entry = Pick<
  Contest,
  'name' | 'start' | 'location' | 'expenses' | 'awards' | 'categories' | 'prizes' | 'slug' | 'solo'
> & { registrations: PublicRegistration[]; history: string[] }
type DeletionPreview = {
  token: string
  registrations: number
  submissions: number
  receipts: number
  files: number
  bytes: number
}
export type ContestDeletion = DeletionPreview
export type TeamDeletion = DeletionPreview & Pick<Team, 'name' | 'version'>
export const attachment = z.object({
  id: fileId,
  name: label,
  kind: z.enum(['发票', '凭证', '行程单', '证书']),
})
export type Material = z.infer<typeof attachment> & { deleted?: boolean }
export function expenseKinds(category: string): Exclude<Material['kind'], '证书'>[] {
  return expenseCategory(category) === '打车费' ? ['发票', '凭证', '行程单'] : ['发票', '凭证']
}
// Keep the existing payment kind compatible with stored files and OCR checks.
export function materialLabel(kind: StorageFile['kind']) {
  return kind === '凭证' ? '付款截图' : kind
}
export type Attachment = Pick<Material, 'id' | 'name' | 'deleted'>
export type StorageFile = {
  key: string
  name: string
  kind: Material['kind'] | '临时附件' | '比赛附件' | '已移除' | '备份'
  created: string
  bytes: number
  contest?: string
  item?: string
  participant?: string
  status?: string
  busy?: boolean
}
export type StorageReport = {
  total: number
  available: number
  database: number
  contests: Pick<Contest, 'id' | 'name'>[]
  uploads: number
  backups: number
  files: StorageFile[]
}
export type StorageDeletion = { deleted: number; bytes: number; failed: string[] }
export type Payment = {
  cents: number
  channel?: '微信支付' | '支付宝'
  merchant?: string
  paidAt?: string
}
export type MaterialCheck = {
  id: string
  kind: '发票' | '凭证'
  cents: number | null
  priorCents?: number | null
  issues: string[]
  pending?: boolean
  failed?: boolean
}

// Only compare a complete set. An unreadable amount is different from a zero-value ticket.
export function compareAmounts(checks: MaterialCheck[], declared?: number) {
  const totals: { kind: MaterialCheck['kind']; cents: number }[] = []
  const issues: string[] = []
  for (const kind of ['发票', '凭证'] as const) {
    const group = checks.filter((check) => check.kind === kind)
    if (!group.length || group.some((check) => check.cents === null) || group[0].priorCents === null) continue
    const sum = group.reduce((total, check) => total + check.cents!, group[0].priorCents ?? 0)
    totals.push({ kind, cents: sum })
    if (declared && sum !== declared) {
      const label = kind === '发票' ? '发票合计' : '截图实付合计'
      issues.push(`${label} ${yuan(sum)} 与申报金额 ${yuan(declared)} 不一致`)
    }
  }
  return { totals, issues }
}
export const awardInfo = z.object({
  date: optionalDate,
  level: text.default(''),
  note: text.default(''),
})
export type AwardInfo = z.infer<typeof awardInfo>
export const request = z.object({
  registration: id,
  submitter: id.nullable(),
  owner: id.nullable(),
  teacher: id.nullable().default(null),
  category: label,
  cents: z.int().min(0).max(99999999999).default(0),
  note: text.default(''),
  reported: z.boolean().optional(),
  awardDate: optionalDate,
  files: z.array(attachment).min(1),
  batch: id,
})
export const states = ['待核对', '需补件', '已确认', '已作废'] as const
export type Status = (typeof states)[number]
export type Snapshot = {
  team: string | null
  submitter: string
  owner: string
  people: string[]
  teachers: string[]
  names: string[]
}
export type RecordData = Omit<z.infer<typeof request>, 'batch' | 'awardDate' | 'reported' | 'files'> & {
  files: Material[]
  uploadIssues?: string[]
  snapshot: Snapshot
  reason: string
  approved: number | null
  code: string
  date: string
  award?: AwardInfo
  memo: string
  additions: { note: string; files: string[]; time: string; uploadIssues?: string[] }[]
}
export type Item = RecordData & {
  id: string
  contest: string
  receipt: string | null
  type: Kind
  created: string
  status: Status
  version: number
}
export function certificateInfo(item: Pick<Item, 'award' | 'category' | 'date'>): AwardInfo {
  return {
    level: item.award?.level || item.category,
    date: item.award?.date ?? item.date,
    note: item.award?.note ?? '',
  }
}
export type PublicItem = Pick<
  Item,
  | 'id'
  | 'type'
  | 'category'
  | 'cents'
  | 'approved'
  | 'status'
  | 'created'
  | 'reason'
  | 'files'
  | 'note'
  | 'additions'
  | 'version'
> & { owner: string }
export type History = {
  id: string
  name: string
  person: string
  team: string | null
  slug: string
  items: PublicItem[]
  expenses: Gate
  awards: Gate
}
const maskedId = text.regex(/^(?:[A-Za-z0-9-]{0,14}[*×•]{2,20}[A-Za-z0-9]{0,8})?$/, '请保留票面上的遮挡符号')
const detail = text.refine((v) => !/\d{15}/.test(v.replace(/[\s-]/g, '')), '请移除完整证件号码')
const ticketId = text.refine((v) => !/^\d{17}[\dX]$/i.test(v.replace(/[\s-]/g, '')), '请填写票号')
const invoiceMoney = z.int().min(-99999999999).max(99999999999).nullable()
const evidence = z.object({
  status: z.enum(['已交叉验证', '单一来源', '需复核', '未识别']),
  candidates: z.array(z.object({ source: detail, page: positiveInt, value: z.union([text, z.int()]) })),
})
export const invoice = z.object({
  type: detail,
  number: ticketId,
  code: detail,
  date: detail,
  buyer: detail,
  buyerTax: text,
  seller: detail,
  sellerTax: text,
  cents: invoiceMoney,
  netCents: invoiceMoney.optional(),
  taxCents: invoiceMoney.optional(),
  taxRate: detail.optional(),
  taxExempt: detail.optional(),
  upperAmount: detail.optional(),
  summary: detail.optional(),
  operation: detail.optional(),
  originalNumber: ticketId.optional(),
  suggestedCategory: detail.optional(),
  passenger: detail.optional(),
  maskedId: maskedId.optional(),
  departure: detail.optional(),
  destination: detail.optional(),
  travelDate: detail.optional(),
  departureTime: detail.optional(),
  service: detail.optional(),
  seatClass: detail.optional(),
  carriage: detail.optional(),
  seat: detail.optional(),
  ticketNumber: ticketId.optional(),
  fareCents: invoiceMoney.optional(),
  fuelCents: invoiceMoney.optional(),
  fundCents: invoiceMoney.optional(),
  refundCents: invoiceMoney.optional(),
  hotel: detail.optional(),
  checkIn: detail.optional(),
  checkOut: detail.optional(),
  voucherType: detail.optional(),
  railBusiness: detail.optional(),
  railTicketType: detail.optional(),
  departurePinyin: detail.optional(),
  destinationPinyin: detail.optional(),
  airConditioning: detail.optional(),
  currency: detail.optional(),
  warnings: z.array(detail).optional(),
  evidence: z
    .record(detail, evidence)
    .refine(
      (fields) =>
        Object.entries(fields).every(([key, field]) => {
          const schema =
            key === 'maskedId'
              ? maskedId
              : ['number', 'originalNumber', 'ticketNumber'].includes(key)
                ? ticketId
                : detail
          return field.candidates.every(
            ({ value }) =>
              typeof value === 'number' ||
              ['buyerTax', 'sellerTax'].includes(key) ||
              schema.safeParse(value).success,
          )
        }),
      '请检查票据证件信息',
    )
    .optional(),
  pages: z.array(positiveInt),
  source: detail,
  uncertain: z.boolean(),
})
export type Invoice = z.infer<typeof invoice>
export const invoiceResult = z.object({
  invoices: z.array(invoice),
  missed: z.array(positiveInt),
  ignored: z.array(positiveInt).default([]),
})
export type InvoiceResult = z.infer<typeof invoiceResult>
export const invoicePreview = invoiceResult.extend({
  invoices: z.array(invoice.extend({ printedId: text.optional() })),
  pages: z
    .array(z.object({ page: positiveInt, source: z.enum(['PDF', 'OCR']), rows: z.array(z.string()) }))
    .default([]),
})
export type InvoicePreview = z.infer<typeof invoicePreview>
export const invoiceLabels = {
  type: '票种',
  number: '发票号码',
  code: '发票代码',
  date: '开票日期',
  cents: '价税合计',
  buyer: '购买方',
  buyerTax: '购方税号',
  seller: '销售方',
  sellerTax: '销方税号',
  netCents: '不含税金额',
  taxCents: '税额',
  upperAmount: '大写金额',
  taxRate: '税率',
  taxExempt: '免税标记',
  summary: '项目摘要',
  operation: '红字或退改签',
  originalNumber: '原票号码',
  suggestedCategory: '建议类别',
  passenger: '旅客姓名',
  maskedId: '证件号码',
  travelDate: '出行日期',
  departureTime: '出发时间',
  departure: '出发地',
  destination: '目的地',
  service: '车次或航班',
  seatClass: '席别或舱位',
  carriage: '车厢',
  seat: '座位',
  ticketNumber: '电子客票号',
  fareCents: '票价',
  fuelCents: '燃油附加费',
  fundCents: '民航发展基金',
  refundCents: '退款金额',
  hotel: '酒店',
  checkIn: '入住日期',
  checkOut: '离店日期',
} satisfies Partial<Record<keyof Invoice, string>>
export type InvoiceField = keyof typeof invoiceLabels
export const invoiceFields = Object.keys(invoiceLabels) as InvoiceField[]
export const moneyField = (key: InvoiceField) => key === 'cents' || key.endsWith('Cents')
export type Job = {
  id: string
  file: string
  item: string
  status: string
  error: string
  original: Invoice[]
  corrected: Invoice[] | null
  issues: string[]
  ignored: number[]
  checks: { issues: string[]; excluded: boolean }[]
}
export function estimate(jobs: Job[]) {
  let amount = 0,
    pending = 0,
    count = 0,
    excluded = 0,
    unknown = 0,
    missing = 0
  for (const job of jobs) {
    const bills = job.corrected ?? job.original
    const stale = !job.corrected && ['排队', '识别中', '识别失败'].includes(job.status)
    if (!bills.length || (!job.corrected && job.error && job.status === '部分识别')) missing++
    bills.forEach((bill, index) => {
      if (stale || job.checks[index].excluded || bill.cents === null) {
        excluded++
        if (bill.cents === null) unknown++
        pending += bill.cents ?? 0
      } else {
        count++
        amount += bill.cents
      }
    })
  }
  const notes = []
  if (missing) notes.push(`${missing} 份附件未读全`)
  if (excluded) notes.push(`${excluded} 张待复核`)
  if (unknown) notes.push(`${unknown} 张金额待定`)
  return {
    amount,
    pending: excluded > unknown ? yuan(pending) : '—',
    count,
    partial: !!(missing || excluded || !jobs.length),
    pendingText: notes.join(' · '),
  }
}

export type ContestCounts = {
  registrations: number
  members: number
  teachers: number
  submitted: number
  awardsDone: number
  pending: Record<Kind, number>
  approved: number
  submissions: number
}
export type ContestSummary = Pick<
  Contest,
  'id' | 'name' | 'start' | 'location' | 'tags' | 'organizer' | 'slug' | 'solo'
> &
  Record<Kind, Pick<Gate, 'mode' | 'deadline'>> & { counts: ContestCounts }
export type ContestDetails = {
  contest: Contest
  canDelete: boolean
  counts: ContestCounts
  documents: Attachment[]
  organizers: string[]
}
export type RegistrationActivity = Pick<Item, 'registration' | 'type' | 'status' | 'owner' | 'teacher'>
export type RosterPerson = Pick<
  Person,
  'id' | 'name' | 'number' | 'className' | 'college' | 'kind' | 'inactive'
>
export type LineupData = {
  registrations: Registration[]
  receiptRegistrations: string[]
  people: RosterPerson[]
  teams: Team[]
  items: RegistrationActivity[]
  sources: Pick<Contest, 'id' | 'name'>[]
}
export type TeamDirectory = { teams: (Team & { count: number })[]; people: RosterPerson[] }
export type ReceiptSummary = { id: string; team: string | null; submitter: string; created: string }
export type PendingMaterial = Pick<Item, 'id' | 'contest' | 'type' | 'created' | 'cents' | 'category'> &
  Pick<Snapshot, 'team' | 'submitter' | 'owner'>
export type SearchIndex = {
  contests: Pick<Contest, 'id' | 'name' | 'start'>[]
  teams: Pick<Team, 'id' | 'name' | 'people'>[]
  people: Pick<Person, 'id' | 'name' | 'number' | 'kind'>[]
}
export type ReviewRow = Pick<
  Item,
  | 'id'
  | 'version'
  | 'registration'
  | 'snapshot'
  | 'category'
  | 'owner'
  | 'teacher'
  | 'cents'
  | 'approved'
  | 'status'
  | 'award'
  | 'date'
> & {
  issues: string[]
  explained: boolean
  result: ReturnType<typeof estimate>
}
export type ReviewData = {
  registrations: Registration[]
  people: NamedPerson[]
  items: ReviewRow[]
  jobs: Pick<Job, 'id' | 'status'>[]
}
export type ReviewDetails = { item: Item; jobs: Job[] }
export type ReviewChange = {
  id: string
  time: string
  actor: string
  reason: string
  status: string
  team: string | null
  owner: string
  category: string
  approved: number | null
}
export type FinanceRow = Pick<
  Item,
  'type' | 'status' | 'registration' | 'owner' | 'category' | 'approved'
> & {
  snapshot: Pick<Snapshot, 'team' | 'owner'>
}
export type FinanceData = { registrations: Pick<Registration, 'id' | 'name'>[]; items: FinanceRow[] }
export type Participation = {
  registrations: {
    id: string
    team: string | null
    contest: string
    contestName: string
    start: string
    pending: boolean
  }[]
  awards: {
    id: string
    contestName: string
    team: string | null
    category: string
    registration: string
    date: string
  }[]
}
export type SettingsData = {
  school: string
  tax: string
  backup: string
  accounts: (User & { disabled: boolean })[]
}
export type AwardReport = {
  rows: { contest: string; registration: string; values: (string | number)[] }[]
  count: number
  contests: Pick<Contest, 'id' | 'name'>[]
  years: string[]
  levels: string[]
}
export const awardColumns = [
  '获奖项数序号',
  '获奖人次数序号',
  '学生姓名',
  '学号',
  '竞赛（科技活动）名称',
  '主办单位',
  '竞赛级别',
  '获奖等级',
  '指导教师',
  '指导教师\n所属单位',
  '获奖学生所属班级',
  '学生所属学院',
  '获奖时间',
  '备注',
]

export function awardStatistics(
  source: { contests: Contest[]; people: Person[]; items: Item[]; registrations: Registration[] },
  filter: { year?: string; contest?: string; level?: string } = {},
) {
  const contests = new Map(source.contests.map((c) => [c.id, c]))
  const people = new Map(source.people.map((p) => [p.id, p]))
  const registrations = new Map(source.registrations.map((t) => [t.id, t]))
  const awards = source.items
    .filter((item) => item.type === 'awards' && item.status === '已确认' && !item.teacher)
    .map((item) => ({ item, contest: contests.get(item.contest)!, info: certificateInfo(item) }))
    .filter(
      ({ item, contest, info }) =>
        (!filter.contest || String(item.contest) === filter.contest) &&
        (!filter.level || contest.level === filter.level) &&
        (!filter.year || (info.date.slice(0, 4) || 'undated') === filter.year),
    )
    .sort(
      (a, b) =>
        (a.info.date || '9999').localeCompare(b.info.date || '9999') ||
        a.item.contest.localeCompare(b.item.contest) ||
        a.item.created.localeCompare(b.item.created),
    )
  let personCount = 0
  const rows = awards.flatMap(({ item, contest, info }, awardIndex) => {
    const students = item.owner ? [item.owner] : item.snapshot.people
    const teachers = (registrations.get(item.registration)?.teachers ?? item.snapshot.teachers).map((id) =>
      people.get(id),
    )
    const units = [...new Set(teachers.map((t) => t?.college).filter(Boolean))]
    return students.map((id, index) => {
      const student = people.get(id)
      const name = student?.name || (item.owner ? item.snapshot.owner : item.snapshot.names[index])
      const values = [
        index === 0 ? awardIndex + 1 : '',
        ++personCount,
        name,
        student?.number || '',
        contest.name,
        contest.organizer,
        contest.level,
        info.level,
        teachers.map((t) => t?.name).join('、'),
        units.join('、'),
        student?.className || '',
        student?.college || '',
        info.date ? info.date.split('-').map(Number).join('.') : '',
        info.note,
      ]
      return { item, values }
    })
  })
  return { rows, count: awards.length }
}
export function progress(t: Registration, items: RegistrationActivity[]) {
  const members = memberIds(t)
  const valid = items.filter((v) => v.registration === t.id && v.status !== '已作废')
  const submitted = members.filter((id) => valid.some((v) => v.type === 'expenses' && v.owner === id))
  const waived = t.waived.filter((id) => !submitted.includes(id))
  const missing = members.filter((id) => !waived.includes(id) && !submitted.includes(id))
  const awards = valid.filter((v) => v.type === 'awards' && !v.teacher)
  return {
    submitted,
    waived,
    missing,
    group: awards.filter((v) => !v.owner).length,
    individual: awards.filter((v) => v.owner).length,
    pending: awards.filter((v) => v.status !== '已确认').length,
  }
}
export const total = (rows: Pick<Item, 'status' | 'type' | 'approved'>[]) =>
  rows
    .filter((v) => v.type === 'expenses' && v.status === '已确认')
    .reduce((n, v) => n + (v.approved ?? 0), 0)

export function expenseSummary(items: FinanceRow[], solo: boolean) {
  const approved = items.filter((item) => item.type === 'expenses' && item.status === '已确认')
  function group(title: string, key: (item: FinanceRow) => string, label: (item: FinanceRow) => string) {
    const rows = Array.from(Map.groupBy(approved, key), ([id, entries]) => ({
      id,
      label: label(entries[0]),
      count: entries.length,
      cents: total(entries),
    }))
    return { title, rows }
  }
  const category = group(
    '费用类别',
    (item) => item.category,
    (item) => item.category,
  )
  if (solo)
    return [
      group(
        '参赛人',
        (item) => String(item.registration),
        (item) => item.snapshot.owner,
      ),
      category,
    ]
  return [
    group(
      '队伍',
      (item) => String(item.registration),
      (item) => item.snapshot.team!,
    ),
    group(
      '费用归属人',
      (item) => `${item.registration}/${item.owner}`,
      (item) => `${item.snapshot.team} · ${item.snapshot.owner}`,
    ),
    category,
  ]
}
