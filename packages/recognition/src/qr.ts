import { readFileSync } from 'node:fs'
import { prepareZXingModule, readBarcodes } from 'zxing-wasm/reader'
import { clean } from './layout.ts'
import { iso, money, type Fields } from './values.ts'

prepareZXingModule({
  overrides: {
    wasmBinary: new Uint8Array(
      readFileSync(new URL(import.meta.resolve('zxing-wasm/reader/zxing_reader.wasm'))),
    ).buffer,
  },
})
export type Code = { x: number; y: number; fields: Fields }
export function qrFields(raw: string): Fields | undefined {
  const [prefix, type, code, number, amount, when] = clean(raw).split(',')
  const date = iso(when ?? '')
  if (prefix !== '01' || !date) return
  if (['31', '32'].includes(type) && /^\d{20}$/.test(number))
    return { number, date, cents: money(amount, true) }
  // On older VAT codes the QR amount excludes tax.
  if (['01', '04', '10'].includes(type) && /^\d{10,12}$/.test(code) && /^\d{8}$/.test(number))
    return { number, code, date, netCents: money(amount, true) }
}
export async function codes(bytes: Uint8Array, width: number, height: number) {
  const results = await readBarcodes(bytes, { formats: ['QRCode'], tryHarder: true })
  const found: Code[] = []
  for (const { text, position } of results) {
    const fields = qrFields(text)
    if (!fields) continue
    const { topLeft, bottomRight } = position
    found.push({
      x: (topLeft.x + bottomRight.x) / (2 * width),
      y: (topLeft.y + bottomRight.y) / (2 * height),
      fields,
    })
  }
  return found
}
