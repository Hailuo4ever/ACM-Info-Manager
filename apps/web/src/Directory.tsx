import { useEffect, useState, type ReactNode } from 'react'
import { Button, Checkbox, Descriptions, Drawer, Input, Empty, Modal, Select, Space, Upload } from 'antd'
import {
  DownloadOutlined,
  EditOutlined,
  PlusOutlined,
  RightOutlined,
  SearchOutlined,
  UploadOutlined,
} from '@ant-design/icons'
import { Link, NavLink, useLocation, useSearchParams } from 'react-router-dom'
import { directoryFields, type Directory, type Person, type Participation } from '@club/shared'
import { api, post, report, perform } from './api'
import { AdminData, Editor, Heading } from './admin-ui'
import { Field, options } from './ui'
import './directory.css'

type Preview = {
  token: string
  rows: { row: number; error: string; name: string; number: string; similar: string[]; match?: string }[]
}
function Import({ kind, list }: { kind: Directory; list: Person[] }) {
  const [params, setParams] = useSearchParams()
  const quickImport = params.get('import') === '1'
  function closeImport() {
    if (quickImport) setParams({}, { replace: true })
  }
  async function upload(file: File) {
    const data = new FormData()
    data.append('file', file)
    select({})
    try {
      set(await api<Preview>(`admin/${kind}/preview`, data))
      closeImport()
    } catch (e) {
      report(e)
    }
    return false
  }
  const [preview, set] = useState<Preview>(),
    [choices, select] = useState<Record<string, string>>({})
  const ambiguities = preview?.rows.filter((row) => !row.match && row.similar.length) || []
  return (
    <>
      <Upload showUploadList={false} accept=".xlsx" beforeUpload={upload}>
        <Button icon={<UploadOutlined aria-hidden />}>导入 Excel</Button>
      </Upload>
      <Modal title="导入社员" open={quickImport} footer={null} onCancel={closeImport}>
        <Upload.Dragger showUploadList={false} accept=".xlsx" beforeUpload={upload}>
          <UploadOutlined style={{ fontSize: 28 }} />
          <p>点击选择或拖入 Excel 名单（.xlsx）</p>
        </Upload.Dragger>
        <Button type="link" icon={<DownloadOutlined />} href={`/api/admin/${kind}/sheet?template=1`}>
          下载导入模板
        </Button>
      </Modal>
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
                    { value: 'new', label: '新增' },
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
  return (
    <AdminData<Person[]> path={`directory/${kind}`}>
      {(list) => <DirectoryList kind={kind} list={list} />}
    </AdminData>
  )
}
export function ArchiveTabs() {
  return (
    <div className="archive-tabs">
      <NavLink to="/teams">队伍管理</NavLink>
      <NavLink to="/members">社员管理</NavLink>
      <NavLink to="/teachers">指导老师</NavLink>
    </div>
  )
}

export function useArchiveSelection<T extends { id: string }>(rows: T[], resetFilters: () => void) {
  const location = useLocation()
  const [params, setParams] = useSearchParams()
  const id = params.get('id')
  const selected = rows.find((row) => row.id === id) ?? rows[0]
  const [drawer, show] = useState(false)
  useEffect(() => {
    // A search can pick a record outside the current page's filters.
    if (location.state?.fromSearch) resetFilters()
    if (id && matchMedia('(max-width: 920px)').matches) show(true)
  }, [location.key])
  useEffect(() => {
    if (id && selected?.id === id)
      document
        .querySelector('.content:not([inert]) .archive-row.is-selected')
        ?.scrollIntoView({ block: 'nearest' })
  }, [id, selected?.id])
  function select(item: T, details = false) {
    setParams({ id: item.id }, { replace: true })
    show(details || matchMedia('(max-width: 920px)').matches)
  }
  return { selected, select, drawer, close: () => show(false) }
}

export function HistoryTable({
  headers,
  rows,
  empty,
}: {
  headers: string[]
  rows: { id: string; cells: ReactNode[] }[]
  empty: string
}) {
  return rows.length ? (
    <div className="archive-history">
      <table>
        <thead>
          <tr>
            {headers.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map(({ id, cells }) => (
            <tr key={id}>
              {cells.map((cell, i) => (
                <td key={headers[i]}>{cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  ) : (
    <p className="archive-empty">{empty}</p>
  )
}

export function HistoryTabs({ children }: { children: (awards: boolean) => ReactNode }) {
  const [awards, choose] = useState(false)
  return (
    <>
      <div className="archive-tabs">
        <button aria-pressed={!awards} onClick={() => choose(false)}>
          参赛记录
        </button>
        <button aria-pressed={awards} onClick={() => choose(true)}>
          获奖记录
        </button>
      </div>
      {children(awards)}
    </>
  )
}

function ParticipationHistory({ registrations, awards }: Participation) {
  const byRegistration = Map.groupBy(awards, (a) => a.registration)
  return (
    <HistoryTabs>
      {(showAwards) => (
        <HistoryTable
          headers={[
            showAwards ? '获奖时间' : '参赛时间',
            '比赛',
            '队伍',
            showAwards ? '获奖等级' : '获奖记录',
          ]}
          empty={showAwards ? '暂无获奖记录' : '暂无参赛记录'}
          rows={
            showAwards
              ? awards.map((award) => {
                  const row = registrations.find((r) => r.id === award.registration)
                  return {
                    id: award.id,
                    cells: [
                      award.date.replaceAll('-', '.') || '—',
                      row ? (
                        <Link to={`/contests/${row.contest}?tab=awards&registration=${row.id}&status=已确认`}>
                          {award.contestName}
                        </Link>
                      ) : (
                        award.contestName
                      ),
                      award.team ?? '个人赛',
                      award.category,
                    ],
                  }
                })
              : registrations.map((r) => {
                  const result = byRegistration
                    .get(r.id)
                    ?.map((a) => a.category)
                    .join('、')
                  return {
                    id: r.id,
                    cells: [
                      r.start.replaceAll('-', '.') || '—',
                      <Link to={`/contests/${r.contest}?tab=registrations`}>{r.contestName}</Link>,
                      r.team ?? '个人赛',
                      <Space wrap>
                        {result ?? (!r.pending && '—')}
                        {r.pending && (
                          <Link
                            className="status pending"
                            to={`/contests/${r.contest}?tab=awards&registration=${r.id}&status=待核对`}
                          >
                            待核对
                          </Link>
                        )}
                      </Space>,
                    ],
                  }
                })
          }
        />
      )}
    </HistoryTabs>
  )
}

function DirectoryList({ kind, list }: { kind: Directory; list: Person[] }) {
  const cols = directoryFields(kind)
  const teacher = kind === 'teachers'
  const name = teacher ? '指导老师' : '社员'
  const statuses = teacher ? ['启用', '停用'] : ['现役', '退役']
  const [query, setQuery] = useState('')
  const [missing, incomplete] = useState(false)
  const [status, setStatus] = useState<string>()
  const [college, choose] = useState<string>()
  const rows = list.filter(
    (p) =>
      (!status || statuses[Number(p.inactive)] === status) &&
      (!college || p.college === college) &&
      [p.name, p.number, p.college, p.className]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase()) &&
      (!missing || cols.some((c) => !p[c.key])),
  )
  const {
    selected: person,
    select,
    drawer,
    close,
  } = useArchiveSelection(rows, () => {
    setQuery('')
    incomplete(false)
    setStatus(undefined)
    choose(undefined)
  })
  const statusTag = (p: Person) => (
    <span className={`status ${p.inactive ? 'inactive' : 'complete'}`}>{statuses[Number(p.inactive)]}</span>
  )
  const edit = (p?: Person) => (
    <Editor
      width={650}
      title={p ? '编辑档案' : `添加${name}`}
      initial={p && { ...p, document: '' }}
      button={
        p ? { icon: <EditOutlined aria-hidden /> } : { type: 'primary', icon: <PlusOutlined aria-hidden /> }
      }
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
  const toggleStatus = (p: Person) => (
    <Button
      type="text"
      onClick={() => perform(() => post(`admin/${kind}/${p.id}/status`, { inactive: !p.inactive }))}
    >
      {teacher ? (p.inactive ? '启用' : '停用') : p.inactive ? '恢复现役' : '标记退役'}
    </Button>
  )
  const history = (p: Person) => (
    <AdminData<Participation> path={`directory/${kind}/${p.id}`}>
      {(data) => <ParticipationHistory {...data} />}
    </AdminData>
  )
  return (
    <section className="archive">
      <Heading title={teacher ? '指导老师' : '社员管理'}>
        <Button type="text" icon={<DownloadOutlined />} href={`/api/admin/${kind}/sheet?template=1`}>
          导入模板
        </Button>
        <Import kind={kind} list={list} />
        <Button icon={<DownloadOutlined />} href={`/api/admin/${kind}/sheet`}>
          导出名单
        </Button>
        {edit()}
      </Heading>
      <div className="archive-filters">
        <ArchiveTabs />
        <Input
          value={query}
          prefix={<SearchOutlined />}
          placeholder={`搜索姓名、学院或${teacher ? '工号' : '学号'}`}
          allowClear
          onChange={(e) => setQuery(e.target.value)}
        />
        <Select
          allowClear
          aria-label="学院"
          value={college}
          placeholder="全部学院"
          options={options([...new Set(list.map((p) => p.college).filter(Boolean))])}
          onChange={choose}
        />
        <Select
          aria-label="人员状态"
          placeholder="全部状态"
          allowClear
          value={status}
          onChange={setStatus}
          options={options(statuses)}
        />
        <Checkbox checked={missing} onChange={(e) => incomplete(e.target.checked)}>
          资料不全
        </Checkbox>
      </div>
      {!person ? (
        <Empty description={list.length ? '没有符合条件的档案' : `暂无${name}档案`} />
      ) : (
        <div className="archive-split">
          <div className="archive-list">
            {rows.map((p) => (
              <article
                key={p.id}
                aria-label={p.name}
                className={`archive-row ${p.id === person.id ? 'is-selected' : ''}`}
              >
                <button aria-label={p.name} aria-pressed={p.id === person.id} onClick={() => select(p)}>
                  <span className="archive-tile">{Array.from(p.name)[0]}</span>
                  <span>
                    <b>{p.name}</b>
                    <small>{p.number || p.college || '—'}</small>
                    <small>
                      {[p.number && p.college, p.className || p.degree].filter(Boolean).join(' · ')}
                    </small>
                  </span>
                  {statusTag(p)}
                </button>
                <button aria-label="详细信息" title="详细信息" onClick={() => select(p, true)}>
                  <RightOutlined />
                </button>
              </article>
            ))}
            <small className="archive-count">共 {rows.length} 人</small>
          </div>
          <section className="archive-info">
            <header>
              <Space wrap>
                <h2>{person.name}</h2>
                {statusTag(person)}
              </Space>
              <Space wrap>
                {!drawer && toggleStatus(person)}
                <Button icon={<EditOutlined aria-hidden />} onClick={() => select(person, true)}>
                  查看档案
                </Button>
              </Space>
            </header>
            <div>
              {[person.college, person.number, person.className || person.degree]
                .filter(Boolean)
                .join('　·　')}
            </div>
            {history(person)}
          </section>
          {drawer && (
            <Drawer
              width={610}
              open
              title={
                <Space>
                  {person.name}
                  {statusTag(person)}
                </Space>
              }
              onClose={close}
            >
              <div className="archive-info archive-details">
                <Space wrap>
                  {edit(person)}
                  {toggleStatus(person)}
                </Space>
                <Descriptions column={{ xs: 1, sm: 2, md: 2, lg: 2, xl: 2, xxl: 2 }}>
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
                        person[c.key] || <span className="muted">—</span>
                      )}
                    </Descriptions.Item>
                  ))}
                </Descriptions>
                {history(person)}
              </div>
            </Drawer>
          )}
        </div>
      )}
    </section>
  )
}
