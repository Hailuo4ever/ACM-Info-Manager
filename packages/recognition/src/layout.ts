// Positions are relative to the page. y is the vertical center of the word.
export type Word = { text: string; x: number; y: number; right: number; height: number; score?: number }
export type Region = { left: number; top: number; right: number; bottom: number }
export const pageBounds: Region = { left: 0, top: 0, right: 1, bottom: 1 }
export function clean(text: string) {
  return text.normalize('NFKC').replace(/\s+/g, '').replaceAll('−', '-')
}

export function lines(words: Word[]) {
  const rows: Word[][] = []
  for (const word of words.toSorted((a, b) => a.y - b.y)) {
    const row = rows.at(-1)
    if (!row || word.y - row[0].y > 0.56 * Math.max(row[0].height, word.height)) rows.push([word])
    else row.push(word)
  }
  return rows.map((row) => row.sort((a, b) => a.x - b.x))
}
export function rowText(row: Word[]) {
  return row.map((w, i) => (i && w.x - row[i - 1].right > 0.018 ? '　' : '') + w.text).join('')
}
export function column(row: Word[], index: number, next: Word[]) {
  const left = index ? (row[index - 1].right + row[index].x) / 2 : 0
  const right = row[index + 1] ? (row[index].right + row[index + 1].x) / 2 : 1
  return next
    .filter((w) => (w.x + w.right) / 2 >= left && (w.x + w.right) / 2 < right)
    .map((w) => w.text)
    .join('')
}
// Stacked invoices start a new band. Headers on the same line indicate columns.
export function regions(words: Word[]): Region[] {
  const headers = words.filter((w) => /(?<!原)(?<!蓝字)发票号码/.test(w.text))
  if (headers.length < 2) return [pageBounds]
  const bands: Word[][] = []
  for (const word of headers.sort((a, b) => a.y - b.y)) {
    const last = bands.at(-1)
    if (!last || word.y - last[0].y > Math.max(0.04, word.height)) bands.push([word])
    else last.push(word)
  }
  const tops = bands.map(([word], i) => (i ? word.y - word.height * 0.8 : 0))
  return bands.flatMap((band, i) =>
    band.map((_, col) => ({
      left: col / band.length,
      top: tops[i],
      right: (col + 1) / band.length,
      bottom: tops[i + 1] ?? 1,
    })),
  )
}
export function inside(region: Region, x: number, y: number) {
  return region.left <= x && x < region.right && region.top <= y && y < region.bottom
}
export function section(words: Word[], region: Region) {
  const width = region.right - region.left
  return words
    .filter((w) => inside(region, (w.x + w.right) / 2, w.y))
    .map((w) => ({ ...w, x: (w.x - region.left) / width, right: (w.right - region.left) / width }))
}
