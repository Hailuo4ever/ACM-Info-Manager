import { useState } from 'react'
import { Button, Dropdown, Input, Modal, Select, message } from 'antd'
import { ArrowLeftOutlined, ArrowRightOutlined, CopyOutlined, DownloadOutlined } from '@ant-design/icons'
import { Link, useSearchParams } from 'react-router-dom'
import { awardColumns, type AwardReport } from '@club/shared'
import { AdminData, Heading } from './admin-ui'
import { named, options } from './ui'
import './directory.css'

const keyColumns = [
  { index: 12, label: '年度' },
  { index: 6, label: '级别' },
  { index: 4, label: '竞赛名称' },
  { index: 7, label: '获奖等级' },
  { index: 2, label: '姓名' },
  { index: 8, label: '指导老师' },
  { index: 12, label: '时间' },
]
const allColumns = awardColumns.map((name, index) => ({
  index,
  label: ['项数序号', '人次序号'][index] ?? name,
}))

export function AwardStatistics() {
  const [params] = useSearchParams()
  return (
    <AdminData<AwardReport> path={`award-statistics/rows?${params}`}>
      {(report) => <StatisticsTable {...report} />}
    </AdminData>
  )
}
function StatisticsTable({ contests, years, levels, rows, count }: AwardReport) {
  const [params, setParams] = useSearchParams()
  const [full, setFull] = useState(false)
  const columns = full ? allColumns : keyColumns
  const [manual, setManual] = useState('')
  const year = params.get('year') || undefined
  const contest = params.get('contest') || undefined
  const level = params.get('level') || undefined
  const missing = new Set<string>()
  for (const { values } of rows) {
    values.forEach((value, i) => {
      if (!value && i > 0 && i < 13) missing.add(awardColumns[i].replace('\n', ''))
    })
  }
  function filter(key: string, value?: string | number) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, String(value))
    else next.delete(key)
    setParams(next, { replace: true })
  }
  async function copy(skipFirst = false) {
    const text = rows
      .map(({ values }) =>
        values
          .slice(skipFirst ? 1 : 0)
          .map((v) => {
            const value = String(v).replace(/[\t\n\r]+/g, ' ')
            return /^[=+@-]/.test(value) ? `'${value}` : value
          })
          .join('\t'),
      )
      .join('\r\n')
    try {
      await navigator.clipboard.writeText(text)
      message.success(`已复制 ${rows.length} 行，可粘贴到 ${skipFirst ? 'B5' : 'A5'}`)
    } catch {
      setManual(text)
    }
  }
  return (
    <section className="statistics">
      <Heading title="获奖统计">
        {contest && (
          <Link to={`/contests/${contest}?tab=export`}>
            <ArrowLeftOutlined /> 汇总与导出
          </Link>
        )}
        <Button
          href={`/api/admin/award-statistics?${params}`}
          disabled={!rows.length}
          icon={<DownloadOutlined />}
        >
          导出 Excel
        </Button>
        <Dropdown.Button
          type="primary"
          icon={<span aria-label="其他复制方式">▾</span>}
          disabled={!rows.length}
          onClick={() => copy()}
          menu={{
            items: [{ key: 'skip', label: '复制 B–N 列（保留已有项数序号）' }],
            onClick: () => copy(true),
          }}
        >
          <CopyOutlined /> 复制数据
        </Dropdown.Button>
      </Heading>
      <section className="award-report">
        <div className="award-filters">
          <Select
            allowClear
            aria-label="获奖年度"
            placeholder="全部年度"
            value={year}
            onChange={(v) => filter('year', v)}
            options={[...options(years), { value: 'undated', label: '时间待补' }]}
          />
          <Select
            allowClear
            aria-label="筛选竞赛级别"
            placeholder="全部级别"
            value={level}
            options={options(levels)}
            onChange={(v) => filter('level', v)}
          />
          <Select
            showSearch
            optionFilterProp="label"
            allowClear
            aria-label="选择比赛"
            placeholder="全部比赛"
            value={contest}
            options={named(contests)}
            onChange={(v) => filter('contest', v)}
          />
          <span className="award-count">
            已确认学生奖项 <b>{count}</b> 项 <b>{rows.length}</b> 人次
          </span>
        </div>
        {missing.size > 0 && <p className="archive-note">部分记录待补充　{[...missing].join('、')}</p>}
        {rows.length ? (
          <>
            <div key={String(full)} className="award-table" tabIndex={0}>
              <table aria-label="学生获奖统计明细">
                <thead>
                  <tr>
                    {columns.map(({ label }) => (
                      <th key={label}>{label}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ contest: contestId, registration, values }) => (
                    <tr key={String(values[1])}>
                      {columns.map(({ index, label }) => {
                        const value = values[index]
                        const missing = !value && index > 0 && index < 13
                        const date = String(value).split('.')
                        return (
                          <td key={label} className={missing ? 'missing' : undefined}>
                            {index === 4 ? (
                              <Link
                                to={`/contests/${contestId}?tab=awards&status=已确认&registration=${registration}`}
                              >
                                {value}
                              </Link>
                            ) : missing ? (
                              '—'
                            ) : !full && index === 12 ? (
                              label === '年度' ? (
                                date[0]
                              ) : (
                                date
                                  .slice(1)
                                  .map((s) => s.padStart(2, '0'))
                                  .join('.')
                              )
                            ) : (
                              value
                            )}
                          </td>
                        )
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="award-view">
              <span className="muted">
                {full ? '已显示完整明细' : '已显示关键列'}　·　复制时保留全部 14 列
              </span>
              <Button type="text" onClick={() => setFull(!full)}>
                {full ? '查看关键列' : '查看完整明细'} <ArrowRightOutlined aria-hidden />
              </Button>
            </div>
          </>
        ) : (
          <p className="no-matches">当前范围内暂无已确认的学生奖项</p>
        )}
      </section>
      <Modal
        title="请手动复制表格数据"
        open={!!manual}
        onCancel={() => setManual('')}
        footer={null}
        destroyOnHidden
      >
        <Input.TextArea
          aria-label="表格数据"
          readOnly
          autoFocus
          onFocus={(event) => event.target.select()}
          rows={7}
          value={manual}
        />
      </Modal>
    </section>
  )
}
