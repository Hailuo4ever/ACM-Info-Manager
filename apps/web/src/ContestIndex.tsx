import { useState } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { AutoComplete, Button, Checkbox, Form, Input, Segmented, Select, Space, Typography } from 'antd'
import {
  ArrowRightOutlined,
  BarChartOutlined,
  EditOutlined,
  QrcodeOutlined,
  RightOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import {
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
import './contests.css'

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
      button={
        item
          ? { icon: <EditOutlined aria-hidden /> }
          : { type: 'primary', icon: <PlusOutlined aria-hidden /> }
      }
      width={680}
      initial={
        item ? { ...item, tagIds: item.tags.map((t) => t.id) } : { prizes: defaultPrizes, solo: false }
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
    <div className="contest-progress">
      {stats.map(([kind, done, count, unit]) => {
        const pending = counts.pending[kind]
        const path = `/contests/${c.id}?tab=${kind}`
        return (
          <section key={kind}>
            <div>
              <Link to={path} title={titles[kind]}>
                {kind === 'expenses' ? '报销' : '证书'}
                {'　'}
                <b>
                  {done} / {count}
                </b>{' '}
                {unit}已处理
              </Link>
              {pending ? (
                <Link
                  className="contest-pending"
                  to={`${path}&status=待核对`}
                  aria-label={`${c.name} · ${titles[kind]}待核对 ${pending}`}
                >
                  待核对 {pending} <ArrowRightOutlined aria-hidden />
                </Link>
              ) : (
                <span className="muted">待核对 0</span>
              )}
            </div>
            <div
              className="contest-meter"
              role="progressbar"
              aria-label={titles[kind]}
              aria-valuenow={count ? Math.round((done / count) * 100) : 0}
            >
              <i style={{ transform: `scaleX(${count ? done / count : 0})` }} />
            </div>
          </section>
        )
      })}
    </div>
  )
}

export function Deadlines({ c }: { c: Pick<ContestSummary, Kind> }) {
  return (
    <div className="contest-deadlines">
      {types.map((kind) => {
        const gate = c[kind]
        const deadline = gate.deadline.slice(0, 16).replace('T', ' ').replaceAll('-', '.')
        return (
          <span key={kind}>
            {kind === 'expenses' ? '报销' : '证书'}
            {state(gate) === '已截止' ? '已截止' : deadline ? '至 ' + deadline : '收集中'}
          </span>
        )
      })}
    </div>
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
  const [params, setParams] = useSearchParams()
  const selected = list.find((c) => c.id === params.get('selected')) ?? list[0]
  return (
    <section className="contest-index">
      <div className="heading">
        <h1>比赛管理</h1>
        <Space wrap>
          <ManageTags onDelete={(id) => setTags(activeTags.filter((t) => t !== id))} />
          <Button icon={<BarChartOutlined aria-hidden />} onClick={() => navigate('/contests/statistics')}>
            获奖统计
          </Button>
          <ContestForm organizers={organizers} />
        </Space>
      </div>
      {!contests.length ? (
        <div className="welcome">
          <div className="flight-art" aria-hidden="true" />
          <h2>还没有比赛</h2>
          <p>新建比赛并添加参赛者后，即可收集报销材料和获奖证书。</p>
        </div>
      ) : (
        <>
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
          {selected ? (
            <div className="contest-split">
              <div className="contest-choices" role="group" aria-label="选择比赛">
                {list.map((c) => (
                  <button
                    type="button"
                    key={c.id}
                    className="meeting"
                    aria-pressed={c.id === selected.id}
                    onClick={() => setParams({ selected: c.id }, { replace: true, preventScrollReset: true })}
                  >
                    <span>
                      <strong>{c.name}</strong>
                      <small>
                        {c.start && (
                          <time dateTime={c.start} title={c.start}>
                            {c.start.replaceAll('-', '.')}
                          </time>
                        )}
                        <span>报销待核对 {c.counts.pending.expenses}</span>
                        <span>证书 {c.counts.pending.awards}</span>
                      </small>
                    </span>
                    <RightOutlined aria-hidden />
                  </button>
                ))}
              </div>
              <ContestPreview c={selected} activeTags={activeTags} toggleTag={toggleTag} />
            </div>
          ) : (
            <p className="no-matches">没有符合条件的比赛</p>
          )}
        </>
      )}
    </section>
  )
}

function ContestPreview({
  c,
  activeTags,
  toggleTag,
}: {
  c: ContestSummary
  activeTags: string[]
  toggleTag: (id: string) => void
}) {
  const navigate = useNavigate()
  const { counts } = c
  const url = `/contests/${c.id}`
  return (
    <article className="contest-preview" aria-live="polite">
      <header>
        <h2>
          <Link to={url}>{c.name}</Link>
        </h2>
        <State value={status(c)} />
      </header>
      <div className="contest-participants">
        <div>
          <b>{c.solo ? '个人赛' : '团体赛'}</b>
          {!c.solo && <span>{counts.registrations} 支队伍</span>}
          <span>
            {counts.members} {c.solo ? '名参赛人' : '名队员'}
          </span>
          <span>{counts.teachers} 位老师</span>
          {c.location && <span>{c.location}</span>}
        </div>
        <Link to={url + '?tab=registrations'}>
          参赛名单 <ArrowRightOutlined />
        </Link>
      </div>
      <ContestTags tags={c.tags} toggle={toggleTag} selected={activeTags} />
      <Overview c={c} counts={counts} />
      <footer>
        <div>
          <strong>已核定金额　{yuan(counts.approved)}</strong>
          <Deadlines c={c} />
        </div>
        <Space wrap>
          <Typography.Text
            copyable={{ text: `${location.origin}/s/${c.slug}`, tooltips: ['复制收集链接', '已复制'] }}
          />
          <Button icon={<QrcodeOutlined aria-hidden />} onClick={() => navigate(url + '?tab=link')}>
            收集入口
          </Button>
          <Button type="primary" icon={<ArrowRightOutlined aria-hidden />} onClick={() => navigate(url)}>
            进入比赛
          </Button>
        </Space>
      </footer>
    </article>
  )
}
