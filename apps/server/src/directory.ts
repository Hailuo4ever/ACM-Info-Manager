import { and, desc, eq, inArray, sql } from 'drizzle-orm'
import Excel from 'exceljs'
import {
  directoryFields,
  id,
  kinds,
  localTime,
  profiles,
  z,
  type Directory,
  type Profile,
  type Person,
  type Participation,
} from '@club/shared'
import { check, param, path, required, secret, type Store, type App } from './core.ts'
import { coaches, contests, items, people, roster, registrations } from './schema.ts'

export function sheet(book: Excel.Workbook, name: string, rows: (string | number)[][]) {
  const tab = book.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 1 }] })
  tab.addRows(rows)
  tab.columns.forEach((c) => (c.width = 22))
  tab.getRow(1).font = { bold: true, color: { argb: 'FF285EEA' } }
  return tab
}
export function directory(s: Store, kind?: Directory): Person[] {
  return s.db
    .select()
    .from(people)
    .where(kind ? eq(people.kind, kind) : undefined)
    .all()
    .map(({ id, data, kind, inactive, updated }) => ({
      ...(kind === 'members'
        ? profiles.members.parse(data)
        : { ...data, document: data.document ? '已登记' : '' }),
      id,
      kind,
      inactive,
      updated,
    }))
}
export function directoryRoutes(app: App, s: Store) {
  const { db } = s
  const get = (pid: string) => required(db.select().from(people).where(eq(people.id, pid)).get())
  function save(kind: Directory, input: Profile, pid?: string) {
    const previous = pid ? get(pid) : null
    check(!previous || previous.kind === kind)
    // Retain legacy fields on disk while limiting member edits to the current form.
    const data =
      kind === 'members'
        ? { ...previous?.data, ...input }
        : { ...input, document: input.document ? s.encrypt(input.document) : previous?.data.document || '' }
    const now = localTime(),
      values = { data, kind, number: data.number || null, updated: now }
    return pid
      ? db.update(people).set(values).where(eq(people.id, pid)).returning().get().id
      : db
          .insert(people)
          .values({ ...values, created: now })
          .returning()
          .get().id
  }
  const root = '/api/admin/:directory'
  const kindOf = (name: string) => z.enum(kinds).parse(name)
  app.get('/api/admin/directory/:directory', async (req) => directory(s, kindOf(path(req).directory)))
  app.get('/api/admin/directory/:directory/:id', async (req): Promise<Participation> => {
    const person = get(param(req))
    check(person.kind === kindOf(path(req).directory))
    const teacher = person.kind === 'teachers'
    const contestName = sql<string>`${contests.data} ->> 'name'`
    const start = sql<string>`coalesce(${contests.data} ->> 'start','')`
    const certificates = db
      .select({
        id: items.id,
        contestName,
        status: items.status,
        registration: sql<string>`${items.data} ->> 'registration'`,
        team: sql<string | null>`${items.data} ->> '$.snapshot.team'`,
        category: sql<string>`coalesce(nullif(${items.data} ->> '$.award.level',''), ${items.data} ->> 'category')`,
        date: sql<string>`coalesce(${items.data} ->> '$.award.date', ${items.data} ->> 'date', '')`,
      })
      .from(items)
      .innerJoin(contests, eq(items.contest, contests.id))
      .where(
        and(
          eq(items.type, 'awards'),
          inArray(items.status, ['已确认', '待核对']),
          teacher
            ? sql`${items.data} ->> 'teacher' = ${person.id}`
            : sql`(${items.data} ->> 'owner' = ${person.id} OR
           (${items.data} ->> 'owner' IS NULL AND ${items.data} ->> 'teacher' IS NULL AND
            EXISTS (SELECT 1 FROM json_each(${items.data}, '$.snapshot.people') WHERE value = ${person.id})))`,
        ),
      )
      .orderBy(desc(sql`${items}.rowid`))
      .all()
    const pending = new Set(certificates.filter((c) => c.status === '待核对').map((c) => c.registration))
    return {
      registrations: db
        .select({
          id: registrations.id,
          team: registrations.name,
          contest: registrations.contest,
          contestName,
          start,
        })
        .from(registrations)
        .innerJoin(contests, eq(registrations.contest, contests.id))
        .where(
          teacher
            ? sql`EXISTS (SELECT 1 FROM ${coaches} WHERE ${coaches.registration} = ${registrations.id} AND ${coaches.teacher} = ${person.id})`
            : sql`${registrations.member} = ${person.id} OR EXISTS (SELECT 1 FROM ${roster} WHERE ${roster.registration} = ${registrations.id} AND ${roster.member} = ${person.id})`,
        )
        .orderBy(desc(start))
        .all()
        .map((r) => ({ ...r, pending: pending.has(r.id) })),
      awards: certificates.flatMap(({ status, ...award }) => (status === '已确认' ? [award] : [])),
    }
  })
  app.post(root + '/save', async (req) => {
    const kind = kindOf(path(req).directory),
      { id: pid, ...data } = profiles[kind].extend({ id: id.optional() }).parse(req.body)
    const saved = save(kind, data, pid)
    s.log(req.user, `保存档案 #${saved}`)
    return { id: saved }
  })
  app.post(root + '/:id/status', async (req) => {
    const { inactive } = z.object({ inactive: z.boolean() }).parse(req.body)
    return db.transaction(() => {
      const p = get(param(req))
      check(p.kind === kindOf(path(req).directory))
      db.update(people).set({ inactive, updated: localTime() }).where(eq(people.id, p.id)).run()
      const action = p.kind === 'members' ? (inactive ? '退役' : '恢复现役') : inactive ? '停用' : '启用'
      s.log(req.user, `${action} #${p.id}`)
      return { ok: true }
    })
  })
  app.get('/api/admin/teachers/:id/document', async (req) => {
    const p = get(param(req))
    check(p.kind === 'teachers')
    s.log(req.user, `查看证件 #${p.id}`)
    return { value: s.decrypt(p.data.document || '') }
  })
  app.get(root + '/sheet', async (req, res) => {
    const kind = kindOf(path(req).directory),
      template = (req.query as { template?: string }).template === '1'
    const cols = directoryFields(kind).filter(
      (f) => template || ['name', 'college', 'className'].includes(f.key),
    )
    const book = new Excel.Workbook()
    sheet(book, '档案', [
      cols.map((c) => c.title),
      ...(template
        ? []
        : directory(s, kind)
            .filter((p) => !p.inactive)
            .map((p) => cols.map((c) => p[c.key] || ''))),
    ])
    s.log(req.user, `下载${template ? '模板' : '名单'} ${kind}`)
    return res
      .header('Content-Disposition', `attachment; filename=${kind}.xlsx`)
      .send(Buffer.from(await book.xlsx.writeBuffer()))
  })
  type Line = { row: number; data: Profile; match?: string; similar: string[]; error: string }
  const previews = new Map<string, { time: number; admin: string; kind: Directory; rows: Line[] }>()
  app.post(root + '/preview', async (req) => {
    const kind = kindOf(path(req).directory),
      file = required(await req.file()),
      book = new Excel.Workbook()
    await book.xlsx
      .load(Uint8Array.from(await file.toBuffer()).buffer)
      .catch(() => check(false, '请上传有效的 Excel 文件', 400))
    const tab = required(book.worksheets[0]),
      person = profiles[kind],
      fields = directoryFields(kind),
      stored = directory(s, kind),
      rows: Line[] = [],
      numbers = new Set<string>()
    tab.eachRow((row, i) => {
      if (i === 1) return
      const input: Record<string, string> = {}
      row.eachCell((cell, n) => {
        const field = fields.find((f) => f.title === tab.getRow(1).getCell(n).text.trim())
        if (field) input[field.key] = cell.text.trim()
      })
      const parsed = person.safeParse(input),
        data = parsed.success ? parsed.data : person.parse({ name: input.name || '缺少姓名' })
      const match = data.number ? stored.find((p) => p.number === data.number) : undefined
      const similar = stored
        .filter((p) => p.name === data.name && (!data.number || !p.number))
        .map((p) => p.id)
      let error = parsed.success ? '' : '请检查档案字段'
      if (data.number && numbers.has(data.number)) error = '编号重复'
      if (match && match.name !== data.name) error = '姓名与库中编号冲突'
      if (!data.number && rows.some((r) => !r.data.number && r.data.name === data.name))
        error = '同名缺编号，请拆分或补全'
      numbers.add(data.number)
      rows.push({ row: i, data, match: match?.id, similar, error })
    })
    check(rows.length, '表格没有数据', 400)
    const token = secret()
    previews.set(token, { admin: req.user.id, kind, rows, time: Date.now() })
    return { token, rows: rows.map(({ data, ...r }) => ({ ...r, name: data.name, number: data.number })) }
  })
  const timer = setInterval(() => {
    for (const [key, p] of previews) if (Date.now() - p.time > 900000) previews.delete(key)
  }, 60000)
  timer.unref()
  app.addHook('onClose', async () => {
    clearInterval(timer)
  })
  app.post(root + '/import', async (req) => {
    const { token, choices } = z
      .object({
        token: z.string(),
        choices: z.record(z.string(), z.union([id, z.literal('new')])).default({}),
      })
      .parse(req.body)
    const p = required(previews.get(token))
    check(p.kind === path(req).directory && p.admin === req.user.id)
    db.transaction(() => {
      const matched = new Set<string>()
      for (const line of p.rows) {
        check(!line.error, `第 ${line.row} 行${line.error}`, 400)
        const pid = line.match ?? choices[line.row]
        if (!line.match && line.similar.length)
          check(pid === 'new' || line.similar.includes(pid), `请确认第 ${line.row} 行同名人员`, 400)
        if (pid && pid !== 'new') {
          check(
            (pid === line.match || line.similar.includes(pid)) && !matched.has(pid),
            '重复或无效匹配',
            409,
          )
          matched.add(pid)
          const prev = get(pid).data
          check(
            prev.name === line.data.name &&
              (!prev.number || !line.data.number || prev.number === line.data.number),
            '档案有变动，请重新预览',
            409,
          )
          const patch = Object.fromEntries(Object.entries(line.data).filter(([, v]) => v))
          save(p.kind, profiles[p.kind].parse({ ...prev, document: '', ...patch }), pid)
        } else save(p.kind, line.data)
      }
      s.log(req.user, `批量导入档案 ${p.rows.length} 人`)
    })
    previews.delete(token)
    return { ok: true }
  })
}
