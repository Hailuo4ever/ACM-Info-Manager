import { lines, rowText, column, type Word } from './layout.ts'
import { category, iso, masked, money, passenger, taxId, upperPattern, type Fields } from './values.ts'

const taxLabel =
  /(购买方|购方|销售方|销方)?(?:统一社会)?(?:信用代码(?:\/?纳税人识别号)?|(?:纳税人)?识别号|税号):?([A-Za-z0-9×]*)/g
const date = /(20\d\d[年./-]\d{1,2}[月./-]\d{1,2}日?|20\d{6})/
const amount = /(?:CNY|RMB)?¥?(-?[\d,]+(?:\.\d{1,2})?)(?![\d.])/
function field(text: string, label: RegExp, pattern: RegExp) {
  return text.match(new RegExp('(?:' + label.source + '):?\\n?' + pattern.source))?.[1] ?? ''
}
function value(text: string, label: RegExp) {
  return money(field(text, label, amount), true)
}

export function printedId(words: Word[], type?: string) {
  const rows = lines(words)
  for (const [i, row] of rows.entries()) {
    const token = rowText(row).match(
      /(?:身份证|证件|护照)号码?:?\s*([A-Za-z0-9*×•·-]{6,32})(?![A-Za-z0-9*×•·-])/,
    )?.[1]
    if (token) return token
    const index = row.findIndex((w) => /(?:身份证|证件|护照)号码?:?$/.test(w.text))
    if (index >= 0 && rows[i + 1]) {
      const cell = column(row, index, rows[i + 1])
      if (/^[A-Za-z0-9*×•·-]{6,32}$/.test(cell)) return cell
    }
  }
  if (type !== '铁路电子客票' && type !== '航空运输电子客票行程单') return
  for (const row of rows) {
    if (row.length >= 2 && passenger(row[1].text) && /^(?:\d{17}[\dXx]|\d{15})$/.test(row[0].text))
      return row[0].text
    const token = rowText(row).match(
      /(?<![A-Za-z0-9])([A-Za-z0-9]*[*×•]{2,}[A-Za-z0-9]{2,})(?![A-Za-z0-9])/,
    )?.[1]
    if (token) return token
  }
}

function taxCell(label: Word, raw: string, words: Word[]) {
  // Shorter labels and taller values sometimes fall in adjacent rows.
  const nearby = words.filter(
    (w) => w.x > label.x && w.x >= label.right - 0.02 && Math.abs(w.y - label.y) < label.height * 0.6,
  )
  let right = label.right
  for (const w of nearby.sort((a, b) => a.x - b.x)) {
    if (w.x - right > (raw ? 0.018 : 0.1) || !/^[:A-Za-z0-9×]+$/.test(w.text)) break
    raw += w.text.replace(/^:+/, '')
    right = w.right
  }
  return taxId(raw)
}
export function parties(rows: Word[][]) {
  const fields: Fields = {}
  const words = rows.flat()
  for (const row of rows) {
    if (row.some((w) => /项目名称|价税合计|出行人|备注/.test(w.text))) break
    for (const [i, w] of row.entries()) {
      const text = w.text
      if (text.includes('证件')) continue
      const namedBuyer =
        /购买方|购方/.test(text) ||
        (text.includes('信用代码') && row.some((cell) => cell.text.includes('购买方名称')))
      const seller = /销售方|销方/.test(text) || (w.x >= 0.48 && !namedBuyer)
      const cells = [...text.matchAll(taxLabel)]
      for (const [index, [, owner, raw]] of cells.entries()) {
        const sellerTax = owner ? owner.startsWith('销') : cells.length === 1 ? seller : index > 0
        const id = index === cells.length - 1 ? taxCell(w, raw, words) : taxId(raw)
        if (id) fields[sellerTax ? 'sellerTax' : 'buyerTax'] = id
      }
      if (!/^(?:(?:购买方|销售方|购方|销方)?名称|购买方:|销售方:)/.test(text)) continue
      let name = text.replace(/^(?:(?:购买方|销售方|购方|销方)?名称:?|购买方:|销售方:)/, '')
      for (let j = i + 1; j < row.length; j++) {
        const next = row[j]
        if (next.x - row[j - 1].right > (name ? 0.018 : 0.1) || /名称|税号|信用代码/.test(next.text)) break
        name += next.text
      }
      name = name.replace(/^:+/, '').split(/销售方名称|统一社会信用代码|纳税人识别号/)[0]
      if (name.length > 1 && !/名称:|税号:|证件|\d{15}/.test(name)) fields[seller ? 'seller' : 'buyer'] = name
    }
  }
  return fields
}
function charges(rows: Word[][], text: string) {
  const fields: Fields = {}
  const projects: string[] = []
  for (const row of rows) {
    const line = row.map((w) => w.text).join('')
    if (/价税合计|出行人|证件号码/.test(line)) break
    if (/合计|¥.*¥/.test(line)) {
      let totals = [...line.matchAll(/¥(-?[\d,]+\.\d\d)(?!\d)/g)].map((m) => m[1])
      if (!totals.length && line.startsWith('合计'))
        totals = row.map((w) => w.text).filter((s) => /^-?[\d,]+\.\d\d$/.test(s))
      if (totals.length === 2) {
        fields.netCents = money(totals[0], true)
        fields.taxCents = money(totals[1], true)
      } else if (totals.length === 1 && /\*{3}|免税|不征税/.test(line))
        fields.netCents = money(totals[0], true)
      break
    }
    const project =
      row
        .filter((w) => w.x < 0.165)
        .map((w) => w.text)
        .join('') || row[0].text
    if (/^\*[^*]+\*/.test(project)) projects.push(project)
    else if (projects.length && row[0].x < 0.15 && /^[\u3400-\u9fff*]{1,12}$/.test(project))
      projects[projects.length - 1] += project
  }
  if (projects.length) fields.summary = Array.from(new Set(projects)).join('、').slice(0, 500)
  const rates = rows.flat().flatMap((w) => w.text.match(/(?<!\d)\d{1,2}(?:\.\d+)?%/g) ?? [])
  fields.taxRate = Array.from(new Set(rates)).join('、')
  fields.taxExempt = text.match(/免税|不征税|零税率/)?.[0] ?? (/合计[^\n]*\*{3}/.test(text) ? '***' : '')
  fields.upperAmount = text.match(upperPattern)?.[0]
  fields.netCents ??= value(text, /不含税金额|金额合计/)
  fields.taxCents ??= value(text, /合计税额|税额合计|税额:/)
  return fields
}

