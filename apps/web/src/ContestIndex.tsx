import { useId, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { AutoComplete, Button, Checkbox, Form, Input, Segmented, Select, Space, Typography } from 'antd'
import {
  ArrowRightOutlined,
  CalendarOutlined,
  CheckOutlined,
  PlusOutlined,
  SearchOutlined,
  LinkOutlined,
} from '@ant-design/icons'
import {
  defaultCategories,
  defaultPrizes,
  types,
  titles,
  state,
  yuan,
  type Contest,
  type ContestCounts,
  type ContestSummary,
  type Kind,
} from '@club/shared'
import { AdminData, Editor } from './admin-ui'
import { DateInput, Field, options, State } from './ui'
import { post } from './api'
import { ContestTags, ManageTags, TagField } from './ContestTags'

export function ContestForm({
  item,
  organizers,
  registered,
}: {
  item?: Contest
  organizers: string[]
  registered?: boolean
}) {
  const nav = useNavigate()
  return (
    <Editor
      title={item ? '编辑比赛' : '新建比赛'}
      button={item ? {} : { type: 'primary', icon: <PlusOutlined aria-hidden /> }}
      width={680}
      initial={
        item
          ? { ...item, tagIds: item.tags.map((t) => t.id) }
          : { categories: defaultCategories, prizes: defaultPrizes, solo: false }
      }
      onSave={async (v) => {
        const r = await post<{ id: string }>('admin/contests', { ...v, id: item?.id })
        if (!item) nav(`/contests/${r.id}`)
      }}
    >
      <Field label="比赛名称" name="name" need />
      <Field label="主办单位" name="organizer">
        <AutoComplete
          options={options(organizers)}
          allowClear
          placeholder="输入或选择已有主办单位"
          onInputKeyDown={(e) => {
            if (e.key === 'Escape') e.preventDefault()
          }}
        />
      </Field>
      <div className="fields">
        <Field name="level" label="竞赛级别">
          <AutoComplete
            onInputKeyDown={(e) => {
              if (e.key === 'Escape') e.preventDefault()
            }}
            options={options(['国际级', '国家级', '省部级', '市级', '校级'])}
            allowClear
            placeholder="选择或输入级别"
          />
        </Field>
        <TagField />
        <Field name="start" label="开始日期（选填）">
          <DateInput />
        </Field>
        {item?.end && (
          <Field name="end" label="结束日期">
            <DateInput />
          </Field>
        )}
        <Field label="地点" name="location" />
        <Form.Item
          name="solo"
          valuePropName="checked"
          label="比赛形式"
          extra={registered ? '已有参赛者，比赛形式已锁定' : undefined}
        >
          <Checkbox disabled={registered}>个人赛</Checkbox>
        </Form.Item>
      </div>
      <Field name="categories" need label="报销类别（回车添加）">
        <Select mode="tags" />
      </Field>
      <Field name="prizes" label="奖项预设">
        <Select mode="tags" />
      </Field>
      <Field name="note" label="内部备注">
        <Input.TextArea />
      </Field>
    </Editor>
  )
}
export function status(c: Pick<ContestSummary, Kind>) {
  return types.some((k) => state(c[k]) === '收集中') ? '收集中' : '已截止'
}

export function Overview({
  c,
  counts,
}: {
  c: Pick<ContestSummary, 'name' | 'id' | 'solo' | Kind>
  counts: ContestCounts
}) {
  const stats: [Kind, number, number, string][] = [
    ['expenses', counts.submitted, counts.members, '人'],
    ['awards', counts.awardsDone, counts.registrations, c.solo ? '人' : '队'],
  ]
  return (
    <div className="overview">
      {stats.map(([kind, done, count, unit]) => {
        const pending = counts.pending[kind]
        const path = `/contests/${c.id}?tab=${kind}`
        return (
          <section key={kind}>
            <div>
              <Link to={path} className="overview-title">
                {titles[kind]}
              </Link>
              <State value={state(c[kind])} />
            </div>
            <div
              className="meter"
              role="progressbar"
              aria-label={titles[kind]}
              aria-valuenow={count ? Math.round((done / count) * 100) : 0}
            >
              <i style={{ transform: `scaleX(${count ? done / count : 0})` }} />
            </div>
            <div>
              <span>
                {done} / {count} {unit}已处理
              </span>
              {pending ? (
                <Link
                  className="pending-link"
                  to={`${path}&status=待核对`}
                  aria-label={`${c.name} · ${titles[kind]}待核对 ${pending}`}
                >
                  待核对 {pending} <ArrowRightOutlined aria-hidden />
                </Link>
              ) : (
                <span>待核对 0</span>
              )}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function Balloon({ color, tilt }: { color: string; tilt: number }) {
  const dots = useId()
  return (
    <svg
      className="stat-balloon"
      viewBox="0 0 104 146"
      preserveAspectRatio="xMaxYMax meet"
      fill="none"
      aria-hidden="true"
    >
      <defs>
        <pattern id={dots} width="4" height="4" patternUnits="userSpaceOnUse">
          <circle cx="1" cy="1" r="0.95" fill="var(--ink)" />
        </pattern>
      </defs>
      <g transform={`rotate(${tilt} 52 52)`}>
        <path d="M52 99c-24 22 23 34-6 68" stroke="var(--copy)" strokeWidth="1.8" />
        <g fill={color} stroke="var(--ink)" strokeWidth="2.2">
          <path d="m51 90-5 11q6 3 12 0l-5-11Z" strokeLinejoin="round" />
          <ellipse cx="52" cy="50" rx="40" ry="44" />
        </g>
        <path d="M78 18a39 43 0 0 1-51 65C68 83 85 54 78 18" fill={`url(#${dots})`} />
        <path fill="var(--paper)" d="M22 42q3-18 18-25l7 3q-13 6-16 24Z" />
      </g>
    </svg>
  )
}

export function ContestList() {
  return (
    <AdminData<ContestSummary[]> path="contests" interval={30000}>
      {(contests) => <Meetings contests={contests} />}
    </AdminData>
  )
}
function Meetings({ contests }: { contests: ContestSummary[] }) {
  const navigate = useNavigate()
  const organizers = [...new Set(contests.map((c) => c.organizer).filter(Boolean))]
  const [query, search] = useState('')
  const [year, setYear] = useState<string>()
  const [selectedTags, setTags] = useState<string[]>([])
  const tags = [...new Map(contests.flatMap((c) => c.tags).map((t) => [t.id, t])).values()].sort(
    (a, b) => a.position - b.position,
  )
  const activeTags = tags.filter((tag) => selectedTags.includes(tag.id)).map((tag) => tag.id)
  function toggleTag(id: string) {
    setTags(activeTags.includes(id) ? activeTags.filter((tag) => tag !== id) : [...activeTags, id])
  }
  const [filter, choose] = useState('全部')
  const list = contests
    .filter(
      (c) =>
        [c.name, c.id].some((value) => value.toLowerCase().includes(query.trim().toLowerCase())) &&
        (!year || c.start.startsWith(year)) &&
        activeTags.every((id) => c.tags.some((t) => t.id === id)) &&
        (filter === '全部' || status(c) === filter),
    )
    .sort(
      (a, b) =>
        Number(status(b) === '收集中') - Number(status(a) === '收集中') || b.start.localeCompare(a.start),
    )
  if (!contests.length)
    return (
      <>
        <div className="heading">
          <h1>比赛管理</h1>
          <Space wrap>
            <ManageTags />
            <ContestForm organizers={organizers} />
          </Space>
        </div>
        <div className="welcome">
          <div className="flight-art" aria-hidden="true" />
          <h2>还没有比赛</h2>
          <p>新建比赛并添加参赛者后，即可收集报销材料和获奖证书。</p>
        </div>
      </>
    )
  const pending = (type: Kind) => contests.reduce((n, c) => n + c.counts.pending[type], 0)
  const stats = [
    {
      label: '收集中的比赛',
      count: contests.filter((c) => status(c) === '收集中').length,
      unit: '场',
      color: 'var(--balloon-blue)',
      tilt: -13,
    },
    {
      label: '报销待核对',
      count: pending('expenses'),
      unit: '组',
      color: 'var(--gold)',
      tilt: 5,
    },
    {
      label: '证书待核对',
      count: pending('awards'),
      unit: '份',
      color: 'var(--red)',
      tilt: 15,
    },
  ]
  return (
    <>
      <header className="contest-summary">
        <div className="heading">
          <h1>比赛管理</h1>
          <Space wrap>
            <ManageTags onDelete={(id) => setTags(activeTags.filter((t) => t !== id))} />
            <Button onClick={() => navigate('/contests/statistics')}>获奖统计</Button>
            <ContestForm organizers={organizers} />
          </Space>
        </div>
        <dl className="totals">
          {stats.map(({ label, count, unit, color, tilt }) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>
                <span>
                  {count}
                  <small>{unit}</small>
                </span>
                <Balloon color={color} tilt={tilt} />
              </dd>
            </div>
          ))}
        </dl>
      </header>
      <div className="contest-filters">
        <Segmented
          aria-label="收集状态"
          value={filter}
          options={['全部', '收集中', '已截止']}
          onChange={choose}
        />
        <Input
          allowClear
          prefix={<SearchOutlined />}
          aria-label="搜索比赛名称或编号"
          placeholder="搜索比赛名称或编号"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
        <Select
          aria-label="比赛年份"
          placeholder="全部年份"
          allowClear
          options={options(
            [...new Set(contests.map((c) => c.start.slice(0, 4)).filter(Boolean))].sort().reverse(),
          )}
          onChange={setYear}
        />
        <Select
          aria-label="按比赛分组筛选"
          placeholder="全部分组"
          mode="multiple"
          showSearch
          optionFilterProp="label"
          maxTagCount="responsive"
          allowClear
          value={activeTags}
          options={tags.map((t) => ({ value: t.id, label: t.name }))}
          onChange={setTags}
        />
      </div>
      {!list.length && <p className="no-matches">没有符合条件的比赛</p>}
      {list.map((c) => {
        const { counts } = c
        const url = `/contests/${c.id}`
        return (
          <article key={c.id} className="meeting">
            <div className="event-info">
              <h2>
                <Link to={url}>{c.name}</Link>
              </h2>
              <ContestTags tags={c.tags} toggle={toggleTag} selected={activeTags} />
              {(c.start || c.location) && (
                <span>
                  <CalendarOutlined /> {[c.start, c.location].filter(Boolean).join(' · ')}
                </span>
              )}
              <small>
                <span>{c.solo ? '个人赛' : `${counts.registrations} 支队伍`}</span>
                <span>
                  {counts.members} {c.solo ? '名参赛人' : '名队员'}
                </span>
                <span>{counts.teachers} 位老师</span>
              </small>
            </div>
            <Overview c={c} counts={counts} />
            <div className="event-actions">
              <div>
                <span>已核定</span>
                <b>{yuan(counts.approved)}</b>
              </div>
              <div>
                <Typography.Text
                  copyable={{
                    text: `${location.origin}/s/${c.slug}`,
                    icon: [
                      <span key="copy">
                        <LinkOutlined /> 收集链接
                      </span>,
                      <span key="copied">
                        <CheckOutlined /> 已复制
                      </span>,
                    ],
                    tooltips: ['复制收集链接', '已复制'],
                  }}
                />
                <Link to={url}>
                  进入比赛 <ArrowRightOutlined />
                </Link>
              </div>
            </div>
          </article>
        )
      })}
    </>
  )
}
