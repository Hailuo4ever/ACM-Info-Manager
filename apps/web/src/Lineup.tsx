import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Button, Checkbox, Empty, Form, Input, Pagination, Select, Popconfirm } from 'antd'
import {
  ArrowRightOutlined,
  DeleteOutlined,
  EditOutlined,
  PlusOutlined,
  SearchOutlined,
} from '@ant-design/icons'
import {
  memberIds,
  progress,
  type Contest,
  type LineupData,
  type Registration,
  type Team,
} from '@club/shared'
import { Editor } from './admin-ui'
import { Field, named, options, State } from './ui'
import { perform, post } from './api'
import { RosterFields, TeacherField, MemberAliases, matchesTeam } from './Teams'

const endpoint = (c: Contest) => `admin/contests/${c.id}`
function teamOptions(
  available: Team[],
  people: LineupData['people'],
  taken: string[],
  selectedTeams?: Team[],
) {
  const directory = new Map(people.map((p) => [p.id, p]))
  const byName = Map.groupBy(available, (t) => t.name)
  return available.map((t) => {
    const members = t.people.map((id) => directory.get(id)!)
    const names = members.map((member) => member.name).join('、')
    const inactive = members.some((member) => member.inactive)
    const conflict = t.people.some(
      (id) =>
        taken.includes(id) || selectedTeams?.some((other) => other.id !== t.id && other.people.includes(id)),
    )
    const reason = inactive ? '含退役社员' : conflict ? '队员重复' : ''
    return {
      label: !selectedTeams || byName.get(t.name)!.length > 1 ? `${t.name} · ${names}` : t.name,
      teamName: t.name,
      value: `${t.id}/${t.version}`,
      names,
      members,
      reason,
      disabled: !!reason,
    }
  })
}

