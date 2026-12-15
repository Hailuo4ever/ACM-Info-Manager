import Excel from 'exceljs'
import archiver from 'archiver'
import { types, z, total, expenseSummary, invoiceFields, invoiceLabels } from '@club/shared'
import { allItems } from './collection.ts'
import { competition, allTeams } from './contests.ts'
import { directory, sheet } from './directory.ts'
import { inspect } from './recognition.ts'
import { param, path, type App, type Store } from './core.ts'
import { filePath } from './attachments.ts'
const safe = (value: string) =>
  value
    .replace(/[<>:"/\\|?*\x00-\x1f.]/g, '_')
    .trim()
    .slice(0, 64) || '附件'
export function exportRoutes(app: App, s: Store) {
  app.get('/api/admin/contests/:id/exports/:type', async (req, res) => {
    const type = z.enum([...types, 'roster']).parse(path(req).type),
      c = competition(s, param(req))
    const { team, category, format } = req.query as Record<string, string>
    const book = new Excel.Workbook(),
      zip = archiver('zip', { zlib: { level: 2 } })
    const records = allItems(s)
    const rows = records.filter(
      (v) =>
        v.type === type &&
        v.contest === c.id &&
        v.status === '已确认' &&
        (!team || String(v.team) === team) &&
        (!category || v.category === category),
    )
    const people = directory(s),
      name = (id: number) => people.find((p) => p.id === id)?.name || ''
    if (type === 'roster') {
      const data = allTeams(s, c.id).flatMap((t) =>
        t.people.map((id) => {
          const m = people.find((p) => p.id === id)!
          return [t.name, m.name, m.college, m.className || '', t.teachers.map(name).join('、')]
        }),
      )
      sheet(book, '参赛名单', [['队伍', '姓名', '学院', '班级', '指导老师'], ...data])
    } else if (type === 'expenses') {
      for (const { title, rows: groups } of expenseSummary(rows)) {
        sheet(book, `按${title}汇总`, [
          [title, '组数', '核定金额（元）'],
          ...groups.map((group) => [group.label, group.count, group.cents / 100]),
          ['合计', rows.length, total(rows) / 100],
        ])
      }
      sheet(book, '材料组明细', [
        ['编号', '队伍', '提交人', '归属', '类别', '申报金额', '核定金额'],
        ...rows.map((v) => [
          v.id,
          v.snapshot.team,
          v.snapshot.submitter,
          v.snapshot.owner,
          v.category,
          v.cents / 100,
          v.approved! / 100,
        ]),
      ])
      const byItem = Map.groupBy(inspect(s, records), (job) => job.item)
      const extra = invoiceFields.filter(
        (key) => !['type', 'number', 'code', 'date', 'cents', 'maskedId'].includes(key),
      )
      sheet(book, '发票明细', [
        [
          '材料组',
          '票种',
          '发票代码',
          '号码',
          '开票日期',
          '金额',
          ...extra.map((key) => invoiceLabels[key]),
          '费用类别',
          '来源',
          '页码',
          '异常提示',
        ],
        ...rows.flatMap((v) =>
          (byItem.get(v.id) ?? []).flatMap((j) =>
            (j.corrected ?? j.original).map((i, index) => [
              v.id,
              i.type,
              i.code,
              i.number,
              i.date,
              i.cents === null ? '待核对' : i.cents / 100,
              ...extra.map((key) => {
                const value = i[key]
                return typeof value === 'number' ? value / 100 : (value ?? '')
              }),
              v.category,
              j.corrected ? '人工修正' : i.source,
              i.pages.join('、'),
              [...j.checks[index].issues, j.corrected ? '' : j.error].filter(Boolean).join('；'),
            ]),
          ),
        ),
      ])
    } else
      sheet(book, '获奖台账', [
        ['比赛', '队伍', '获奖对象', '奖项', '证书编号', '颁发日期'],
        ...rows.map((v) => [
          c.name,
          v.snapshot.team,
          v.teacher || v.owner ? v.snapshot.owner : v.snapshot.names.join('、'),
          v.category,
          v.code,
          v.date,
        ]),
      ])
    const buffer = Buffer.from(await book.xlsx.writeBuffer())
    s.log(req.user, `比赛 #${c.id} 导出 ${type}`)
    if (type === 'roster' || format === 'xlsx')
      return res.header('Content-Disposition', `attachment; filename=${type}.xlsx`).send(buffer)
    zip.append(buffer, { name: type === 'expenses' ? '报销汇总.xlsx' : '获奖台账.xlsx' })
    for (const v of rows) {
      const { team, owner } = v.snapshot
      const base =
        type === 'expenses'
          ? `${safe(team)}/${safe(owner)}/${v.id}_${safe(v.category)}_${(v.approved! / 100).toFixed(2)}元`
          : `${v.teacher ? '指导老师' : v.owner ? '个人' : '团队'}证书/${v.id}_${safe(team)}_${safe(owner)}_${safe(v.category)}`
      v.files.forEach((f, i) =>
        zip.file(filePath(s, f.id), {
          name: `${base}/${type === 'expenses' ? f.kind + '/' : ''}${i + 1}_${safe(f.name.slice(0, f.name.lastIndexOf('.')))}.${safe(f.name.split('.').at(-1)!)}`,
        }),
      )
    }
    zip.on('warning', (e) => zip.destroy(e))
    void zip.finalize()
    return res
      .type('application/zip')
      .header('Content-Disposition', `attachment; filename=${type}.zip`)
      .send(zip)
  })
}
