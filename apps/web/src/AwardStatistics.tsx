import { useState } from 'react'
import { Button, Dropdown, Input, Modal, Select, message } from 'antd'
import { CopyOutlined, DownloadOutlined } from '@ant-design/icons'
import { Link, useSearchParams } from 'react-router-dom'
import { awardColumns, awardStatistics, certificateInfo } from '@club/shared'
import { Heading, useBoard } from './admin-ui'
import { named, options } from './ui'

export function AwardStatistics() {
  const board = useBoard()
  const [params, setParams] = useSearchParams()
  const [manual, setManual] = useState('')
  const year = params.get('year') || undefined
  const contest = params.get('contest') || undefined
  const level = params.get('level') || undefined
  const awards = board.items.filter(
    (item) => item.type === 'awards' && item.status === '已确认' && !item.teacher,
  )
  const years = [...new Set(awards.map((item) => certificateInfo(item).date.slice(0, 4)).filter(Boolean))]
    .sort()
    .reverse()
  const levels = [...new Set(board.contests.map((c) => c.level).filter(Boolean))]
  const { rows, count } = awardStatistics(board, { year, contest, level })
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
    <>
      <div className="contest-path">
        <Link to={contest ? `/contests/${contest}?tab=export` : '/contests'}>
          ‹ {contest ? '汇总与导出' : '比赛管理'}
        </Link>
      </div>
      <Heading title="获奖统计">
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
            value={contest ? Number(contest) : undefined}
            options={named(board.contests)}
            onChange={(v) => filter('contest', v)}
          />
          <span>
            已确认学生奖项 <b>{count}</b> 项 · <b>{rows.length}</b> 人次
          </span>
        </div>
        {missing.size > 0 && <p className="muted">部分记录待补充　{[...missing].join('、')}</p>}
        {rows.length ? (
          <div className="award-table" tabIndex={0}>
            <table aria-label="学生获奖统计明细">
              <thead>
                <tr>
                  {awardColumns.map((label, index) => (
                    <th key={label} aria-label={label}>
                      {['项数序号', '人次序号'][index] ?? label}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map(({ item, values }) => (
                  <tr key={String(values[1])}>
                    {values.map((value, i) => (
                      <td key={i} className={!value && i > 0 && i < 13 ? 'missing' : undefined}>
                        {i === 4 ? (
                          <Link to={`/contests/${item.contest}?tab=awards&status=已确认&team=${item.team}`}>
                            {value}
                          </Link>
                        ) : (
                          value
                        )}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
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
    </>
  )
}
