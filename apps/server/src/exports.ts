import Excel from 'exceljs'
import archiver from 'archiver'
import { eq } from 'drizzle-orm'
import { files } from './schema.ts'
import {
  types,
  memberIds,
  materialLabel,
  z,
  total,
  expenseCategory,
  expenseSummary,
  invoiceFields,
  invoiceLabels,
  certificateInfo,
  awardStatistics,
  awardColumns,
  text,
  contestId,
  type AwardReport,
} from '@club/shared'
import { records } from './collection.ts'
import { allRegistrations } from './registrations.ts'
import { competition, allContests } from './contests.ts'
import { directory, sheet } from './directory.ts'
import { inspect } from './recognition.ts'
import { path, type App, type Store } from './core.ts'
import { filePath } from './attachments.ts'
import { safeSegment as safe } from './filenames.ts'

function statistics(s: Store, query: unknown) {
  const filter = z
    .object({ year: text.optional(), contest: contestId.optional(), level: text.optional() })
    .parse(query)
  const contests = allContests(s)
  const items = records(s, 'awards', undefined, true).filter((item) => !item.teacher)
  const result = awardStatistics(
    { contests, registrations: allRegistrations(s, filter.contest), people: directory(s), items },
    filter,
  )
  return { ...result, filter, contests, items }
}
export function exportRoutes(app: App, s: Store) {
  app.get('/api/admin/award-statistics/rows', async (req): Promise<AwardReport> => {
    const { rows, count, contests, items } = statistics(s, req.query)
    return {
      count,
      rows: rows.map(({ item, values }) => ({
        contest: item.contest,
        registration: item.registration,
        values,
      })),
      contests: contests.map(({ id, name }) => ({ id, name })),
      years: [...new Set(items.map((item) => certificateInfo(item).date.slice(0, 4)).filter(Boolean))]
        .sort()
        .reverse(),
      levels: [...new Set(contests.map((c) => c.level).filter(Boolean))],
    }
  })
  app.get('/api/admin/award-statistics', async (req, res) => {
    const { rows, filter } = statistics(s, req.query)
    const book = new Excel.Workbook()
    const tab = sheet(book, '获奖统计', [awardColumns, ...rows.map((r) => r.values)])
    const widths = [12, 14, 12, 16, 40, 36, 12, 14, 16, 20, 18, 24, 16, 26]
    tab.columns.forEach((column, i) => {
      column.width = widths[i]
      column.alignment = { vertical: 'middle', wrapText: true }
    })
    tab.getColumn(4).numFmt = '@'
    tab.getRow(1).height = 32
    const scope = filter.year === 'undated' ? '时间待补' : filter.year || ''
    const filename = `${scope}学生学科竞赛和科技活动获奖统计.xlsx`
    s.log(req.user, `导出获奖统计 ${rows.length} 人次`)
    return res
      .type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')
      .header(
        'Content-Disposition',
        `attachment; filename=awards.xlsx; filename*=UTF-8''${encodeURIComponent(filename)}`,
      )
      .send(Buffer.from(await book.xlsx.writeBuffer()))
  })
  app.get('/api/admin/contests/:id/exports/:type', async (req, res) => {
    const type = z.enum([...types, 'roster']).parse(path(req).type),
      c = competition(s, path(req).id)
    const { registration, category, format } = req.query as Record<string, string>
    const selectedCategory = type === 'expenses' && category ? expenseCategory(category) : category
    const book = new Excel.Workbook(),
      zip = archiver('zip', { zlib: { level: 2 } })
    const rows =
      type === 'roster'
        ? []
        : records(s, type, c.id, true).filter(
            (v) =>
              (!registration || String(v.registration) === registration) &&
              (!selectedCategory || v.category === selectedCategory),
          )
    const people = directory(s),
      name = (id: string) => people.find((p) => p.id === id)?.name || ''
    if (type === 'roster') {
      const data = allRegistrations(s, c.id).flatMap((t) =>
        memberIds(t).map((id) => {
          const m = people.find((p) => p.id === id)!
          return [
            ...(t.kind === 'team' ? [t.name] : []),
            m.name,
            m.college,
            m.className || '',
            t.teachers.map(name).join('、'),
          ]
        }),
      )
      sheet(book, '参赛名单', [[...(c.solo ? [] : ['队伍']), '姓名', '学院', '班级', '指导老师'], ...data])
    } else if (type === 'expenses') {
      for (const { title, rows: groups } of expenseSummary(rows, c.solo)) {
        sheet(book, `按${title}汇总`, [
          [title, '组数', '核定金额（元）'],
          ...groups.map((group) => [group.label, group.count, group.cents / 100]),
          ['合计', rows.length, total(rows) / 100],
        ])
      }
      sheet(book, '材料组明细', [
        [
          '编号',
          ...(c.solo ? [] : ['队伍']),
          '提交人',
          c.solo ? '参赛人' : '归属',
          '类别',
          '申报金额',
          '核定金额',
        ],
        ...rows.map((v) => [
          v.id,
          ...(v.snapshot.team ? [v.snapshot.team] : []),
          v.snapshot.submitter,
          v.snapshot.owner,
          v.category,
          v.cents / 100,
          v.approved! / 100,
        ]),
      ])
      const byItem = Map.groupBy(inspect(s, rows), (job) => job.item)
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
                if (key === 'suggestedCategory' && i.suggestedCategory)
                  return expenseCategory(i.suggestedCategory)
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
        [
          '比赛',
          ...(c.solo ? [] : ['队伍']),
          '获奖对象',
          '奖项',
          '证书编号',
          '颁发日期',
          '获奖等级',
          '获奖时间',
          '统计备注',
        ],
        ...rows.map((v) => [
          c.name,
          ...(v.snapshot.team ? [v.snapshot.team] : []),
          v.teacher || v.owner ? v.snapshot.owner : v.snapshot.names.join('、'),
          v.category,
          v.code,
          v.date,
          certificateInfo(v).level,
          certificateInfo(v).date,
          certificateInfo(v).note,
        ]),
      ])
    // Lock the document set before the first asynchronous step of a ZIP export.
    if (type !== 'roster' && format !== 'xlsx') {
      s.activeArchives++
      res.raw.once('close', () => {
        s.activeArchives--
      })
    }
    const buffer = Buffer.from(await book.xlsx.writeBuffer())
    s.log(req.user, `比赛 #${c.id} 导出 ${type}`)
    if (type === 'roster' || format === 'xlsx')
      return res.header('Content-Disposition', `attachment; filename=${type}.xlsx`).send(buffer)
    zip.append(buffer, { name: type === 'expenses' ? '报销汇总.xlsx' : '获奖台账.xlsx' })
    const removed = new Set(
      s.db
        .select({ id: files.id })
        .from(files)
        .where(eq(files.kind, '已清理'))
        .all()
        .map((f) => f.id),
    )
    if (res.raw.destroyed) return
    for (const v of rows) {
      const { team, owner } = v.snapshot
      const base =
        type === 'expenses'
          ? `${team ? safe(team) + '/' : ''}${safe(owner)}/${v.id}_${safe(v.category)}_${(v.approved! / 100).toFixed(2)}元`
          : `${v.teacher ? '指导老师' : v.owner ? '个人' : '团队'}证书/${v.id}_${team ? safe(team) + '_' : ''}${safe(owner)}_${safe(v.category)}`
      v.files.forEach((f, i) => {
        if (removed.has(f.id)) {
          zip.append(`${materialLabel(f.kind)}原件已清理　${f.name}`, {
            name: `${base}/${i + 1}_原件已清理.txt`,
          })
          return
        }
        zip.file(filePath(s, f.id), {
          name: `${base}/${type === 'expenses' ? materialLabel(f.kind) + '/' : ''}${f.name}`,
        })
      })
    }
    zip.on('warning', (e) => zip.destroy(e))
    void zip.finalize()
    return res
      .type('application/zip')
      .header('Content-Disposition', `attachment; filename=${type}.zip`)
      .send(zip)
  })
}
