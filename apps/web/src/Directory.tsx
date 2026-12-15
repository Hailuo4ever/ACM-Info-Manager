import { useState } from 'react'
import { Button, Card, Checkbox, Descriptions, Drawer, Input, Modal, Select, Space, Upload } from 'antd'
import { Link } from 'react-router-dom'
import { directoryFields, type Directory, type Person } from '@club/shared'
import { api, post, report, perform } from './api'
import { Editor, Heading, Listing, useBoard } from './admin-ui'
import { Field, options } from './ui'

type Preview = {
  token: string
  rows: { row: number; error: string; name: string; number: string; similar: number[]; match?: number }[]
}
function Import({ kind, list }: { kind: Directory; list: Person[] }) {
  const [preview, set] = useState<Preview>(),
    [choices, select] = useState<Record<string, number>>({})
  const ambiguities = preview?.rows.filter((row) => !row.match && row.similar.length) || []
  return (
    <>
      <Upload
        showUploadList={false}
        accept=".xlsx"
        beforeUpload={(f) => {
          const data = new FormData()
          data.append('file', f)
          select({})
          api<Preview>(`admin/${kind}/preview`, data).then(set).catch(report)
          return false
        }}
      >
        <Button>导入 Excel</Button>
      </Upload>
      {preview && (
        <Modal
          title="导入预览"
          open
          okText="确认导入"
          onCancel={() => set(undefined)}
          okButtonProps={{
            disabled:
              preview.rows.some((r) => r.error) || ambiguities.some((r) => choices[r.row] === undefined),
          }}
          onOk={() =>
            perform(async () => {
              await post(`admin/${kind}/import`, { token: preview.token, choices })
              set(undefined)
            })
          }
        >
          {preview.rows.map((row) => (
            <div className="row" key={row.row}>
              <span>
                第 {row.row} 行 · {row.name} {row.number}
              </span>
              {row.error ? (
                <span className="danger">{row.error}</span>
              ) : row.match ? (
                '更新'
              ) : !row.similar.length ? (
                '新增'
              ) : (
                <Select
                  placeholder="确认同名档案"
                  onChange={(v) => select({ ...choices, [row.row]: v })}
                  options={[
                    { value: 0, label: '新增' },
                    ...list
                      .filter((p) => row.similar.includes(p.id))
                      .map((p) => ({ value: p.id, label: `#${p.id} ${p.name} ${p.college} ${p.number}` })),
                  ]}
                />
              )}
            </div>
          ))}
        </Modal>
      )}
    </>
  )
}
export function DirectoryPage({ kind }: { kind: Directory }) {
  const { people, contests, items, teams } = useBoard(),
    list = people.filter((p) => p.kind === kind),
    cols = directoryFields(kind),
    teacher = kind === 'teachers'
  const [query, setQuery] = useState(''),
    [missing, incomplete] = useState(false),
    [archived, archive] = useState(false),
    [college, choose] = useState<string>(),
    [selected, select] = useState<number>()
  const person = list.find((p) => p.id === selected),
    name = teacher ? '指导老师' : '社员'
  const rows = list.filter(
    (p) =>
      p.archived === archived &&
      (!college || p.college === college) &&
      [p.name, p.number, p.college, p.className].join(' ').includes(query) &&
      (!missing || cols.some((c) => !p[c.key])),
  )
  const edit = (p?: Person) => (
    <Editor
      width={650}
      title={p ? '编辑档案' : `添加${name}`}
      initial={p && { ...p, document: '' }}
      button={{ type: p ? 'default' : 'primary' }}
      onSave={(v) => post(`admin/${kind}/save`, { ...v, id: p?.id })}
    >
      <div className="profile-fields">
        {cols.map(({ key, title }) => (
          <Field key={key} name={key} label={title} need={key === 'name'}>
            <Input placeholder={key === 'document' && p?.document ? '已登记，留空保留原号码' : ''} />
          </Field>
        ))}
      </div>
    </Editor>
  )
  const link = (p: Person) => (
    <Button type="link" onClick={() => select(p.id)}>
      {p.name}
    </Button>
  )
  return (
    <>
      <Heading title={teacher ? '指导老师' : '社员管理'}>
        <Button href={`/api/admin/${kind}/sheet?template=1`}>导入模板</Button>
        <Import kind={kind} list={list} />
        <Button href={`/api/admin/${kind}/sheet`}>导出名单</Button>
        {edit()}
      </Heading>
      <Card>
        <Space wrap className="filters">
          <Input.Search
            placeholder={`搜索姓名、学院或${teacher ? '工号' : '学号'}`}
            allowClear
            onChange={(e) => setQuery(e.target.value)}
          />
          <Select
            allowClear
            placeholder="全部学院"
            options={options([...new Set(list.map((p) => p.college).filter(Boolean))])}
            onChange={choose}
          />
          <Checkbox checked={missing} onChange={(e) => incomplete(e.target.checked)}>
            资料不全
          </Checkbox>
          <Checkbox checked={archived} onChange={(e) => archive(e.target.checked)}>
            查看已归档
          </Checkbox>
          共 {rows.length} 人
        </Space>
        <Listing
          rows={rows}
          columns={[
            { title: '姓名', render: (_, p) => link(p) },
            { title: teacher ? '工号' : '学号', dataIndex: 'number' },
            { title: '学院', dataIndex: 'college' },
            { title: teacher ? '学历' : '班级', dataIndex: teacher ? 'degree' : 'className' },
            {
              title: '待补资料',
              render: (_, p) =>
                cols
                  .filter((c) => !p[c.key])
                  .map((c) => c.title)
                  .join('、') || '已完整',
            },
            { title: '操作', render: (_, p) => edit(p) },
          ]}
          card={(p) => (
            <div className="directory-summary">
              <div>
                {link(p)}
                {p.number && <small>{p.number}</small>}
                {p.college && <small>{p.college}</small>}
              </div>
              {edit(p)}
            </div>
          )}
        />
      </Card>
      {person && (
        <Drawer
          width={610}
          open
          title={person.name}
          onClose={() => select(undefined)}
          extra={
            <Space>
              {edit(person)}
              <Button onClick={() => perform(() => post(`admin/${kind}/${person.id}/archive`))}>
                {person.archived ? '恢复' : '归档'}
              </Button>
            </Space>
          }
        >
          <Descriptions column={2}>
            {cols.map((c) => (
              <Descriptions.Item key={c.key} label={c.title}>
                {c.key === 'document' && person.document ? (
                  <Button
                    onClick={() =>
                      api<{ value: string }>(`admin/${kind}/${person.id}/document`)
                        .then((r) => Modal.info({ title: '身份证号', content: r.value }))
                        .catch(report)
                    }
                  >
                    查看证件号码
                  </Button>
                ) : (
                  person[c.key] || '未填写'
                )}
              </Descriptions.Item>
            ))}
          </Descriptions>
          <h3>参赛队伍</h3>
          {teams
            .filter((t) => (teacher ? t.teachers : t.people).includes(person.id))
            .map((t) => (
              <Link className="row" key={t.id} to={`/contests/${t.contest}`}>
                {contests.find((c) => c.id === t.contest)?.name} · {t.name}
              </Link>
            ))}
          <h3>获奖记录</h3>
          {items
            .filter(
              (v) =>
                v.type === 'awards' &&
                v.status === '已确认' &&
                (teacher
                  ? v.teacher === person.id
                  : v.owner === person.id ||
                    (!v.teacher && !v.owner && v.snapshot.people.includes(person.id))),
            )
            .map((v) => (
              <p key={v.id}>
                {contests.find((c) => c.id === v.contest)?.name} · {v.snapshot.team} · {v.category}
              </p>
            ))}
        </Drawer>
      )}
    </>
  )
}
