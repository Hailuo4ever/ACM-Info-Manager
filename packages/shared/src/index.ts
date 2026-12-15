import { z } from 'zod'
export { z }
export const id = z.int().positive()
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
  id: number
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
export type Person = Profile & { id: number; kind: Directory; archived: boolean; updated: string }
export const types = ['expenses', 'awards'] as const
export type Kind = (typeof types)[number]
export const titles = { expenses: '报销材料', awards: '获奖证书' }
export const gate = z.object({
  mode: z.enum(['开放', '关闭', '归档']).default('关闭'),
  deadline: z.union([z.iso.datetime({ local: true }), z.literal('')]).default(''),
  note: z.string().trim().max(2000).default(''),
})
export type Gate = z.infer<typeof gate>
export const state = (g: Gate) =>
  g.mode === '归档'
    ? '已归档'
    : g.mode === '关闭' || (g.deadline && g.deadline.slice(0, 16) < localTime().slice(0, 16))
      ? '已截止'
      : '收集中'
export const slug = z
  .string()
  .regex(/^[a-z0-9_-]{3,64}$/, '短地址应为 3～64 位小写字母、数字、下划线或短横线')
export const defaultCategories = [
  '报名费',
  '铁路交通费',
  '飞机票',
  '住宿费',
  '市内交通费',
  '餐费',
  '其他费用',
]
export const defaultPrizes = ['金奖', '银奖', '铜奖', '一等奖', '二等奖', '三等奖', '优胜奖', '优秀指导教师']
export const optionalDate = z.union([z.iso.date(), z.literal('')]).default('')
export const contest = z
  .object({
    name: label,
    start: optionalDate,
    end: optionalDate,
    series: text.default(''),
    level: text.default(''),
    organizer: text.default(''),
    location: text.default(''),
    solo: z.boolean().default(false),
    note: text.default(''),
    categories: z.array(label).min(1).default(defaultCategories),
    prizes: z.array(label).default(defaultPrizes),
    expenses: gate.prefault({}),
    awards: gate.prefault({}),
  })
  .refine((c) => !c.end || c.end >= c.start, '结束日期应晚于或等于开始日期')
export type Contest = z.infer<typeof contest> & { id: number; slug: string; archived: boolean }
export const team = z.object({
  name: label,
  people: z.array(id).min(1),
  aliases: z.record(z.string(), text).default({}),
  teachers: z.array(id).default([]),
})
export type Team = z.infer<typeof team> & { id: number; contest: number; waived: number[]; progress: string }
export type PublicTeam = { id: number; name: string; people: { id: number; name: string }[] }
export type Entry = Pick<
  Contest,
  'name' | 'start' | 'location' | 'expenses' | 'awards' | 'categories' | 'prizes' | 'slug'
