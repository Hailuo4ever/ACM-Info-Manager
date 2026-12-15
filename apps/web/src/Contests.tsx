import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Button,
  Alert,
  Card,
  Form,
  Input,
  Select,
  Space,
  Tabs,
  Typography,
  QRCode,
  Empty,
  Modal,
  Popconfirm,
} from 'antd'
import {
  CalendarOutlined,
  CheckCircleFilled,
  ClockCircleOutlined,
  DeleteOutlined,
  EnvironmentOutlined,
  FileTextOutlined,
  MinusCircleOutlined,
  PlusOutlined,
  TrophyOutlined,
} from '@ant-design/icons'
import {
  progress,
  expenseSummary,
  total,
  types,
  titles,
  yuan,
  type Contest,
  type Person,
  type Team,
  type Item,
} from '@club/shared'
import { post, perform, batchId } from './api'
import { Editor, Heading, useBoard } from './admin-ui'
import { Field, named, options, State } from './ui'
import { ReviewList } from './Review'
import { receiptLink } from './Collection'
import { ContestForm, Overview, status } from './ContestIndex'
const endpoint = (c: Contest) => `admin/contests/${c.id}`
const link = (c: Contest) => `${location.origin}/s/${c.slug}`
function personOptions(people: Person[]) {
  const names = Map.groupBy(people, (p) => p.name)
  return people.map((p) => ({
    value: p.id,
    label: names.get(p.name)!.length === 1 ? p.name : `${p.name} · ${p.number || p.className || p.id}`,
    search: [p.name, p.number, p.className, p.college].join(' '),
  }))
}
function TeamEditor({ c, t }: { c: Contest; t?: Team }) {
  const { people, teams, items } = useBoard(),
    used = teams.filter((v) => v.contest === c.id && v.id !== t?.id).flatMap((t) => t.people)
  const choices = people.filter(
    (p) => p.kind === 'members' && !used.includes(p.id) && (!p.archived || t?.people.includes(p.id)),
  )
  const teachers = people.filter((p) => p.kind === 'teachers' && (!p.archived || t?.teachers.includes(p.id)))
  const hasItems = t && items.some((v) => v.team === t.id)
  return (
    <Editor<Team & { reason?: string }>
      title={t ? '编辑队伍' : c.solo ? '添加参赛人' : '新建队伍'}
      initial={t}
      button={t ? {} : { type: 'primary', icon: <PlusOutlined aria-hidden /> }}
      onSave={(v) =>
        post(endpoint(c) + '/teams', {
          rows:
            c.solo && !t
              ? v.people.map((mid) => ({ people: [mid], teachers: v.teachers, aliases: v.aliases }))
              : [{ ...v, id: t?.id }],
          reason: v.reason,
        })
      }
    >
      {(!c.solo || t) && <Field name="name" label="队伍名称" need />}
      <Field name="people" label="队员" need>
        <Select showSearch optionFilterProp="search" mode="multiple" options={personOptions(choices)} />
      </Field>
      <Form.Item noStyle dependencies={['people']}>
        {({ getFieldValue }) => {
          const selected = choices.filter((m) => getFieldValue('people')?.includes(m.id))
          const fields = selected.filter(
            (m) =>
              t?.aliases[m.id] ||
              selected.some((other) => other.id !== m.id && other.name === m.name) ||
              (c.solo &&
                !t &&
                teams.some((team) => team.contest === c.id && team.name === `${m.name} · 个人`)),
          )
          if (!fields.length) return null
          return (
            <div className="profile-fields">
              {fields.map((m) => (
                <Field
                  key={m.id}
                  name={['aliases', String(m.id)]}
                  label={`${m.name} · ${m.number || m.id} 的显示别名`}
                />
              ))}
            </div>
          )
        }}
      </Form.Item>
      <Field name="teachers" label="指导老师">
        <Select showSearch optionFilterProp="search" mode="multiple" options={personOptions(teachers)} />
      </Field>
      {hasItems && <Field label="名单调整原因" name="reason" need />}
    </Editor>
  )
}
function TeamCard({
  c,
  team,
  items,
  names,
}: {
  c: Contest
  team: Team
  items: Item[]
  names: Map<number, string>
}) {
  const summary = progress(team, items)
  const members = team.people.map((id) => ({ id, name: team.aliases[id] || names.get(id)! }))
  return (
    <article className="team-card">
      <header>
        <div className="team-title">
          <h2>{team.name}</h2>
          <div className="team-coaches">
            <span className="muted">指导老师</span>
            {team.teachers.length
              ? team.teachers.map((id) => <span key={id}>{names.get(id)}</span>)
              : '待关联'}
          </div>
        </div>
        {!c.archived && (
          <div className="team-actions">
            <TeamEditor c={c} t={team} />
            <Editor
              title="收集进度"
              initial={team}
              onSave={(v) => post(endpoint(c) + '/progress', { ...v, team: team.id })}
            >
              <Field name="waived" label="无需交票">
                <Select
                  disabled={c.expenses.mode === '归档'}
                  mode="multiple"
                  options={named(members.filter((m) => !summary.submitted.includes(m.id)))}
                />
              </Field>
              <Field name="progress" label="证书收集进度">
                <Select
                  disabled={c.awards.mode === '归档'}
                  options={options(['收集中', '已收齐', '无需提交'])}
                />
              </Field>
            </Editor>
            {!items.some((item) => item.team === team.id) && (
              <Popconfirm
                title={`删除队伍「${team.name}」？`}
                onConfirm={() => perform(() => post(`${endpoint(c)}/teams/${team.id}/delete`))}
              >
                <Button type="text" danger aria-label="删除队伍" title="删除队伍" icon={<DeleteOutlined />} />
              </Popconfirm>
            )}
          </div>
        )}
      </header>
      <div className="team-progress">
        <section>
          <h3>
            <FileTextOutlined aria-hidden />
            队员交票
          </h3>
          <ul className="team-members">
            {members.map(({ id, name }) => (
              <li key={id}>
                <strong>{name}</strong>
                {summary.submitted.includes(id) ? (
                  <span className="submitted">
                    <CheckCircleFilled aria-hidden />
                    已交票
                  </span>
                ) : summary.waived.includes(id) ? (
                  <span className="muted">
                    <MinusCircleOutlined aria-hidden />
                    无需交票
                  </span>
                ) : (
                  <span className="danger">
                    <ClockCircleOutlined aria-hidden />
                    未交票
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>
        <section>
          <h3>
            <TrophyOutlined aria-hidden />
            获奖证书
            <State value={team.progress} />
          </h3>
          <dl className="award-counts">
            <div>
              <dt>团队证书</dt>
              <dd>
                {summary.group}
                <span>份</span>
              </dd>
            </div>
            <div>
              <dt>个人证书</dt>
              <dd>
                {summary.individual}
                <span>份</span>
              </dd>
            </div>
            <div>
              <dt>待核对</dt>
              <dd>
                {summary.pending}
                <span>份</span>
              </dd>
            </div>
          </dl>
        </section>
      </div>
    </article>
  )
}

function Lineup({ c, list, items }: { c: Contest; list: Team[]; items: Item[] }) {
  const { people, contests, teams } = useBoard()
  const names = new Map(people.map((p) => [p.id, p.name]))
  return (
    <div className="stack">
      {!c.archived && (
        <div className="lineup-tools">
          <TeamEditor c={c} />
          <Editor<{ from: number }>
            title="复制历史阵容"
            onSave={({ from }) =>
              post(endpoint(c) + '/teams', {
                rows: teams
                  .filter((t) => t.contest === from)
                  .map(({ name, people, aliases, teachers }) => ({ name, people, aliases, teachers })),
              })
            }
          >
            <Field label="来源比赛" name="from" need>
              <Select
                options={named(
                  contests.filter(
                    (v) => v.id !== c.id && v.solo === c.solo && teams.some((t) => t.contest === v.id),
                  ),
                )}
              />
            </Field>
          </Editor>
          <div>
            <Link to="/members">管理社员</Link>
            <Link to="/teachers">管理老师</Link>
          </div>
        </div>
      )}
      {!list.length && <Empty description="从社员档案选择参赛人，或复制其他比赛的队伍" />}
      {list.map((team) => (
        <TeamCard key={team.id} c={c} team={team} items={items} names={names} />
      ))}
    </div>
  )
}
function CollectionSettings({ c }: { c: Contest }) {
  type Settings = Pick<Contest, 'slug' | 'expenses' | 'awards'>
  const latest = { slug: c.slug, expenses: c.expenses, awards: c.awards }
  const [previous, setPrevious] = useState<Settings>(latest)
  const stale = JSON.stringify(previous) !== JSON.stringify(latest)
  const { receipts, people, teams } = useBoard(),
    [form] = Form.useForm()
  const list = receipts.filter((r) => teams.some((t) => t.id === r.team && t.contest === c.id))
  return (
    <div className="stack">
      <Card title="比赛收集链接" className="collection-settings">
        <Form
          layout="vertical"
          form={form}
          initialValues={previous}
          onFinish={(values) =>
            perform(async () => {
              const { settings } = await post<{ settings: Settings }>(endpoint(c) + '/collection', {
                ...values,
                previous,
              })
              setPrevious(settings)
            })
          }
        >
          <div className="share-entry">
            <QRCode value={link(c)} size={146} color="#191917" bgColor="#fff" />
            <div>
              <div className="share-link">
                <Typography.Text copyable>{link(c)}</Typography.Text>
                <a href={link(c)} target="_blank" rel="noreferrer">
                  打开收集页
                </a>
              </div>
              <Field name="slug" label="短地址 · 修改后旧地址永久停用" need>
                <Input
                  addonBefore="/s/"
                  addonAfter={
                    <Button
                      type="link"
                      size="small"
                      onClick={() => form.setFieldValue('slug', batchId().slice(0, 13))}
                    >
                      随机生成
                    </Button>
                  }
                />
              </Field>
            </div>
          </div>
          <div className="profile-fields collection-gates">
            {types.map((k) => (
              <section key={k}>
                <h3>{titles[k]}</h3>
                <Field name={[k, 'mode']} label="收集状态">
                  <Select options={options(['开放', '关闭', '归档'])} />
                </Field>
                <Field label="截止时间（北京时间）" name={[k, 'deadline']}>
                  <Input type="datetime-local" />
                </Field>
                <Field label="队员端说明" name={[k, 'note']}>
                  <Input.TextArea rows={3} />
                </Field>
              </section>
            ))}
          </div>
          {stale && (
            <Alert
              type="warning"
              message="收集设置已更新，请载入最新设置后再编辑。"
              action={
                <Button
                  onClick={() => {
                    form.setFieldsValue(latest)
                    setPrevious(latest)
                  }}
                >
                  重新载入
                </Button>
              }
            />
          )}
          <Button htmlType="submit" type="primary" disabled={stale}>
            保存入口设置
          </Button>
        </Form>
      </Card>
      <Card title="私密回执">
        {!list.length && <span className="muted">首次交件后生成回执</span>}
        {list.map((r) => (
          <div className="row" key={r.id}>
            <div>
              #{r.id} · {teams.find((t) => t.id === r.team)?.name} ·{' '}
              {people.find((p) => p.id === r.submitter)?.name}
              <small>{r.created.replace('T', ' ')}</small>
            </div>
            <Button
              onClick={() =>
                Modal.confirm({
                  title: '已核实提交人身份？',
                  content: '重发后已有回执和旧设备访问权限将失效。',
                  onOk: async () => {
                    const data = await post<{ token: string }>(`admin/receipts/${r.id}/reissue`, {})
                    Modal.info({
                      title: '仅发给本人',
                      content: (
                        <Typography.Paragraph copyable>{receiptLink(data.token)}</Typography.Paragraph>
                      ),
                    })
                  },
                })
              }
            >
              重发回执
            </Button>
          </div>
        ))}
      </Card>
    </div>
  )
}
function Exports({ c, teams, items }: { c: Contest; teams: Team[]; items: Item[] }) {
  const navigate = useNavigate()
  const [team, choose] = useState<number>(),
    [category, filter] = useState<string>()
  const url = (key: string, format = 'zip') =>
    `/api/${endpoint(c)}/exports/${key}?${new URLSearchParams({ format, team: team ? String(team) : '', category: key === 'expenses' ? category || '' : '' })}`
  const list = items.filter(
    (v) =>
      v.type === 'expenses' &&
      v.status === '已确认' &&
      (!team || team === v.team) &&
      (!category || v.category === category),
  )
  return (
    <div className="stack">
      <Card title="已核定报销">
        <Space wrap>
          <Select placeholder="全部队伍" allowClear options={named(teams)} onChange={choose} />
          <Select placeholder="全部类别" allowClear options={options(c.categories)} onChange={filter} />
          <Button href={url('expenses', 'xlsx')}>报销汇总 Excel</Button>
          <Button type="primary" href={url('expenses')}>
            打包财务原件
          </Button>
        </Space>
        <h2>{yuan(total(list))}</h2>
        {list.length ? (
          <div className="expense-groups">
            {expenseSummary(list).map(({ title, rows }) => (
              <Card size="small" key={title} title={'按' + title}>
                {rows.map((group) => (
                  <div className="row" key={group.id}>
                    <span>{group.label}</span>
                    <b>{yuan(group.cents)}</b>
                  </div>
                ))}
              </Card>
            ))}
          </div>
        ) : (
          <span className="muted">当前范围内没有已确认的报销材料</span>
        )}
      </Card>
      <Card title="获奖与名单">
        <Space wrap>
          <Button type="primary" onClick={() => navigate(`/contests/statistics?contest=${c.id}`)}>
            获奖统计
          </Button>
          <Button href={url('awards', 'xlsx')}>获奖台账</Button>
          <Button href={url('awards')}>打包证书原件</Button>
          <Button href={url('roster')}>全场参赛名单</Button>
        </Space>
      </Card>
    </div>
  )
}
export function ContestPage() {
  const navigate = useNavigate()
  const [params, setParams] = useSearchParams()
  const tab = params.get('tab') || 'overview'
  const { id } = useParams(),
    { contests, teams, items } = useBoard()
  const c = contests.find((c) => c.id === Number(id))
  if (!c) return <Empty />
  const list = teams.filter((t) => t.contest === c.id),
    rows = items.filter((v) => v.contest === c.id)
  return (
    <>
      <div className="contest-path">
        <Link to="/contests">‹ 比赛管理</Link>
        <State value={status(c)} />
      </div>
      <Heading title={c.name}>
        {!c.archived && <ContestForm item={c} />}
        {!c.archived && !list.length && !rows.length && (
          <Popconfirm
            title="删除这场空比赛并停用收集链接？"
            onConfirm={() =>
              perform(async () => {
                await post(`${endpoint(c)}/delete`)
                navigate('/contests', { replace: true })
              })
            }
          >
            <Button danger>删除比赛</Button>
          </Popconfirm>
        )}
      </Heading>
      <Tabs
        className="contest-tabs"
        key={c.id}
        activeKey={['teams', 'link', ...types, 'export'].includes(tab) ? tab : 'overview'}
        onChange={(key) => setParams(key === 'overview' ? {} : { tab: key })}
        items={[
          {
            key: 'overview',
            label: '比赛概览',
            children: (
              <section className="contest-info">
                <div className="contest-facts">
                  {c.start && (
                    <span>
                      <CalendarOutlined aria-hidden />
                      {c.start}
                      {c.end && ` 至 ${c.end}`}
                    </span>
                  )}
                  {c.location && (
                    <span>
                      <EnvironmentOutlined aria-hidden />
                      {c.location}
                    </span>
                  )}
                  {(c.series || c.level) && <span>{[c.series, c.level].filter(Boolean).join(' · ')}</span>}
                  {c.organizer && <span>主办单位　{c.organizer}</span>}
                  <span>
                    {list.length} 支队伍 · {list.flatMap((t) => t.people).length} 名队员
                  </span>
                </div>
                <Overview c={c} teams={list} items={rows} />
                <div className="contest-amount">
                  已核定报销<strong>{yuan(total(rows))}</strong>
                </div>
                {c.note && <p>{c.note}</p>}
              </section>
            ),
          },
          { key: 'teams', label: '参赛队伍', children: <Lineup c={c} list={list} items={rows} /> },
          { key: 'link', label: '收集入口', children: <CollectionSettings c={c} /> },
          ...types.map((k) => ({
            key: k,
            label: titles[k],
            children: tab === k && (
              <ReviewList c={c} teams={list} items={rows.filter((v) => v.type === k)} type={k} />
            ),
          })),
          { key: 'export', label: '汇总与导出', children: <Exports c={c} teams={list} items={rows} /> },
        ]}
      />
    </>
  )
}
