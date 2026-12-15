import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Checkbox, Drawer, Form, Input, Modal, Select, Space } from 'antd'
import { EyeOutlined } from '@ant-design/icons'
import {
  cents,
  yuan,
  states,
  titles,
  type Team,
  type Item,
  type Kind,
  type Contest,
  type Material,
} from '@club/shared'
import { api, perform, post, batchId } from './api'
import { Editor, Listing, useBoard } from './admin-ui'
import { Field, State, named, options } from './ui'
import { FileViewer } from './FilePreview'
import { Submission } from './Collection'
import { BatchRecognition, estimate, Recognition } from './Recognition'
import { MaterialPicker } from './MaterialPicker'
import { ownerFields, ownerOptions } from './ownership'

function NewItem({ c, type, teams, close }: { c: Contest; type: Kind; teams: Team[]; close: () => void }) {
  const { people } = useBoard(),
    [team, set] = useState<number>()
  const t = teams.find((t) => t.id === team)
  return (
    <Modal open onCancel={close} width={720} title="管理员代录" footer={null} maskClosable={false}>
      <Select
        aria-label="选择参赛队伍"
        style={{ width: '100%' }}
        placeholder="选择参赛队伍"
        options={named(teams)}
        onChange={set}
        disabled={!!t}
      />
      {t && (
        <Submission
          entry={c}
          team={{ id: t.id, name: t.name, people: people.filter((p) => t.people.includes(p.id)) }}
          submitter={null}
          admin={{ contest: c.id, teachers: people.filter((p) => t.teachers.includes(p.id)) }}
          type={type}
          done={close}
          cancel={close}
        />
      )}
    </Modal>
  )
}
function AppendFiles({ award, save }: { award: boolean; save: (input: object) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [batch, setBatch] = useState('')
  const [files, setFiles] = useState<Material[]>([])
  const [busy, setBusy] = useState(false)
  const [errors, failed] = useState(false)
  return (
    <>
      <Button
        onClick={() => {
          setFiles([])
          failed(false)
          setBatch(batchId())
          setOpen(true)
        }}
      >
        追加附件
      </Button>
      <Modal
        open={open}
        destroyOnHidden
        title="管理员追加附件"
        width={680}
        maskClosable={false}
        onCancel={() => {
          if (!busy) setOpen(false)
        }}
        okText="保存附件"
        okButtonProps={{ disabled: busy || errors || !files.length }}
        onOk={() =>
          perform(async () => {
            setBusy(true)
            try {
              await save({ files, batch, reason: '管理员追加附件' })
              setOpen(false)
            } finally {
              setBusy(false)
            }
          })
        }
      >
        <MaterialPicker
          endpoint="admin"
          batch={batch}
          award={award}
          files={files}
          change={setFiles}
          disabled={busy}
          onFailure={failed}
          onBusy={setBusy}
        />
      </Modal>
    </>
  )
}
function Check({
  c,
  item: v,
  rows,
  close,
  show,
}: {
  c: Contest
  item: Item
  rows: Item[]
  close: () => void
  show: (id: number) => void
}) {
  const { jobs, people, teams } = useBoard(),
    [file, setFile] = useState(v.files[0]),
    index = rows.findIndex((r) => r.id === v.id)
  const viewer = useRef<HTMLDivElement>(null)
  const related = jobs.filter((j) => j.item === v.id),
    estimateData = estimate(related),
    award = v.type === 'awards',
    job = related.find((j) => j.file === file.id)
  const otherIssues = related
    .filter((j) => j !== job)
    .flatMap((j) => [...j.issues, j.corrected ? '' : j.error].filter(Boolean))
  const [amount, setAmount] = useState(((v.approved ?? v.cents) / 100).toFixed(2)),
    [memo, note] = useState(v.memo),
    [code, setCode] = useState(v.code),
    [date, setDate] = useState(v.date)
  const history = useQuery({
    queryKey: ['history', v.id],
    queryFn: () =>
      api<{ time: string; actor: string; reason: string; status: string; before: Item }[]>(
        `admin/items/${v.id}/history`,
      ),
  })
  const [version] = useState(v.version)
  const stale = version !== v.version
  const writable = !stale && c[v.type].mode !== '归档' && v.status !== '已作废'
  const editable = writable && v.status !== '已确认'
  const move = (delta: number) => {
    const next = rows[index + delta]
    if (next) show(next.id)
    else close()
  }
  async function review(status: string, values: object = {}, next = false) {
    await post(`admin/items/${v.id}/review`, {
      version,
      status,
      approved: !award && status === '已确认' ? cents(amount) : undefined,
      code,
      date,
      memo,
      ...values,
    })
    if (next) move(1)
    else close()
  }
  return (
    <Drawer
      open
      onClose={close}
      width={1180}
      title={`#${v.id} · ${v.snapshot.team} · ${v.category}`}
      extra={
        <Space>
          <Button disabled={index === 0} onClick={() => move(-1)}>
            上一组
          </Button>
          <Button disabled={index === rows.length - 1} onClick={() => move(1)}>
            下一组
          </Button>
        </Space>
      }
      footer={
        writable && (
          <Space wrap>
            <Editor title="作废" button={{ danger: true }} onSave={(v) => review('已作废', v)}>
              <Field label="作废原因" name="reason" need />
            </Editor>
            {v.status === '已确认' ? (
              <Button onClick={() => perform(() => review('待核对'))}>重新核对</Button>
            ) : (
              <>
                <AppendFiles award={award} save={(values) => review('待核对', values)} />
                {v.receipt && (
                  <Editor title="要求补件" onSave={(v) => review('需补件', v)}>
                    <Field label="补件原因" name="reason" need />
                  </Editor>
                )}
                <Editor<{ team: number; target: number; category: string; reason: string }>
                  title="修正归属或类别"
                  initial={{
                    team: v.team,
                    target: v.teacher ? -v.teacher : v.owner || 0,
                    category: v.category,
                  }}
                  onSave={({ target, ...form }) =>
                    review('待核对', {
                      ...form,
                      ...ownerFields(target),
                    })
                  }
                >
                  <Field name="team" label="队伍" need>
                    <Select options={named(teams.filter((r) => r.contest === v.contest))} />
                  </Field>
                  <Form.Item noStyle shouldUpdate>
                    {({ getFieldValue }) => {
                      const t = teams.find((t) => t.id === getFieldValue('team'))
                      if (!t) return null
                      return (
                        <Field name="target" key={t.id} label="归属" need>
                          <Select
                            options={ownerOptions(
                              {
                                id: t.id,
                                name: t.name,
                                people: people.filter((p) => t.people.includes(p.id)),
                              },
                              award,
                              null,
                              people.filter((p) => t.teachers.includes(p.id)),
                            )}
                          />
                        </Field>
                      )
                    }}
                  </Form.Item>
                  <Field label={award ? '奖项' : '费用类别'} name="category" need>
                    {award ? <Input /> : <Select options={options(c.categories)} />}
                  </Field>
                  <Field name="reason" label="修正原因" need />
                </Editor>
                <Button type="primary" onClick={() => perform(() => review('已确认', {}, true))}>
                  {index === rows.length - 1 ? '确认材料' : '确认并查看下一组'}
                </Button>
              </>
            )}
          </Space>
        )
      }
    >
      {stale && <Alert type="warning" message="这组材料刚刚有更新，请重新打开核对。" />}
      <div className="split preview">
        <section>
          <div className="review-people">
            <div>
              <small>提交人</small>
              <strong>{v.snapshot.submitter}</strong>
            </div>
            <div>
              <small>归属</small>
              <strong>{v.snapshot.owner}</strong>
            </div>
            <State value={v.status} />
          </div>
          {v.note && <p>{v.note}</p>}
          {!award ? (
            <>
              <h3>申报 {yuan(v.cents)}</h3>
              <div className="invoice-totals">
                <div>
                  可信小计 · {estimateData.count} 张 <b>{yuan(estimateData.amount)}</b>
                </div>
                {estimateData.partial && (
                  <div>
                    {estimateData.pendingText} <b>{estimateData.pending}</b>
                  </div>
                )}
                <div>
                  可信小计与申报差额
                  <b className={estimateData.amount !== v.cents ? 'danger' : undefined}>
                    {yuan(estimateData.amount - v.cents)}
                  </b>
                </div>
              </div>
              {estimateData.partial && !!otherIssues.length && (
                <Alert type="warning" message={[...new Set(otherIssues)].join(' · ')} />
              )}
              <label>
                核定金额（元）
                <Input value={amount} onChange={(e) => setAmount(e.target.value)} disabled={!editable} />
              </label>
            </>
          ) : (
            <Space direction="vertical">
              <label>
                证书编号
                <Input disabled={!editable} value={code} onChange={(e) => setCode(e.target.value)} />
              </label>
              <label>
                颁发日期
                <Input
                  disabled={!editable}
                  type="date"
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </label>
            </Space>
          )}
          <p>管理备注</p>
          <Input.TextArea disabled={!editable} value={memo} onChange={(e) => note(e.target.value)} />
          <h3>提交材料</h3>
          {v.files.map((f) => (
            <button
              key={f.id}
              type="button"
              className="review-file"
              aria-pressed={file.id === f.id}
              onClick={() => {
                setFile(f)
                viewer.current?.scrollIntoView({ block: 'start' })
              }}
            >
              <span>{f.kind}</span>
              <span>{f.name}</span>
              <EyeOutlined aria-hidden />
            </button>
          ))}
          {v.additions.map((a) => (
            <p key={a.time}>
              补件 {a.time}　{a.note}
            </p>
          ))}
          {!!history.data?.length && (
            <details className="review-history">
              <summary>材料变更记录（{history.data.length}）</summary>
              {history.data.map((h, i) => (
                <p key={i}>
                  {[h.time.replace('T', ' '), h.actor, h.status, h.reason].filter(Boolean).join(' · ')}
                  <small>
                    {h.before.snapshot.team} · {h.before.snapshot.owner} · {h.before.category}{' '}
                    {h.before.approved !== null && yuan(h.before.approved)}
                  </small>
                </p>
              ))}
            </details>
          )}
        </section>
        <section>
          <div ref={viewer} className="review-viewer">
            <FileViewer key={file.id} file={file} admin />
          </div>
          {job && <Recognition key={job.id} job={job} writable={writable} />}
        </section>
      </div>
    </Drawer>
  )
}
export function ReviewList({
  c,
  teams,
  items,
  type,
}: {
  c: Contest
  teams: Team[]
  items: Item[]
  type: Kind
}) {
  const { jobs } = useBoard(),
    award = type === 'awards'
  const [team, choose] = useState<number>(),
    [status, set] = useState<string>(),
    [category, filter] = useState<string>(),
    [q, search] = useState(''),
    [abnormal, flag] = useState(false),
    [adding, add] = useState(false),
    [id, show] = useState<number>()
  const rows = items
    .map((v) => {
      const related = jobs.filter((j) => j.item === v.id),
        result = estimate(related)
      const issues = related.flatMap((j) => [...j.issues, j.corrected ? '' : j.error].filter(Boolean))
      if (!award && !result.partial && result.amount !== v.cents) issues.push('金额差异')
      return { ...v, result, issues: [...new Set(issues)] }
    })
    .filter(
      (v) =>
        (!team || v.team === team) &&
        (!status || v.status === status) &&
        (!category || category === v.category) &&
        (!abnormal || v.issues.length) &&
        [v.snapshot.owner, v.snapshot.team, v.snapshot.submitter, v.category, ...v.snapshot.names]
          .join(' ')
          .includes(q),
    )
  const current = items.find((v) => v.id === id)
  return (
    <Card
      className="review-list"
      title={`${titles[type]} · ${rows.length}`}
      extra={
        <Space wrap>
          {!award && c.expenses.mode !== '归档' && <BatchRecognition key={c.id} contest={c.id} jobs={jobs} />}
          <Button
            type="primary"
            onClick={() => add(true)}
            disabled={c[type].mode === '归档' || !teams.length}
          >
            管理员代录
          </Button>
        </Space>
      }
    >
      <div className="review-filters">
        <Input.Search placeholder="提交人、归属或队名" allowClear onChange={(e) => search(e.target.value)} />
        <Select allowClear placeholder="队伍" options={named(teams)} onChange={choose} />
        <Select allowClear placeholder="核对状态" options={options(states)} onChange={set} />
        <Select
          allowClear
          placeholder={award ? '奖项' : '费用类别'}
          options={options([...new Set(items.map((v) => v.category))])}
          onChange={filter}
        />
        {!award && <Checkbox onChange={(e) => flag(e.target.checked)}>仅识别异常</Checkbox>}
      </div>
      <Listing
        rows={rows}
        columns={[
          { title: '编号', dataIndex: 'id' },
          { title: '队伍', render: (_, v) => v.snapshot.team },
          { title: '提交人', render: (_, v) => v.snapshot.submitter },
          { title: '归属', render: (_, v) => v.snapshot.owner },
          { title: award ? '奖项' : '类别', dataIndex: 'category' },
          { title: '申报金额', hidden: award, render: (_, v) => yuan(v.cents) },
          {
            title: '识别金额',
            hidden: award,
            render: (_, v) => (
              <div>
                {yuan(v.result.amount)}
                {v.result.partial && (
                  <small>
                    {v.result.pendingText} · {v.result.pending}
                  </small>
                )}
                {v.issues.map((t) => (
                  <small className="danger" key={t}>
                    {t}
                  </small>
                ))}
              </div>
            ),
          },
          {
            title: '核定金额',
            hidden: award,
            render: (_, v) => (v.approved === null ? '—' : yuan(v.approved)),
          },
          { title: '状态', render: (_, v) => <State value={v.status} /> },
          {
            title: '操作',
            fixed: 'right',
            render: (_, v) => <Button onClick={() => show(v.id)}>查看核对</Button>,
          },
        ]}
        card={(v) => (
          <div className="review-summary">
            <div>
              <strong>{v.snapshot.team}</strong>
              <State value={v.status} />
            </div>
            <div className="review-owner">
              <span>{v.snapshot.owner}</span>
              <span>{v.category}</span>
            </div>
            {!!v.issues.length && <small className="danger">{v.issues.join(' · ')}</small>}
            <div>
              {!award && (
                <span>
                  申报 <b>{yuan(v.cents)}</b>
                  {v.approved !== null && <small>核定 {yuan(v.approved)}</small>}
                </span>
              )}
              <Button onClick={() => show(v.id)}>查看核对</Button>
            </div>
          </div>
        )}
      />
      {adding && <NewItem c={c} type={type} teams={teams} close={() => add(false)} />}
      {current && (
        <Check key={current.id} item={current} c={c} rows={rows} close={() => show(undefined)} show={show} />
      )}
    </Card>
  )
}