function AddRegistrations({ c, lineup }: { c: Contest; lineup: LineupData }) {
  const { registrations, teams, people } = lineup
  const taken = registrations.flatMap(memberIds)
  const takenTeams = new Set(registrations.flatMap((r) => (r.kind === 'team' ? [r.team] : [])))
  const directory = new Map(people.map((p) => [p.id, p]))
  const button = { type: 'primary' as const, icon: <PlusOutlined aria-hidden /> }
  const route = endpoint(c) + '/registrations'
  if (c.solo)
    return (
      <Editor title="添加参赛人" button={button} onSave={(values) => post(route, values)}>
        <RosterFields people={people} individualNames={registrations.map((r) => r.name)} taken={taken} />
      </Editor>
    )
  const available = teams.filter((t) => !takenTeams.has(t.id))
  const byKey = new Map(available.map((team) => [`${team.id}/${team.version}`, team]))
  type Selection = { teams: string[]; teachers?: Record<string, string[]> }
  return (
    <Editor<Selection>
      width={630}
      title="添加参赛队伍"
      button={button}
      onSave={({ teams, teachers }) =>
        post(route, {
          teams: teams.map((key) => {
            const [id, version] = key.split('/')
            return { id, version: Number(version), teachers: teachers?.[key] }
          }),
        })
      }
    >
      <Form.Item noStyle shouldUpdate>
        {({ getFieldValue }) => {
          const selected: string[] = getFieldValue('teams') || []
          const selectedTeams = selected.map((key) => byKey.get(key)).filter((team) => team !== undefined)
          const choices = teamOptions(available, people, taken, selectedTeams)
          return (
            <>
              <Field label="参赛队伍" name="teams" need>
                <Select
                  mode="multiple"
                  showSearch
                  filterOption={(query, opt) => !!opt && matchesTeam(query, opt.teamName, opt.members)}
                  options={choices}
                  placeholder="搜索队名或队员，可多选"
                  notFoundContent={available.length ? '未找到匹配队伍' : '暂无可添加的队伍'}
                  optionRender={({ data }) => (
                    <>
                      {data.teamName}　<span className="muted">{data.names}</span>
                      {data.reason && <span className="danger">　{data.reason}</span>}
                    </>
                  )}
                />
              </Field>
              {selectedTeams.map((t) => {
                const key = `${t.id}/${t.version}`
                return (
                  <section className="entry-team" key={key}>
                    <strong>{t.name}</strong>　
                    <span className="muted">{t.people.map((id) => directory.get(id)!.name).join('、')}</span>
                    <TeacherField people={people} name={['teachers', key]} />
                  </section>
                )
              })}
            </>
          )
        }}
      </Form.Item>
      <Link to="/teams">前往队伍管理</Link>
    </Editor>
  )
}
type RegistrationProps = { c: Contest; row: Registration; lineup: LineupData }
function EditRegistration({ c, row, lineup, hasRecords }: RegistrationProps & { hasRecords: boolean }) {
  const { people, registrations, teams } = lineup
  const others = registrations.filter((entry) => entry.id !== row.id)
  const used = new Set(registrations.map((entry) => (entry.kind === 'team' ? entry.team : null)))
  const available = teams.filter((team) => !used.has(team.id))
  const route = `${endpoint(c)}/registrations/${row.id}`
  return (
    <Editor
      title="编辑参赛信息"
      button={{ type: 'text', size: 'small', icon: <EditOutlined aria-hidden />, iconPosition: 'end' }}
      initial={row}
      onSave={({ replacement, ...values }) => {
        if (!replacement || row.kind === 'individual') return post(route, values)
        const [id, version] = String(replacement).split('/')
        return post(route, {
          teachers: values.teachers,
          replacement: { id, version: Number(version), previous: row.team },
        })
      }}
    >
      {row.kind === 'individual' ? (
        <Field name="alias" label="公开显示别名" />
      ) : (
        <>
          {!hasRecords && (
            <Field name="replacement" label="更换参赛队伍">
              <Select
                allowClear
                showSearch
                placeholder={
                  '保留 ' +
                  row.name +
                  ' · ' +
                  row.people.map((id) => people.find((p) => p.id === id)?.name).join('、')
                }
                filterOption={(query, opt) => !!opt && matchesTeam(query, opt.teamName, opt.members)}
                options={teamOptions(available, people, others.flatMap(memberIds))}
                optionRender={({ data }) => (
                  <>
                    {data.label}
                    {data.reason && <span className="danger">　{data.reason}</span>}
                  </>
                )}
                notFoundContent="暂无可替换的队伍"
              />
            </Field>
          )}
          <Form.Item noStyle dependencies={['replacement']}>
            {({ getFieldValue }) =>
              getFieldValue('replacement') ? (
                <p className="muted">仅更换本场参赛队伍。保留共同队员的免交设置，证书进度重置为收集中。</p>
              ) : (
                <MemberAliases
                  members={people.filter((p) => row.people.includes(p.id))}
                  aliases={row.aliases}
                />
              )
            }
          </Form.Item>
          {!hasRecords && (
            <p className="muted">
              新阵容可前往<Link to="/teams">队伍管理</Link>复制新建。
            </p>
          )}
        </>
      )}
      <TeacherField people={people} current={row.teachers} />
      {hasRecords && <Field label="名单调整原因" name="reason" need />}
    </Editor>
  )
}
function RegistrationActions({
  c,
  row,
  lineup,
  summary,
  hasRecords,
  names,
}: RegistrationProps & {
  summary: ReturnType<typeof progress>
  hasRecords: boolean
  names: Map<string, string>
}) {
  const { submitted } = summary
  return (
    <div className="lineup-actions">
      <EditRegistration c={c} row={row} lineup={lineup} hasRecords={hasRecords} />
      <Editor
        title="收集进度"
        button={{ type: 'text', size: 'small' }}
        initial={{ ...row, exempt: !!row.waived.length }}
        onSave={(v) =>
          post(endpoint(c) + '/progress', {
            progress: v.progress,
            waived: row.kind === 'team' ? v.waived : v.exempt ? [row.member] : [],
            registration: row.id,
          })
        }
      >
        <h3>{row.name}</h3>
        {row.kind === 'individual' ? (
          <Form.Item name="exempt" valuePropName="checked">
            <Checkbox disabled={!!submitted.length}>无需交票</Checkbox>
          </Form.Item>
        ) : (
          <>
            <div className="lineup-members">
              {row.people.map((id) => (
                <div key={id}>
                  {row.aliases[id] || names.get(id)}
                  <State
                    value={
                      submitted.includes(id) ? '已交票' : summary.waived.includes(id) ? '无需交票' : '未交票'
                    }
                  />
                </div>
              ))}
            </div>
            <Field name="waived" label="无需交票">
              <Select
                mode="multiple"
                options={row.people
                  .filter((id) => !submitted.includes(id))
                  .map((id) => ({ value: id, label: row.aliases[id] || names.get(id) }))}
              />
            </Field>
            <p>
              团队证书 {summary.group} 份　个人证书 {summary.individual} 份　待核对 {summary.pending} 份
            </p>
          </>
        )}
        <Field name="progress" label="证书收集进度">
          <Select options={options(['收集中', '已收齐', '无需提交'])} />
        </Field>
      </Editor>
      {!hasRecords && (
        <Popconfirm
          title={`从本场比赛移出「${row.name}」？`}
          onConfirm={() => perform(() => post(`${endpoint(c)}/registrations/${row.id}/delete`))}
        >
          <Button
            type="text"
            danger
            size="small"
            aria-label="移出参赛名单"
            title="移出参赛名单"
            icon={<DeleteOutlined />}
          />
        </Popconfirm>
      )}
    </div>
  )
}

const pageSize = 15

