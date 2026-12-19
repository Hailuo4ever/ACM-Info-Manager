import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Alert, Button, Card, Drawer, Empty, Form, Input, Modal, Select, Space, message } from 'antd'
import { useMutation } from '@tanstack/react-query'
import { PlusOutlined, SearchOutlined } from '@ant-design/icons'
import type {
  RosterPerson,
  Team,
  TeamDeletion,
  TeamDirectory,
  TeamImpact,
  TeamParticipation,
} from '@club/shared'
import { AdminData, Editor, Heading, Listing } from './admin-ui'
import { Field } from './ui'
import { api, client, post, report } from './api'
import { size } from './Storage'

function personOptions(people: RosterPerson[]) {
  const names = Map.groupBy(people, (p) => p.name)
  return people.map((p) => ({
    value: p.id,
    label:
      (names.get(p.name)!.length === 1 ? p.name : `${p.name} · ${p.number || p.className || p.id}`) +
      (p.inactive ? (p.kind === 'members' ? '（退役）' : '（停用）') : ''),
    search: [p.name, p.number, p.className, p.college].join(' '),
  }))
}
export function TeacherField({
  people,
  current = [],
  name = 'teachers',
}: {
  people: RosterPerson[]
  current?: string[]
  name?: string | string[]
}) {
  const choices = people.filter((p) => p.kind === 'teachers' && (!p.inactive || current.includes(p.id)))
  return (
    <Field name={name} label="指导老师">
      <Select showSearch optionFilterProp="search" mode="multiple" options={personOptions(choices)} />
    </Field>
  )
}

