import { XMLParser } from 'fast-xml-parser'
import { clean } from './layout.ts'
import { iso, masked, passenger, taxId, money, type Fields } from './values.ts'

// Treat all identifiers as text, including leading zeroes and 20-digit invoice numbers.
const xml = new XMLParser({
  parseTagValue: false,
  removeNSPrefix: true,
  processEntities: false,
  ignoreAttributes: true,
})
export function railway(data: Uint8Array): Fields | undefined {
  if (data.length > 4 * 1024 * 1024) return
  const raw = Buffer.from(data).toString('utf8')
  if (!raw.includes('ElectronicInvoiceRailwayETicketNumber') || /<!DOCTYPE|<!ENTITY/i.test(raw)) return
  const tags = new Map<string, string>()
  try {
    const pending: object[] = [xml.parse(raw)]
    while (pending.length) {
      for (const [tag, value] of Object.entries(pending.pop()!)) {
        if (typeof value === 'string') tags.set(tag, clean(value))
        else if (value && typeof value === 'object') pending.push(value)
      }
    }
  } catch {
    return
  }
  const get = (key: string) => tags.get(key) ?? ''
  const number = get('ElectronicInvoiceRailwayETicketNumber')
  if (!/^(\d{8}|\d{20})$/.test(number)) return
  const rate = get('TaxRate')
  const business = get('TypeOfBusiness')
  const ticketType = get('TypeOfRailwayTicket')
  const operation = business === '退' ? '退票' : business === '改' ? '改签' : ''
  const cents = money(get('Fare'), true)
  return {
    number,
    type: '铁路电子客票',
    date: iso(get('DateOfIssue')),
    cents,
    buyer: get('NameOfPurchaser'),
    seller: get('IssueParty'),
    buyerTax: taxId(get('UnifiedSocialCreditCodeOfPurchaser')),
    sellerTax: taxId(get('IssuePartyCode')),
    travelDate: iso(get('TravelDate')),
    departure: get('DepartureStation'),
    destination: get('DestinationStation'),
    service: get('TrainNumber'),
    departureTime: get('DepartureTime'),
    seatClass: get('SeatLevel'),
    carriage: get('Carriage'),
    seat: get('Seat'),
    ticketNumber: get('ETicketNumber'),
    originalNumber: get('OriginalInvoiceNumber'),
    voucherType: get('TypeOfVoucher'),
    departurePinyin: get('PhonicsOfDepartureStation'),
    destinationPinyin: get('PhonicsOfDestinationStation'),
    airConditioning: get('AirConditioningCharacteristics'),
    currency: get('measure').match(/^(?:iso4217:)?([A-Z]{3})$/)?.[1],
    railTicketType: ticketType === '学' ? '学生票' : ticketType === '孩' ? '儿童票' : ticketType,
    taxRate: /^(?:0(?:\.\d+)?|1(?:\.0+)?)$/.test(rate) ? Number((Number(rate) * 100).toFixed(8)) + '%' : '',
    passenger: passenger(get('Name')),
    maskedId: masked(get('IdNumber')),
    netCents: money(get('TotalAmountExcludingTax'), true),
    taxCents: money(get('TaxAmount'), true),
    refundCents: money(get('AmountRefunded'), true),
    railBusiness: operation || (business === '售' ? '售票' : business),
    operation,
    fareCents: operation ? undefined : cents,
  }
}
