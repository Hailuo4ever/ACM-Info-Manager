import { cents, z, type Invoice } from '@club/shared'

export type Fields = Partial<Omit<Invoice, 'warnings' | 'evidence' | 'pages' | 'source' | 'uncertain'>>
export function money(raw: string, signed = false) {
  if (!/^-?(?:\d{1,3}(?:,\d{3})+|\d{1,9})(?:\.\d{1,2})?$/.test(raw)) return null
  const amount = raw.replaceAll(',', '').replace(/^-/, '')
  if (amount.split('.')[0].length > 9) return null
  if (raw.startsWith('-')) return signed ? -cents(amount) : null
  return cents(amount)
}
export function iso(value: string) {
  const parts = value.match(/^(20\d\d)[年./-]?(\d{1,2})[月./-]?(\d{1,2})日?$/)
  if (!parts) return ''
  const date = [parts[1], parts[2].padStart(2, '0'), parts[3].padStart(2, '0')].join('-')
  return z.iso.date().safeParse(date).success ? date : ''
}
export function masked(value: string) {
  const last = value.match(/[*×•]{2,}([0-9]{3}[0-9X])(?![A-Z0-9])/i)?.[1]
  return last ? '****' + last.toUpperCase() : ''
}
export function passenger(value: string) {
  return /^[\u3400-\u9fffA-Za-z·/.-]{2,60}$/.test(value) ? value : ''
}
export function taxId(value: string) {
  const id = value.toUpperCase().replaceAll('×', 'X')
  return /^[0-9A-Z]{15,20}$/.test(id) ? id : ''
}
const digits = '零壹贰叁肆伍陆柒捌玖'
const units: Record<string, number> = { 拾: 10, 佰: 100, 仟: 1000, 万: 10000, 亿: 100000000 }
export const upperPattern = /[负-]?[零壹贰叁肆伍陆柒捌玖拾佰仟万亿]+[圆元][零壹贰叁肆伍陆柒捌玖角分整正]*/
export function chineseCents(text: string) {
  if (text.match(upperPattern)?.[0] !== text) return null
  const [whole, fraction] = text.replace(/^[负-]/, '').split(/[元圆]/)
  if (!/^(?:[零壹贰叁肆伍陆柒捌玖]角)?(?:零?[零壹贰叁肆伍陆柒捌玖]分)?[整正]?$/.test(fraction)) return null
  let value = 0,
    section = 0,
    digit = 0
  for (const char of whole) {
    if (digits.includes(char)) digit = digits.indexOf(char)
    else if (char === '万' || char === '亿') {
      value += (section + digit) * units[char]
      section = 0
      digit = 0
    } else {
      section += (digit || 1) * units[char]
      digit = 0
    }
  }
  const part = (unit: string) =>
    fraction.includes(unit) ? digits.indexOf(fraction[fraction.indexOf(unit) - 1]) : 0
  const result = (value + section + digit) * 100 + part('角') * 10 + part('分')
  return /^[负-]/.test(text) ? -result : result
}
export function category(bill: Fields) {
  if (bill.type === '铁路电子客票') return '铁路交通费'
  if (bill.type === '航空运输电子客票行程单') return '飞机票'
  const summary = bill.summary ?? ''
  if (/住宿|房费|酒店/.test(summary)) return '住宿费'
  if (/参赛|报名|比赛|会务|会议|竞赛/.test(summary)) return '报名费'
  if (/客运|出租车|网约车|打车/.test(summary)) return '市内交通费'
  if (/餐饮|餐费/.test(summary)) return '餐费'
  return '其他费用'
}