export function Lineup({ c, lineup }: { c: Contest; lineup: LineupData }) {
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<string>()
  const [page, setPage] = useState(1)
  const { people, registrations, sources, items, receiptRegistrations } = lineup
  const names = new Map(people.map((p) => [p.id, p.name]))
  const numbers = new Map(people.map((p) => [p.id, p.number]))
  const byRegistration = Map.groupBy(items, (item) => item.registration)
  const receipts = new Set(receiptRegistrations)
  const keywords = query.toLowerCase().trim().split(/\s+/)
  const rows = registrations.flatMap((row) => {
    const ids = memberIds(row)
    const teachers = row.teachers.map((id) => names.get(id)).join('、')
    const members = ids.map((id) => (row.kind === 'team' ? row.aliases[id] || names.get(id) : names.get(id)))
    const text = [row.name, teachers, ...members, ...ids.flatMap((id) => [names.get(id), numbers.get(id)])]
      .join(' ')
      .toLowerCase()
    if (!keywords.every((word) => text.includes(word))) return []
    const entries = byRegistration.get(row.id) || []
    const summary = progress(row, entries)
    if (filter === '报销未齐' && !summary.missing.length) return []
    if (
      filter === '证书待核对' &&
      !entries.some((v) => v.type === 'awards' && !v.teacher && v.status === '待核对')
    )
      return []
    if (filter === '未设指导老师' && row.teachers.length) return []
    const count = summary.group + summary.individual
    const award = entries.some((v) => v.type === 'awards' && !v.teacher && v.status === '需补件')
      ? '需补件'
      : summary.pending
        ? '待核对'
        : count
          ? '已确认'
          : row.progress
    const hasRecords = receipts.has(row.id) || entries.length > 0
    return [{ row, members, teachers, summary, count, award, hasRecords }]
  })
  const current = Math.min(page, Math.max(1, Math.ceil(rows.length / pageSize)))
  const visible = rows.slice((current - 1) * pageSize, current * pageSize)
  const searchLabel = c.solo ? '姓名、学号或指导老师' : '队名、队员或指导老师'
  return (
    <section className="lineup">
      <div className="lineup-toolbar">
        <Input
          prefix={<SearchOutlined aria-hidden />}
          allowClear
          aria-label={searchLabel}
          placeholder={searchLabel}
          value={query}
          onChange={(event) => {
            setQuery(event.target.value)
            setPage(1)
          }}
        />
        <Select
          allowClear
          aria-label="筛选参赛名单"
          placeholder={c.solo ? '全部参赛人' : '全部队伍'}
          value={filter}
          options={options(['报销未齐', '证书待核对', '未设指导老师'])}
          onChange={(value) => {
            setFilter(value)
            setPage(1)
          }}
        />
        <div className="lineup-tools">
          <Link to={c.solo ? '/members' : '/teams'}>
            {c.solo ? '前往社员管理' : '前往队伍管理'} <ArrowRightOutlined />
          </Link>
          <Link to="/teachers">
            管理老师 <ArrowRightOutlined />
          </Link>
          {!!sources.length && (
            <Editor<{ from: string }>
              title="复制历史阵容"
              onSave={({ from }) => post(endpoint(c) + '/registrations', { from })}
            >
              <Field label="来源比赛" name="from" need>
                <Select options={named(sources)} />
              </Field>
            </Editor>
          )}
          <AddRegistrations c={c} lineup={lineup} />
        </div>
      </div>
      {!registrations.length ? (
        <Empty description={c.solo ? '从社员档案选择参赛人' : '从队伍管理中选择参赛队伍'} />
      ) : !rows.length ? (
        <p className="no-matches">没有符合条件的参赛记录</p>
      ) : (
        <table className="lineup-table" aria-label="参赛名单">
          <thead>
            <tr>
              <th>{c.solo ? '参赛人' : '参赛队伍'}</th>
              <th>{c.solo ? '学号' : '参赛阵容'}</th>
              <th>指导老师</th>
              <th>{c.solo ? '报销材料' : '报销已处理'}</th>
              <th>证书</th>
              <th>操作</th>
            </tr>
          </thead>
          <tbody>
            {visible.map(({ row, members, teachers, summary, count, award, hasRecords }) => (
              <tr key={row.id} className={c.solo ? undefined : 'team-card'}>
                <th scope="row">
                  <h3>{row.name}</h3>
                  {row.kind === 'individual' && row.alias && <small>{members[0]}</small>}
                </th>
                <td data-label={c.solo ? '学号' : '参赛阵容'}>
                  {row.kind === 'individual' ? numbers.get(row.member) || '—' : members.join('　')}
                </td>
                <td data-label="指导老师">{teachers || '—'}</td>
                <td data-label={c.solo ? '报销材料' : '报销已处理'}>
                  {row.kind === 'team' ? (
                    <span>
                      {row.people.length - summary.missing.length} / {row.people.length} 人
                    </span>
                  ) : (
                    <State
                      value={
                        summary.submitted.length ? '已交票' : summary.waived.length ? '无需交票' : '未交票'
                      }
                    />
                  )}
                </td>
                <td data-label="证书">
                  <State value={award} />
                  {count > 0 && (
                    <small>
                      {count} 份 · {row.progress}
                    </small>
                  )}
                </td>
                <td>
                  <RegistrationActions
                    c={c}
                    row={row}
                    lineup={lineup}
                    summary={summary}
                    hasRecords={hasRecords}
                    names={names}
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pagination
        hideOnSinglePage
        align="end"
        current={current}
        pageSize={pageSize}
        total={rows.length}
        showSizeChanger={false}
        responsive
        onChange={setPage}
      />
    </section>
  )
}
