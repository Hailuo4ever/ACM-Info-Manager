import { invoice, type Invoice } from '@club/shared'
import { category, chineseCents, type Fields } from './values.ts'
import type { Word } from './layout.ts'

export type Reading = {
  page: number
  source: 'XBRL' | 'PDF' | '二维码' | 'OCR' | 'OCR复读'
  fields: Fields
  words?: Word[]
}
type Candidate = NonNullable<Invoice['evidence']>[string]['candidates'][number]
const labels: Record<string, string> = {
  cents: '价税合计',
  netCents: '不含税金额',
  taxCents: '税额',
  number: '发票号码',
  buyer: '抬头',
  buyerTax: '购方税号',
  date: '开票日期',
  passenger: '旅客姓名',
}
function safe(key: string, value: string | number) {
  if (typeof value === 'number') return Number.isSafeInteger(value) && Math.abs(value) < 100000000000
  if (!value || value.length > 500) return false
  if (['number', 'ticketNumber', 'originalNumber'].includes(key))
    return !/^\d{17}[\dX]$/i.test(value.replace(/[\s-]/g, ''))
  if (key === 'buyerTax' || key === 'sellerTax') return /^[A-Z0-9]{15,20}$/.test(value)
  return !/\d{15}|\d{4,}[*×•]{2,}/.test(value.replace(/[\s-]/g, ''))
}
export function reconcile(records: Reading[]): Invoice {
  const pages = Array.from(new Set(records.map((r) => r.page)))
  const warnings = new Set<string>()
  const weak = new Set<string>()
  const fields: Record<string, string | number | null> = {
    type: '电子发票',
    number: '',
    code: '',
    date: '',
    buyer: '',
    buyerTax: '',
    seller: '',
    sellerTax: '',
    cents: null,
  }
  const candidates = new Map<string, Candidate[]>()
  for (const key of [...Object.keys(fields), 'netCents', 'taxCents']) candidates.set(key, [])
  function add(key: string, entry: Candidate) {
    const entries = candidates.get(key) ?? []
    if (!entries.some((e) => e.page === entry.page && e.source === entry.source && e.value === entry.value))
      entries.push(entry)
    candidates.set(key, entries)
  }
  for (const { page, source, fields: values, words } of records) {
    for (const [key, value] of Object.entries(values)) {
      if (value == null || !safe(key, value)) continue
      add(key, { page, source, value })
      const token = typeof value === 'number' ? (value / 100).toFixed(2) : value
      if (words?.some((w) => (w.score ?? 1) < 0.88 && (w.text.includes(token) || token.includes(w.text))))
        weak.add(key)
    }
  }
  for (const { page, fields: values } of records) {
    const upper = chineseCents(values.upperAmount ?? '')
    if (upper !== null && safe('cents', upper)) add('cents', { page, source: '大写金额', value: upper })
    if (values.netCents != null && values.taxCents != null) {
      const sum = values.netCents + values.taxCents
      if (safe('cents', sum)) add('cents', { page, source: '不含税金额＋税额', value: sum })
    }
  }
  const evidence: NonNullable<Invoice['evidence']> = {}
  for (const [key, entries] of candidates) {
    const conflict = new Set(entries.map((e) => e.value)).size > 1
    const sources = new Set(entries.map((e) => e.source))
    sources.delete('OCR复读')
    let status: (typeof evidence)[string]['status'] = '单一来源'
    if (!entries.length) status = '未识别'
    else if (conflict) {
      status = '需复核'
      warnings.add((labels[key] ?? '票面字段') + '来源冲突')
    } else if (sources.size > 1) status = '已交叉验证'
    else if (weak.has(key)) status = '需复核'
    if (entries.length && !(conflict && key === 'cents')) fields[key] = entries[0].value
    evidence[key] = { status, candidates: entries }
  }
  if (pages.length > 1) warnings.add('同一票号跨页出现，已合并')
  if (fields.operation) warnings.add(fields.operation + '票据，请核对金额方向')
  if (Number(fields.cents) < 0 || fields.refundCents) warnings.add('涉及负数或退款')
  if (
    ['number', 'cents'].some(
      (key) =>
        evidence[key].status !== '已交叉验证' &&
        evidence[key].candidates.some((c) => c.source.startsWith('OCR')),
    )
  )
    warnings.add('图片识别，请核对票号和金额')
  const amounts = evidence.cents.candidates
  if (amounts.length && amounts.every((c) => ['大写金额', '不含税金额＋税额'].includes(c.source)))
    warnings.add('缺少小写总额，请核对推算金额')
  const uncertain =
    !!warnings.size ||
    !fields.number ||
    fields.cents === null ||
    Object.values(evidence).some((e) => e.status === '需复核')
  const bill = invoice.parse({
    ...fields,
    pages,
    evidence,
    source: records[0].source,
    warnings: [...warnings],
    uncertain,
  })
  bill.suggestedCategory = category(bill)
  return bill
}
