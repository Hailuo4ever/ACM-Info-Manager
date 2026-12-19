import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Alert, Button, Modal, Segmented, Select, Spin } from 'antd'
import {
  ArrowRightOutlined,
  BarChartOutlined,
  BookOutlined,
  ClockCircleOutlined,
  IdcardOutlined,
  InboxOutlined,
  QrcodeOutlined,
  RightOutlined,
  SettingOutlined,
  TeamOutlined,
} from '@ant-design/icons'
import {
  localTime,
  state,
  titles,
  types,
  yuan,
  type ContestSummary,
  type Kind,
  type PendingMaterial,
} from '@club/shared'
import { useAdminData } from './admin-ui'
import { ContestForm } from './ContestIndex'
import { ViewReady } from './ViewTransition'
import './dashboard.css'

const shortcuts = [
  { name: '新建队伍', url: '/teams?create=1', icon: <TeamOutlined /> },
  { name: '导入社员', url: '/members?import=1', icon: <IdcardOutlined /> },
  { name: '指导老师', url: '/teachers', icon: <BookOutlined /> },
  { name: '获奖统计', url: '/contests/statistics', icon: <BarChartOutlined /> },
  { name: '系统设置', url: '/settings', icon: <SettingOutlined /> },
]

const reviewUrl = (item: PendingMaterial) =>
  `/contests/${item.contest}?tab=${item.type}&status=待核对&review=${item.id}`
const gateUrl = (id: string) => '/contests/' + id + '?tab=link'

function CollectionLinks({ contests }: { contests: ContestSummary[] }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button icon={<QrcodeOutlined aria-hidden />} disabled={!contests.length} onClick={() => setOpen(true)}>
        收集入口
      </Button>
      <Modal title="选择比赛的收集入口" open={open} onCancel={() => setOpen(false)} footer={null}>
        <div className="gate-options">
          {contests.map((c) => (
            <Link key={c.id} to={gateUrl(c.id)}>
              <div>
                <b>{c.name}</b>
                <small>
                  {c.start || c.id} · 报销{state(c.expenses)} · 证书{state(c.awards)}
                </small>
              </div>
              <RightOutlined />
            </Link>
          ))}
        </div>
      </Modal>
    </>
  )
}

function Deadlines({ contests }: { contests: ContestSummary[] }) {
  const dates = contests
    .flatMap((c) =>
      types
        .filter((k) => c[k].deadline && state(c[k]) === '收集中')
        .map((k) => ({ c, k, date: c[k].deadline })),
    )
    .sort((a, b) => a.date.localeCompare(b.date))
    .slice(0, 2)
  return (
    <section className="due-board">
      <header>
        <h2>近期截止</h2>
        <Link to="/contests">
          查看比赛 <ArrowRightOutlined aria-hidden />
        </Link>
      </header>
      {!dates.length && <p className="desk-empty">暂无已设置截止时间的收集任务</p>}
      {dates.map(({ c, k, date }) => (
        <Link key={c.id + k} to={gateUrl(c.id)}>
          <time dateTime={date}>
            <b>{date.slice(8, 10)}</b>
            {Number(date.slice(5, 7))} 月
          </time>
          <div>
            <strong title={c.name}>{c.name}</strong>
            <small>
              {date.slice(11, 16)}　{titles[k]}截止
            </small>
          </div>
          <RightOutlined />
        </Link>
      ))}
    </section>
  )
}