export function MemberAliases({
  members,
  aliases,
  individualNames,
}: {
  members: RosterPerson[]
  aliases?: Team['aliases']
  individualNames?: string[]
}) {
  const fields = members.filter(
    (p) =>
      aliases?.[p.id] ||
      individualNames?.includes(p.name) ||
      members.some((other) => other.id !== p.id && other.name === p.name),
  )
  if (!fields.length) return null
  return (
    <div className="profile-fields">
      {fields.map((p) => (
        <Field
          key={p.id}
          name={['aliases', String(p.id)]}
          label={`${p.name} · ${p.number || p.id} 的显示别名`}
        />
      ))}
    </div>
  )
}
export function RosterFields({
  people,
  prior,
  editing = false,
  taken = [],
  individualNames,
}: {
  people: RosterPerson[]
  prior?: Pick<Team, 'people' | 'aliases'>
  editing?: boolean
  taken?: string[]
  individualNames?: string[]
}) {
  const choices = people.filter(
    (p) =>
      p.kind === 'members' &&
      !taken.includes(p.id) &&
      (!p.inactive || (editing && prior?.people.includes(p.id))),
  )
  const field = individualNames ? 'members' : 'people'
  return (
    <>
      {!individualNames && <Field name="name" label="队伍名称" need />}
      <Field name={field} label={individualNames ? '参赛人' : '队员'} need>
        <Select
          mode="multiple"
          showSearch
          optionFilterProp="search"
          placeholder="搜索姓名、学号、班级或学院"
          options={personOptions(choices)}
        />
      </Field>
      <Form.Item noStyle dependencies={[field]}>
        {({ getFieldValue }) => {
          const selected = choices.filter((p) => getFieldValue(field)?.includes(p.id))
          return (
            <MemberAliases members={selected} aliases={prior?.aliases} individualNames={individualNames} />
          )
        }}
      </Form.Item>
      {individualNames && <TeacherField people={people} />}
    </>
  )
}
function CreateTeam({ source, people }: { source?: Team; people: RosterPerson[] }) {
  const active = source?.people.filter((id) => people.some((p) => p.id === id && !p.inactive))
  return (
    <Editor<Team>
      title={source ? '复制新建' : '新建队伍'}
      initial={source && { name: source.name, people: active, aliases: source.aliases }}
      button={source ? {} : { type: 'primary', icon: <PlusOutlined aria-hidden /> }}
      onSave={(values) => post('admin/teams', values)}
    >
      {source && active!.length < source.people.length && <p className="muted">复制时已跳过退役社员。</p>}
      <RosterFields people={people} prior={source} />
    </Editor>
  )
}
type TeamPreview = { team: Team; entries: TeamImpact[] }
function EditTeam({ team, people }: { team: TeamDirectory['teams'][number]; people: RosterPerson[] }) {
  const [preview, prepare] = useState<TeamPreview>()
  const entries = preview?.entries ?? []
  const prior = preview?.team ?? team
  const enrolled = entries.length > 0
  const locked = entries.some((e) => e.materials || e.receipts)
  const route = `admin/teams/${team.id}/edit`
  return (
    <Editor<Pick<Team, 'name' | 'aliases' | 'people'> & { reason?: string }>
      title={enrolled ? '更正队伍' : '编辑队伍'}
      trigger={team.count ? '更正队伍' : '编辑队伍'}
      initial={prior}
      onOpen={async () => prepare(await api<TeamPreview>(route))}
      onSave={(values) =>
        post(route, {
          ...values,
          ...(locked && { people: prior.people, aliases: prior.aliases }),
          version: prior.version,
          entries,
        })
      }
      submit={enrolled ? '确认更正' : '保存'}
    >
      {enrolled && (
        <section className="team-impact">
          <strong>同步更正 {entries.length} 场比赛</strong>
          <ul>
            {entries.map((e) => (
              <li key={e.id}>
                <Link to={`/contests/${e.contest}?tab=registrations`}>{e.contestName}</Link>
                <span>
                  {e.start}　
                  {e.materials || e.receipts ? `${e.materials} 组材料 · ${e.receipts} 张回执` : '未交件'}
                </span>
              </li>
            ))}
          </ul>
          {locked && <p>队名会同步更新到回执和材料文件名。</p>}
          <p>换人或换队名参加新比赛，请用「复制新建」。</p>
        </section>
      )}
      {locked ? (
        <>
          <Field name="name" label="队伍名称" need />
          <Form.Item label="队员（已有材料或回执，名单锁定）">
            {prior.people.map((id) => people.find((p) => p.id === id)?.name).join('、')}
          </Form.Item>
        </>
      ) : (
        <RosterFields people={people} prior={prior} editing />
      )}
      {enrolled && (
        <Field name="reason" label="更正原因" need>
          <Input.TextArea rows={2} maxLength={500} />
        </Field>
      )}
    </Editor>
  )
}
function DeleteTeam({ team, members }: { team: Team; members: string }) {
  const route = `admin/teams/${team.id}/delete`
  const preview = useMutation({
    mutationFn: async () => {
      const plan = await api<TeamDeletion>(route)
      if (plan.version !== team.version) {
        await client.invalidateQueries({ queryKey: ['admin', 'teams'] })
        throw Error('队伍已变更，请核对队员后重新操作')
      }
      return plan
    },
    onError: report,
  })
  const remove = useMutation({
    mutationFn: (token: string) => post<{ pending: number }>(route, { token }),
    onSuccess: ({ pending }) => {
      if (pending) message.warning(`队伍已删除，${pending} 个占用中的文件将在服务重启时继续清理`)
      else message.success('队伍已删除')
    },
    onError: report,
    onSettled: () => preview.reset(),
  })
  const plan = preview.data
  return (
    <>
      <Button
        danger
        aria-label="删除"
        loading={preview.isPending && { delay: 200 }}
        disabled={preview.isPending}
        onClick={() => preview.mutate()}
      >
        删除
      </Button>
      {plan && (
        <Modal
          open
          title={`删除队伍「${plan.name}」？`}
          okText="确认删除"
          cancelText="取消"
          okButtonProps={{ danger: true }}
          cancelButtonProps={{ autoFocus: true }}
          confirmLoading={remove.isPending}
          onCancel={() => {
            if (!remove.isPending) preview.reset()
          }}
          onOk={() => remove.mutate(plan.token)}
        >
          <p>队员　{members}</p>
          {plan.submissions ? (
            <p>
              将删除这支队伍及其在 {plan.registrations} 场比赛中归属「全队」的 {plan.submissions}{' '}
              组材料和审核记录，共{' '}
              <strong>
                {plan.files} 个文件（{size(plan.bytes)}）
              </strong>
              。{!!plan.receipts && `仅含这些材料的 ${plan.receipts} 张回执将失效。`}
            </p>
          ) : (
            <p>这支队伍没有归属「全队」的材料，仅删除队伍。</p>
          )}
          <p>保留历史参赛名单、队员和指导老师的个人档案、个人材料及对应回执。</p>
          <Alert type="warning" showIcon message="删除后无法撤销。" />
        </Modal>
      )}
    </>
  )
}
export function matchesTeam(query: string, name: string, members: RosterPerson[]) {
  const text = [name, ...members.flatMap((p) => [p.name, p.number])].join(' ').toLowerCase()
  return query
    .trim()
    .toLowerCase()
    .split(/\s+/)
    .every((word) => text.includes(word))
}
function TeamList({ teams, people }: TeamDirectory) {
  const [query, search] = useState('')
  const [selected, select] = useState<string>()
  const directory = new Map(people.map((p) => [p.id, p]))
  const chosen = teams.find((t) => t.id === selected)
  const members = (t: Team) => t.people.map((id) => directory.get(id)!)
  const rows = teams.filter((t) => matchesTeam(query, t.name, members(t)))
  function actions(t: TeamDirectory['teams'][number]) {
    return (
      <Space wrap>
        <DeleteTeam team={t} members={names(t)} />
        <CreateTeam source={t} people={people} />
      </Space>
    )
  }
  const link = (t: Team) => (
    <Button type="link" onClick={() => select(t.id)}>
      {t.name}
    </Button>
  )
  const names = (t: Team) =>
    members(t)
      .map((p) => p.name + (p.inactive ? '（退役）' : ''))
      .join('、')
  return (
    <>
      <Heading title="队伍管理">
        <CreateTeam people={people} />
      </Heading>
      <Card>
        <Space wrap className="filters">
          <Input
            placeholder="队名、姓名或学号"
            aria-label="搜索队伍"
            prefix={<SearchOutlined />}
            value={query}
            allowClear
            onChange={(e) => search(e.target.value)}
          />
          <Link to="/members">管理社员</Link>共 {rows.length} 支队伍
        </Space>
        {!teams.length ? (
          <Empty description="从社员档案选择队员，创建可报名多场比赛的队伍" />
        ) : (
          <Listing
            rows={rows}
            emptyText="没有符合条件的队伍"
            columns={[
              { title: '队伍名称', render: (_, t) => link(t) },
              { title: '队员', render: (_, t) => names(t) },
              { title: '参赛次数', dataIndex: 'count' },
              { title: '操作', fixed: 'right', render: (_, t) => actions(t) },
            ]}
            card={(t) => (
              <div className="stack">
                <div>
                  {link(t)} <small>参赛 {t.count} 次</small>
                </div>
                <span>{names(t)}</span>
                {actions(t)}
              </div>
            )}
          />
        )}
      </Card>
      {chosen && (
        <Drawer
          open
          title={chosen.name + ' · 参赛记录'}
          extra={<EditTeam team={chosen} people={people} />}
          onClose={() => select(undefined)}
          width={540}
        >
          <AdminData<TeamParticipation[]> path={`teams/${chosen.id}/history`}>
            {(history) =>
              history.length ? (
                <div className="stack">
                  {history.map((h) => (
                    <Card size="small" key={h.contest}>
                      <Link to={`/contests/${h.contest}?tab=registrations`}>{h.contestName}</Link>
                      {h.start && <p>{h.start}</p>}
                      <p>参赛成员　{h.members.join('、')}</p>
                      <p>指导老师　{h.teachers.join('、') || '—'}</p>
                      <p>获奖记录　{h.awards.join('、') || '—'}</p>
                    </Card>
                  ))}
                </div>
              ) : (
                <Empty description="暂无参赛记录" />
              )
            }
          </AdminData>
        </Drawer>
      )}
    </>
  )
}
export function TeamsPage() {
  return <AdminData<TeamDirectory> path="teams">{(data) => <TeamList {...data} />}</AdminData>
}
