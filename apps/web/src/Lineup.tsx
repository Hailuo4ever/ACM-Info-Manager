import { Link } from 'react-router-dom'
import { Button, Checkbox, Empty, Form, Select, Popconfirm } from 'antd'
import {
  CheckCircleFilled,
  ClockCircleOutlined,
  DeleteOutlined,
  FileTextOutlined,
  MinusCircleOutlined,
  PlusOutlined,
  TrophyOutlined,
} from '@ant-design/icons'
import {
  memberIds,
  progress,
  type Contest,
  type LineupData,
  type Registration,
  type Team,
} from '@club/shared'
import { Editor, Listing } from './admin-ui'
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
function RegistrationActions({ c, row, lineup }: RegistrationProps) {
  const hasRecords =
    lineup.receiptRegistrations.includes(row.id) || lineup.items.some((i) => i.registration === row.id)
  const { submitted } = progress(row, lineup.items)
  const names = new Map(lineup.people.map((p) => [p.id, p.name]))
  return (
    <div className="team-actions">
      <EditRegistration c={c} row={row} lineup={lineup} hasRecords={hasRecords} />
      <Editor
        title="收集进度"
        initial={{ ...row, exempt: !!row.waived.length }}
        onSave={(v) =>
          post(endpoint(c) + '/progress', {
            progress: v.progress,
            waived: row.kind === 'team' ? v.waived : v.exempt ? [row.member] : [],
            registration: row.id,
          })
        }
      >
        {row.kind === 'individual' ? (
          <Form.Item name="exempt" valuePropName="checked">
            <Checkbox disabled={!!submitted.length}>无需交票</Checkbox>
          </Form.Item>
        ) : (
          <Field name="waived" label="无需交票">
            <Select
              mode="multiple"
              options={row.people
                .filter((id) => !submitted.includes(id))
                .map((id) => ({ value: id, label: row.aliases[id] || names.get(id) }))}
            />
          </Field>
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
            aria-label="移出参赛名单"
            title="移出参赛名单"
            icon={<DeleteOutlined />}
          />
        </Popconfirm>
      )}
    </div>
  )
}

type Individual = Extract<Registration, { kind: 'individual' }>
function IndividualList({ c, lineup, rows }: { c: Contest; lineup: LineupData; rows: Individual[] }) {
  const people = new Map(lineup.people.map((p) => [p.id, p]))
  const list = rows.map((row) => {
    const member = people.get(row.member)!
    const summary = progress(row, lineup.items)
    const expense = summary.submitted.length ? '已交票' : summary.waived.length ? '无需交票' : '未交票'
    const awards = [`${summary.individual} 份`, summary.pending && `${summary.pending} 份待核对`]
      .filter(Boolean)
      .join(' · ')
    const teachers = row.teachers.map((id) => people.get(id)?.name).join('、')
    return { id: row.id, row, member, teachers, expense, awards }
  })
  return (
    <Listing
      rows={list}
      columns={[
        {
          title: '参赛人',
          render: (_, v) => (
            <>
              <h3>{v.row.name}</h3>
              {v.row.alias && <small>{v.member.name}</small>}
            </>
          ),
        },
        { title: '学号', render: (_, v) => v.member.number || '—' },
        { title: '指导老师', render: (_, v) => v.teachers || '—' },
        { title: '报销材料', render: (_, v) => <State value={v.expense} /> },
        {
          title: '获奖证书',
          render: (_, v) => (
            <>
              <State value={v.row.progress} />
              <small>{v.awards}</small>
            </>
          ),
        },
        {
          title: '操作',
          fixed: 'right',
          render: (_, v) => <RegistrationActions c={c} lineup={lineup} row={v.row} />,
        },
      ]}
      card={({ row, member, teachers, expense, awards }) => (
        <>
          <h3>{row.name}</h3>
          <small>
            {[row.alias && member.name, member.number, teachers && '指导老师 ' + teachers]
              .filter(Boolean)
              .join(' · ')}
          </small>
          <p>
            报销材料　
            <State value={expense} />
          </p>
          <p>
            获奖证书　
            <State value={row.progress} />　{awards}
          </p>
          <RegistrationActions c={c} row={row} lineup={lineup} />
        </>
      )}
    />
  )
}
function TeamCard({
  c,
  row,
  lineup,
  names,
}: {
  c: Contest
  row: Extract<Registration, { kind: 'team' }>
  lineup: LineupData
  names: Map<string, string>
}) {
  const summary = progress(row, lineup.items)
  const members = row.people.map((id) => ({ id, name: row.aliases[id] || names.get(id)! }))
  return (
    <article className="team-card">
      <header>
        <div className="team-title">
          <h2>{row.name}</h2>
          <div className="team-coaches">
            <span className="muted">指导老师</span>
            {row.teachers.length ? row.teachers.map((id) => <span key={id}>{names.get(id)}</span>) : '—'}
          </div>
        </div>
        <RegistrationActions c={c} row={row} lineup={lineup} />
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
            <State value={row.progress} />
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

export function Lineup({ c, lineup }: { c: Contest; lineup: LineupData }) {
  const { people, registrations, sources } = lineup
  const names = new Map(people.map((p) => [p.id, p.name]))
  return (
    <div className="stack">
      <div className="lineup-tools">
        <AddRegistrations c={c} lineup={lineup} />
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
        <div>
          {c.solo ? <Link to="/members">管理社员</Link> : <Link to="/teams">管理队伍</Link>}
          <Link to="/teachers">管理老师</Link>
        </div>
      </div>
      {!registrations.length && (
        <Empty description={c.solo ? '从社员档案选择参赛人' : '从队伍管理中选择参赛队伍'} />
      )}
      {c.solo && registrations.length > 0 && (
        <IndividualList c={c} lineup={lineup} rows={registrations.filter((r) => r.kind === 'individual')} />
      )}
      {registrations
        .filter((r) => r.kind === 'team')
        .map((row) => (
          <TeamCard key={row.id} c={c} row={row} lineup={lineup} names={names} />
        ))}
    </div>
  )
}
