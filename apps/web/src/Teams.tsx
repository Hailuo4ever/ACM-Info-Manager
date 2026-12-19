import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { Alert, Button, Drawer, Empty, Form, Input, Modal, Select, Space, message } from 'antd'
import { useMutation } from '@tanstack/react-query'
import { CopyOutlined, PlusOutlined, RightOutlined, SearchOutlined, TeamOutlined } from '@ant-design/icons'
import type {
  RosterPerson,
  Team,
  TeamDeletion,
  TeamDirectory,
  TeamImpact,
  TeamParticipation,
} from '@club/shared'
import { AdminData, Editor, Heading } from './admin-ui'
import { ArchiveTabs, HistoryTable, HistoryTabs, useArchiveSelection } from './Directory'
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
function CreateTeam({
  source,
  people,
  defaultOpen,
}: {
  source?: Team
  people: RosterPerson[]
  defaultOpen?: boolean
}) {
  const active = source?.people.filter((id) => people.some((p) => p.id === id && !p.inactive))
  return (
    <Editor<Team>
      defaultOpen={defaultOpen}
      title={source ? '复制新建' : '新建队伍'}
      initial={source && { name: source.name, people: active, aliases: source.aliases }}
      button={
        source
          ? { icon: <CopyOutlined aria-hidden /> }
          : { type: 'primary', icon: <PlusOutlined aria-hidden /> }
      }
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
        type="text"
        size="small"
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
function TeamHistory({ history }: { history: TeamParticipation[] }) {
  return (
    <HistoryTabs>
      {(awards) => (
        <HistoryTable
          headers={['参赛时间', '比赛', '指导老师', '获奖记录']}
          empty={awards ? '暂无获奖记录' : '暂无参赛记录'}
          rows={history
            .filter((h) => !awards || h.awards.length)
            .map((h) => ({
              id: h.contest,
              cells: [
                h.start.replaceAll('-', '.') || '—',
                <Link to={`/contests/${h.contest}?tab=registrations`}>{h.contestName}</Link>,
                h.teachers.join('、') || '—',
                h.awards.join('、') || '—',
              ],
            }))}
        />
      )}
    </HistoryTabs>
  )
}

function TeamList({ teams, people }: TeamDirectory) {
  const [params, setParams] = useSearchParams()
  const create = params.get('create') === '1'
  useEffect(() => {
    if (create) setParams({}, { replace: true })
  }, [create, setParams])
  const [query, search] = useState('')
  const directory = new Map(people.map((p) => [p.id, p]))
  const members = (t: Team) => t.people.map((id) => directory.get(id)!)
  const rows = teams.filter((t) => matchesTeam(query, t.name, members(t)))
  const { selected: chosen, select, drawer, close } = useArchiveSelection(rows, () => search(''))
  const names = (t: Team) =>
    members(t)
      .map((p) => p.name + (p.inactive ? '（退役）' : ''))
      .join('、')
  const history = (team: Team) => (
    <AdminData<TeamParticipation[]> path={`teams/${team.id}/history`}>
      {(rows) => <TeamHistory history={rows} />}
    </AdminData>
  )
  return (
    <section className="archive">
      <Heading title="队伍管理">
        <Link className="archive-manage" to="/members">
          <TeamOutlined /> 管理社员
        </Link>
        <CreateTeam people={people} defaultOpen={create} />
      </Heading>
      <div className="archive-filters">
        <ArchiveTabs />
        <Input
          placeholder="队名、姓名或学号"
          aria-label="搜索队伍"
          prefix={<SearchOutlined />}
          value={query}
          allowClear
          onChange={(e) => search(e.target.value)}
        />
        <b>共 {rows.length} 支队伍</b>
      </div>
      {!chosen ? (
        <Empty
          description={teams.length ? '没有符合条件的队伍' : '从社员档案选择队员，创建可报名多场比赛的队伍'}
        />
      ) : (
        <div className="archive-split">
          <div className="archive-list">
            <table aria-label="队伍名单">
              <tbody>
                {rows.map((team) => (
                  <tr key={team.id} className={`archive-row ${team.id === chosen.id ? 'is-selected' : ''}`}>
                    <td>
                      <button aria-label={team.name} title="查看队伍详情" onClick={() => select(team, true)}>
                        <span className="archive-tile">{Array.from(team.name)[0]}</span>
                        <span>
                          <b>{team.name}</b>
                          <small>{names(team)}</small>
                        </span>
                      </button>
                    </td>
                    <td>
                      <span className="status inactive">参赛 {team.count} 次</span>
                      <DeleteTeam team={team} members={names(team)} />
                    </td>
                    <td>
                      <button
                        aria-label={`查看${team.name}参赛记录`}
                        aria-pressed={chosen.id === team.id}
                        title="查看参赛记录"
                        onClick={() => select(team)}
                      >
                        <RightOutlined />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <section className="archive-info" key={chosen.id}>
            <header>
              <h2>
                {chosen.name} <span className="status inactive">固定阵容</span>
              </h2>
              {!drawer && <CreateTeam source={chosen} people={people} />}
            </header>
            <Space wrap>
              {members(chosen).map((member) => (
                <Link key={member.id} to={`/members?id=${member.id}`}>
                  {member.name}
                  {member.inactive && '（退役）'}
                </Link>
              ))}
            </Space>
            {history(chosen)}
          </section>
          {drawer && (
            <Drawer open title={chosen.name} onClose={close} width={610}>
              <div className="archive-info archive-details">
                <Space wrap>
                  <EditTeam team={chosen} people={people} />
                  <CreateTeam source={chosen} people={people} />
                </Space>
                <div>参赛成员　{names(chosen)}</div>
                {history(chosen)}
              </div>
            </Drawer>
          )}
        </div>
      )}
      <div className="archive-note">换人或换队名参赛时，请复制新建队伍。已有材料的报名会保留原阵容。</div>
    </section>
  )
}
export function TeamsPage() {
  return <AdminData<TeamDirectory> path="teams">{(data) => <TeamList {...data} />}</AdminData>
}