> & { teams: PublicTeam[]; history: number[] }
export const attachment = z.object({ id: label, name: label, kind: z.enum(['发票', '凭证', '证书']) })
export type Material = z.infer<typeof attachment>
export type Attachment = Pick<Material, 'id' | 'name'>
export type Payment = {
  cents: number
  channel?: '微信支付' | '支付宝'
  merchant?: string
  paidAt?: string
}
export const awardInfo = z.object({
  date: optionalDate,
  level: text.default(''),
  note: text.default(''),
})
export type AwardInfo = z.infer<typeof awardInfo>
export const request = z.object({
  team: id,
  submitter: id.nullable(),
  owner: id.nullable(),
  teacher: id.nullable().default(null),
  category: label,
  cents: z.int().min(0).max(99999999999).default(0),
  note: text.default(''),
  awardDate: optionalDate,
  files: z.array(attachment).min(1),
  batch: z.uuid(),
})
export const states = ['待核对', '需补件', '已确认', '已作废'] as const
export type Status = (typeof states)[number]
export type Snapshot = {
  team: string
  submitter: string
  owner: string
  people: number[]
  teachers: number[]
  names: string[]
}
export type RecordData = Omit<z.infer<typeof request>, 'batch' | 'awardDate'> & {
  snapshot: Snapshot
  reason: string
  approved: number | null
  code: string
  date: string
  award?: AwardInfo
  memo: string
  additions: { note: string; files: string[]; time: string }[]
}
export type Item = RecordData & {
  id: number
  contest: number
  receipt: number | null
  type: Kind
  created: string
  status: Status
  version: number
}
export function certificateInfo(item: Item): AwardInfo {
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
  id: number
  name: string
  person: string
  team: string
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
  candidates: z.array(z.object({ source: detail, page: id, value: z.union([text, z.int()]) })),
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
  pages: z.array(id),
  source: detail,
  uncertain: z.boolean(),
})
export type Invoice = z.infer<typeof invoice>
export const invoiceResult = z.object({
  invoices: z.array(invoice),
  missed: z.array(id),
  ignored: z.array(id).default([]),
})
export const invoicePreview = invoiceResult.extend({
  invoices: z.array(invoice.extend({ printedId: text.optional() })),
  pages: z
    .array(z.object({ page: id, source: z.enum(['PDF', 'OCR']), rows: z.array(z.string()) }))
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
  id: number
  file: string
  item: number
  status: string
  error: string
  original: Invoice[]
  corrected: Invoice[] | null
  issues: string[]
  ignored: number[]
  checks: { issues: string[]; excluded: boolean }[]
}
export type Board = {
  user: User
  people: Person[]
  teams: Team[]
  contests: Contest[]
  items: Item[]
  jobs: Job[]
  school: string
  tax: string
  backup: string
  receipts: { id: number; team: number; submitter: number; created: string }[]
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
  source: Pick<Board, 'contests' | 'people' | 'items' | 'teams'>,
  filter: { year?: string; contest?: string; level?: string } = {},
) {
  const contests = new Map(source.contests.map((c) => [c.id, c]))
  const people = new Map(source.people.map((p) => [p.id, p]))
  const teams = new Map(source.teams.map((t) => [t.id, t]))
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
        a.item.contest - b.item.contest ||
        a.item.id - b.item.id,
    )
  let personCount = 0
  const rows = awards.flatMap(({ item, contest, info }, awardIndex) => {
    const students = item.owner ? [item.owner] : item.snapshot.people
    const teachers = (teams.get(item.team)?.teachers ?? item.snapshot.teachers).map((id) => people.get(id))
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
export function progress(t: Team, items: Item[]) {
  const valid = items.filter((v) => v.team === t.id && v.status !== '已作废')
  const submitted = t.people.filter((id) => valid.some((v) => v.type === 'expenses' && v.owner === id))
  const waived = t.waived.filter((id) => !submitted.includes(id))
  const missing = t.people.filter((id) => !waived.includes(id) && !submitted.includes(id))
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
export const total = (rows: Item[]) =>
  rows
    .filter((v) => v.type === 'expenses' && v.status === '已确认')
    .reduce((n, v) => n + (v.approved ?? 0), 0)

export function expenseSummary(items: Item[]) {
  const approved = items.filter((item) => item.type === 'expenses' && item.status === '已确认')
  function group(title: string, key: (item: Item) => string, label: (item: Item) => string) {
    const rows = Array.from(Map.groupBy(approved, key), ([id, entries]) => ({
      id,
      label: label(entries[0]),
      count: entries.length,
      cents: total(entries),
    }))
    return { title, rows }
  }
  return [
    group(
      '队伍',
      (item) => String(item.team),
      (item) => item.snapshot.team,
    ),
    group(
      '费用归属人',
      (item) => `${item.team}/${item.owner}`,
      (item) => `${item.snapshot.team} · ${item.snapshot.owner}`,
    ),
    group(
      '费用类别',
      (item) => item.category,
      (item) => item.category,
    ),
  ]
}