const flightColumns = {
  票价: 'fareCents',
  民航发展基金: 'fundCents',
  燃油附加费: 'fuelCents',
  合计: 'cents',
  航班: 'service',
  航班号: 'service',
  日期: 'travelDate',
  时间: 'departureTime',
  舱位: 'seatClass',
  旅客姓名: 'passenger',
  出发地: 'departure',
  目的地: 'destination',
} as const
function flightTable(rows: Word[][], fields: Fields) {
  for (const [i, row] of rows.entries()) {
    if (!rows[i + 1] || row.filter((w) => Object.hasOwn(flightColumns, w.text)).length < 2) continue
    for (const [j, w] of row.entries()) {
      const key = flightColumns[w.text as keyof typeof flightColumns]
      if (!key || fields[key]) continue
      const cell = column(row, j, rows[i + 1])
      if (key === 'cents' || key === 'fareCents' || key === 'fuelCents' || key === 'fundCents')
        fields[key] = money(cell.replace(/^(?:CNY)?¥?/, ''), true)
      else if (key === 'travelDate') fields[key] = iso(cell)
      else if (key === 'passenger') fields[key] = passenger(cell)
      else if (/^[\u3400-\u9fffA-Z0-9:]{1,24}$/.test(cell)) fields[key] = cell
    }
  }
}
function itinerary(rows: Word[][], text: string, rail: boolean) {
  const station = /([^:\n]+?)(?=\n|$|到达站|终到站|到达机场|目的地|座位|航班)/
  const fields: Fields = {
    maskedId: masked(text),
    passenger: passenger(
      field(text, /旅客姓名|乘机人(?:姓名)?|乘车人(?:姓名)?|旅客|乘客/, /([\u3400-\u9fffA-Za-z·/.-]+)/),
    ),
    departure: field(text, /始发站|出发站|出发地|出发机场|起飞机场/, station),
    destination: field(text, /终到站|到达站|目的地|到达地|到达机场|目的机场/, station),
    seatClass: field(text, /席别|舱位|座席/, station),
    carriage: field(text, /车厢/, station),
    seat: field(text, /座位号|座位/, station),
    service: field(text, /车次|航班号?/, /([A-Z0-9]{2,9})/),
    ticketNumber: field(text, /电子客票号码?|电子票号|客票号码?|(?<!发)票号/, /([A-Z0-9-]{8,30})/),
    travelDate: iso(field(text, /(?:乘车|出发|航班|乘机|起飞|旅行)日期/, date)),
    departureTime: field(text, /出发时间|起飞时间|\d日/, /([0-2]\d:[0-5]\d)/),
    fareCents: value(text, /票价|票款/),
    fuelCents: value(text, /燃油附加费?|燃油费/),
    fundCents: value(text, /民航发展基金|机场建设费/),
    refundCents: value(text, /退款金额|退还金额|退票款/),
  }
  if (!rail) {
    flightTable(rows, fields)
    return fields
  }
  for (const row of rows) {
    const line = row.map((w) => w.text).join('')
    if (/\d{1,2}:\d{2}开/.test(line)) {
      fields.travelDate = iso(line.match(date)?.[1] ?? '')
      fields.carriage = line.match(/加?\d{1,2}车/)?.[0]
      fields.seat = line.match(/车([0-9A-Z]+号(?:[上中下]铺)?)/)?.[1]
      fields.seatClass = line.match(/商务座|特等座|[一二]等[座卧]|硬座|软座|无座|[软硬]卧/)?.[0]
    }
    if (
      row.length >= 3 &&
      row[0].y < 0.55 &&
      /^[A-Z]?\d{1,5}$/.test(row[1].text) &&
      passenger(row[0].text) &&
      passenger(row[2].text)
    ) {
      fields.departure = row[0].text.replace(/站$/, '')
      fields.service = row[1].text
      fields.destination = row[2].text.replace(/站$/, '')
    }
    if (row.length === 2 && masked(row[0].text) && passenger(row[1].text)) fields.passenger = row[1].text
  }
  return fields
}
export function visible(words: Word[]): Fields | undefined {
  const rows = lines(words)
  const text = rows.map((row) => row.map((w) => w.text).join('')).join('\n')
  const rail = /铁路电子客票/.test(text) || (/铁路/.test(text) && /票价/.test(text))
  const air =
    /航空运输电子客票行程单/.test(text) || (/行程单/.test(text) && /航班/.test(text) && /票价/.test(text))
  const invoiceNumber = /(\d{20}|\d{8})(?!\d)/
  let number = field(text, /(?<!原)(?<!蓝字)发票号码/, invoiceNumber)
  if (!number && text.includes('价税合计')) {
    const candidates = new Set(words.map((w) => w.text).filter((s) => /^\d{20}$/.test(s)))
    if (candidates.size === 1) number = Array.from(candidates)[0]
  }
  if (!(
    rail ||
    air ||
    text.includes('价税合计') ||
    (number && /开票日期|发票代码|电子发票|普通发票|税号|小写/.test(text))
  ))
    return
  const fields: Fields = {
    type: text.match(/增值税专用发票|普通发票|专用发票/)?.[0] ?? '电子发票',
    number,
    code: field(text, /发票代码/, /(\d{10,12})(?!\d)/),
    date: iso(field(text, /开票日期/, date)),
    originalNumber: field(text, /原(?:蓝字)?发票号码?|蓝字发票号码?/, invoiceNumber),
    ...parties(rows),
    ...charges(rows, text),
  }
  fields.cents = value(text, /小写\)?|价税合计|(?<!不)含税金额/)
  if (rail || air) {
    fields.type = rail ? '铁路电子客票' : '航空运输电子客票行程单'
    Object.assign(fields, itinerary(rows, text, rail))
    fields.cents = value(text, rail ? /退票费|改签费|票价/ : /合计|总计|实付金额/) ?? fields.cents
  }
  if (/红字|红冲/.test(text) || (fields.cents ?? 0) < 0) fields.operation = '红字'
  else if (/退票费|退款金额|退票款|退票(?![\u3400-\u9fff])/.test(text)) fields.operation = '退票'
  else if (text.includes('改签')) fields.operation = '改签'
  fields.checkIn = iso(field(text, /入住(?:时间|日期)?/, date))
  fields.checkOut = iso(field(text, /(?:退房|离店)(?:时间|日期)?/, date))
  if (fields.checkIn || fields.checkOut || category(fields) === '住宿费')
    fields.hotel = text.match(/(?:酒店名称|住宿地点|入住酒店):([^\n:]+)/)?.[1]
  return fields
}