function Queue({ contests, items }: { contests: ContestSummary[]; items: PendingMaterial[] }) {
  const [selection, setKind] = useState<Kind>()
  const [filter, setFilter] = useState('')
  const [expanded, setExpanded] = useState(false)
  const names = new Map(contests.map((c) => [c.id, c.name]))
  const contest = names.has(filter) ? filter : ''
  const filtered = contest ? items.filter((item) => item.contest === contest) : items
  const kind =
    selection ?? (filtered.length && filtered.every((item) => item.type === 'awards') ? 'awards' : 'expenses')
  const rows = filtered.filter((item) => item.type === kind)
  const displayed = expanded ? rows : rows.slice(0, 3)
  const expenses = kind === 'expenses'
  const today = localTime().slice(0, 10)
  const unit = expenses ? '组' : '份'
  return (
    <section className="desk-queue">
      <header>
        <h2>待核对队列</h2>
        <span>
          <ClockCircleOutlined /> 提交时间从新到旧
        </span>
      </header>
      <div className="queue-box">
        <div className="queue-controls">
          <Segmented<Kind>
            value={kind}
            onChange={(k) => {
              setKind(k)
              setExpanded(false)
            }}
            options={types.map((k) => ({
              label: titles[k] + '　' + filtered.filter((i) => i.type === k).length,
              value: k,
            }))}
          />
          <Select
            aria-label="按比赛筛选队列"
            value={contest}
            showSearch
            optionFilterProp="label"
            popupMatchSelectWidth={false}
            onChange={(v) => {
              setFilter(v)
              setExpanded(false)
            }}
            options={[
              { value: '', label: '全部比赛' },
              ...contests.map((c) => ({ value: c.id, label: c.name })),
            ]}
          />
        </div>
        {rows.length ? (
          <>
            <table>
              <thead>
                <tr>
                  <th>提交人 / 队伍</th>
                  <th>比赛</th>
                  <th>{expenses ? '费用类别' : '获奖等级'}</th>
                  <th>{expenses ? '申报金额' : '获奖对象'}</th>
                  <th>提交时间</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {displayed.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <b>{row.submitter}</b>
                      {row.team && <small>{row.team}</small>}
                    </td>
                    <td>{names.get(row.contest) ?? row.contest}</td>
                    <td>{row.category}</td>
                    <td>
                      <b>{expenses ? yuan(row.cents) : row.owner}</b>
                    </td>
                    <td>
                      <time dateTime={row.created} title={row.created.replace('T', ' ')}>
                        {row.created.startsWith(today)
                          ? row.created.slice(11, 16)
                          : row.created.slice(0, 16).replace('T', ' ')}
                      </time>
                    </td>
                    <td>
                      <Link to={reviewUrl(row)} aria-label={'核对 ' + row.submitter + ' · ' + row.category}>
                        核对 <ArrowRightOutlined aria-hidden />
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <footer>
              <span>
                第 1–{displayed.length} {unit}，共 {rows.length} {unit}
              </span>
              {rows.length > 3 && (
                <Button type="text" onClick={() => setExpanded(!expanded)}>
                  {expanded ? '收起' : '查看全部'}
                  <ArrowRightOutlined aria-hidden />
                </Button>
              )}
            </footer>
          </>
        ) : (
          <p className="desk-empty">暂无待核对的{titles[kind]}</p>
        )}
      </div>
    </section>
  )
}

function Desk({ contests, items }: { contests: ContestSummary[]; items: PendingMaterial[] }) {
  const [month, day] = localTime().slice(5, 10).split('-').map(Number)
  const weekday = new Date().toLocaleDateString('zh-CN', { timeZone: 'Asia/Shanghai', weekday: 'long' })
  const expenses = items.filter((i) => i.type === 'expenses').length
  const first = items.find((item) => item.type === 'expenses') ?? items[0]
  const organizers = [...new Set(contests.map((c) => c.organizer).filter(Boolean))]
  return (
    <div className="desk">
      <header className="desk-title">
        <div>
          <h1>审核中心</h1>
          <span>
            {month} 月 {day} 日　{weekday}
          </span>
        </div>
        <div>
          <CollectionLinks contests={contests} />
          <ContestForm organizers={organizers} />
        </div>
      </header>
      <div className="desk-lead">
        <section className="pending-board">
          <b>
            <InboxOutlined /> 待核对材料
          </b>
          <div>
            <span>
              <strong>{expenses}</strong> 组报销
            </span>
            <i />
            <span>
              <strong>{items.length - expenses}</strong> 份证书
            </span>
          </div>
          {first ? (
            <Link to={reviewUrl(first)}>
              开始核对 <ArrowRightOutlined aria-hidden />
            </Link>
          ) : (
            <Link to="/contests">
              查看比赛 <ArrowRightOutlined aria-hidden />
            </Link>
          )}
        </section>
        <Deadlines contests={contests} />
      </div>
      <div className="shortcuts">
        {shortcuts.map((s) => (
          <Link key={s.url} to={s.url}>
            {s.icon}
            {s.name}
          </Link>
        ))}
      </div>
      <Queue contests={contests} items={items} />
    </div>
  )
}

export function Dashboard() {
  const contests = useAdminData<ContestSummary[]>('contests', 60000)
  const pending = useAdminData<PendingMaterial[]>('pending', 30000)
  if (contests.isPending || pending.isPending) return <Spin delay={150} />
  const error = contests.error || pending.error
  return (
    <ViewReady>
      {error && (
        <Alert
          type="error"
          message={error.message}
          action={
            <Button
              onClick={() => {
                void contests.refetch()
                void pending.refetch()
              }}
            >
              重试
            </Button>
          }
        />
      )}
      {contests.data && pending.data && <Desk contests={contests.data} items={pending.data} />}
    </ViewReady>
  )
}
