import { cents, z, type Payment } from '@club/shared'

const paid =
  /^(?:当前状态|交易状态|支付状态|微信|支付宝)?:?(?:支付成功|交易成功|付款成功|已支付|已付款|支付完成)(?:查看详情|查看回单|查看明细|账单详情|交易详情)?$|^(?:status:?)?(?:payment|transaction)successful$/i
const reversed =
  /退款成功|已退款|已全额退款|部分退款|退款中|已退回|交易关闭|付款失败|支付失败|待付款|待支付|收款成功|已收款|已到账|^收入|^\+¥?\d|refunded/i
const amount = /^(?:-?¥?|¥-)((?:\d{1,3}(?:,\d{3})+|\d{1,9})(?:\.\d{1,2})?)元?$/
const actual = /^(?:实付金额|实付款|实付|实际支付金额|实际支付|实际付款金额|实际付款):?/
const merchantLabel = /^(?:商户全称|商家全称|收款商户|商户名称|商家名称|收款方全称|收款方):?/

function field(rows: string[], label: RegExp) {
  const index = rows.findIndex((row) => label.test(row))
  if (index >= 0) return rows[index].replace(label, '') || rows[index + 1]
}

function paymentTime(rows: string[]) {
  const value = field(rows, /^(?:(?:支付|付款|交易)时间|paymenttime|transactiontime|time):?/i)
  const match = value?.match(
    /(20\d\d)[年./-](\d{1,2})[月./-](\d{1,2})日?([01]\d|2[0-3]):([0-5]\d)(:[0-5]\d)?$/,
  )
  if (!match) return
  const [, year, month, day, hour, minute, seconds = ''] = match
  const date = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`
  if (z.iso.date().safeParse(date).success) return `${date} ${hour}:${minute}${seconds}`
}

// Common WeChat Pay and Alipay screens show a single debit above the transaction details.
export function paymentDetails(lines: string[]): Payment | null {
  const rows = lines.map((line) =>
    line.normalize('NFKC').replace(/\s/g, '').replace(/[−—]/g, '-').replace(/[>›]$/, ''),
  )
  if (!rows.some((row) => paid.test(row)) || rows.some((row) => reversed.test(row))) return null

  const totals = new Set<number>()
  const headline = new Map<number, string>()
  const labelled = rows.some((row) => actual.test(row))
  for (const [index, row] of rows.entries()) {
    const explicit = actual.test(row)
    const previous = rows[index - 1] ?? ''
    if (!explicit && (!/[-¥.元]/.test(row) || /优惠|原价|余额|订单金额|商品金额/.test(previous))) continue
    const value = explicit
      ? row.replace(actual, '') || rows[index + 1]
      : row.replace(/^(?:支付|付款|交易)金额:?/, '')
    const digits = value?.match(amount)?.[1]
    if (!digits) continue
    const sum = cents(digits.replaceAll(',', ''))
    if (!labelled || explicit) totals.add(sum)
    if (row === value && !headline.has(sum)) headline.set(sum, previous)
  }
  const [total] = totals
  if (totals.size !== 1 || !total) return null

  const result: Payment = { cents: total }
  const text = rows.join('\n')
  if (/微信支付|财付通|支付方式:?零钱|wechatpay/i.test(text)) result.channel = '微信支付'
  else if (/支付宝|花呗|余额宝|alipay/i.test(text)) result.channel = '支付宝'
  const merchant = field(rows, merchantLabel) || headline.get(total)
  if (
    merchant &&
    /^[\p{L}][\p{L}\d()·-]{1,49}$/u.test(merchant) &&
    !/成功|支付|付款|账单|详情|金额|优惠|订单|交易|收款|\d{7}/.test(merchant)
  )
    result.merchant = merchant
  result.paidAt = paymentTime(rows)
  return result
}
