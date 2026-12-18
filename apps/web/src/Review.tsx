import { useContext, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useSearchParams } from 'react-router-dom'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Drawer,
  Form,
  Input,
  Modal,
  Select,
  Space,
  Spin,
  type InputRef,
} from 'antd'
import { EyeOutlined, LeftOutlined, RightOutlined } from '@ant-design/icons'
import {
  cents,
  estimate,
  expenseCategory,
  materialLabel,
  registrationLabels,
  type ReviewRow,
  type ReviewData,
  type ReviewDetails,
  type ReviewChange,
  certificateInfo,
  yuan,
  states,
  titles,
  type Registration,
  type Item,
  type Kind,
  type Contest,
  type Material,
} from '@club/shared'
import { api, perform, post, batchId } from './api'
import { AdminData, Editor, Listing, useAdminData } from './admin-ui'
import { ExitingView } from './ViewTransition'
import { DateInput, Field, State, named, options, useLeaveWarning } from './ui'
import { FileViewer } from './FilePreview'
import { Submission } from './Collection'
import { BatchRecognition, PaymentDetails, Recognition } from './Recognition'
import { MaterialPicker } from './MaterialPicker'
import { wholeTeam, ownerFields, ownerOptions, participant } from './ownership'
import { AwardFields, AwardEditor } from './AwardInfo'

function NewItem({
  c,
  type,
  registrations,
  people,
  close,
}: {
  c: Contest
  type: Kind
  registrations: Registration[]
  people: ReviewData['people']
  close: () => void
}) {
  const cancel = useRef<() => void>(null)
  const [registration, set] = useState<string>()
  const t = registrations.find((t) => t.id === registration)
  return (
    <Modal
      open
      onCancel={() => (cancel.current ? cancel.current() : close())}
      width={720}
      title="管理员代录"
      footer={null}
      maskClosable={false}
    >
      <Select
        aria-label={c.solo ? '选择参赛人' : '选择参赛队伍'}
        showSearch
        optionFilterProp="label"
        style={{ width: '100%' }}
        placeholder={c.solo ? '选择参赛人' : '选择参赛队伍'}
        options={named(registrationLabels(registrations, people))}
        onChange={set}
        disabled={!!t}
      />
      {t && (
        <Submission
          ref={cancel}
          entry={c}
          registration={participant(t, people)}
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
function AppendFiles({
  contest,
  award,
  save,
}: {
  contest: string
  award: boolean
  save: (input: object) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [batch, setBatch] = useState('')
  const [files, setFiles] = useState<Material[]>([])
  const [busy, setBusy] = useState(false)
  const [errors, failed] = useState(false)
  useLeaveWarning(open && (busy || errors || !!files.length))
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
          if (busy) return
          if (!files.length && !errors) return setOpen(false)
          Modal.confirm({
            title: '放弃本次追加的附件？',
            okText: '放弃附件',
            cancelText: '继续添加',
            autoFocusButton: 'cancel',
            okButtonProps: { danger: true },
            onOk: () => setOpen(false),
          })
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
          endpoint={`admin/contests/${contest}`}
          allowItinerary={!award}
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
function Explanation({ note, issues, solo }: { note: string; issues?: string[]; solo: boolean }) {
  if (!issues?.length) return note && <p>{note}</p>
  return (
    <div className="review-explanation">
      <strong>{solo ? '参赛人' : '队员'}补充说明</strong>
      <p>{note}</p>
      <details>
        <summary>提交时的识别提示</summary>
        {issues.map((issue, index) => (
          <small key={index}>{issue}</small>
        ))}
      </details>
    </div>
  )
}

type ReviewControls = {
  c: Contest
  people: ReviewData['people']
  registrations: Registration[]
  rows: ReviewRow[]
  close: () => void
  show: (id: string) => void
}

function resetReviewScroll(panel: HTMLDivElement | null) {
  panel?.parentElement?.scrollTo(0, 0)
}

function ReviewDrawer({ row, ...controls }: ReviewControls & { row: ReviewRow }) {
  const {
    data: detail,
    error,
    isPending,
    isPlaceholderData,
    refetch,
  } = useAdminData<ReviewDetails>(`items/${row.id}`, reviewInterval, keepPreviousData)
  const item = detail?.item ?? row
  // Keep the drawer mounted. Its controls belong to the keyed form, so switching
  // groups resets the draft, attachment selection and actions together.
  const leave = useRef<() => void>(null)
  const [extra, setExtra] = useState<HTMLDivElement | null>(null)
  const [footer, setFooter] = useState<HTMLDivElement | null>(null)
  return (
    <Drawer
      open
      className="review-drawer"
      onClose={() => (isPlaceholderData || !leave.current ? controls.close() : leave.current())}
      width={1180}
      title={
        <>
          #{item.id} · {item.snapshot.team ?? item.snapshot.owner} · {item.category}
          {isPlaceholderData && <Spin delay={150} size="small" />}
        </>
      }
      loading={isPending}
      extra={controls.rows.length > 1 && <div ref={setExtra} inert={isPlaceholderData} />}
      footer={detail && item.status !== '已作废' && <div ref={setFooter} inert={isPlaceholderData} />}
    >
      {error && (
        <Alert
          type="error"
          message={error.message}
          action={<Button onClick={() => refetch()}>重试</Button>}
        />
      )}
      {detail && (
        <div
          key={item.id}
          ref={resetReviewScroll}
          className="review-panel"
          inert={isPlaceholderData}
          aria-busy={isPlaceholderData}
        >
          <Check
            {...controls}
            {...detail}
            pending={isPlaceholderData}
            extra={extra}
            footer={footer}
            requestClose={leave}
          />
        </div>
      )}
    </Drawer>
  )
}

function Check({
  c,
  item: v,
  jobs: related,
  people,
  registrations,
  rows,
  close,
  show,
  extra,
  footer,
  requestClose,
  pending,
}: ReviewControls &
  ReviewDetails & {
    extra: HTMLDivElement | null
    footer: HTMLDivElement | null
    requestClose: Ref<() => void>
    pending: boolean
  }) {
  const [fileIndex, setFileIndex] = useState(() =>
      Math.max(
        0,
        v.files.findIndex((f) => !f.deleted),
      ),
    ),
    file = v.files[fileIndex],
    index = rows.findIndex((r) => r.id === v.id)
  const viewer = useRef<HTMLDivElement>(null)
  const amountInput = useRef<InputRef>(null)
  const estimateData = estimate(related),
    award = v.type === 'awards',
    job = related.find((j) => j.file === file.id)
  const otherIssues = related
    .filter((j) => j !== job)
    .flatMap((j) => [...j.issues, j.corrected ? '' : j.error].filter(Boolean))
  const [initial] = useState(v)
  const [info, setInfo] = useState(() => certificateInfo(v))
  const previous = certificateInfo(initial)
  const initialAmount = ((initial.approved ?? initial.cents) / 100).toFixed(2)
  const [amount, setAmount] = useState(initialAmount),
    [amountError, setAmountError] = useState(''),
    [saving, setSaving] = useState(false),
    [memo, note] = useState(v.memo),
    [code, setCode] = useState(v.code),
    [date, setDate] = useState(v.date)
  const history = useQuery({
    queryKey: ['admin', 'history', v.id, v.version],
    queryFn: () => api<ReviewChange[]>(`admin/items/${v.id}/history`),
  })
  const dirty =
    amount !== initialAmount ||
    memo !== initial.memo ||
    date !== initial.date ||
    code !== initial.code ||
    info.date !== previous.date ||
    info.level !== previous.level ||
    info.note !== previous.note
  useLeaveWarning(!pending && (dirty || saving))
  const stale = !saving && initial.version !== v.version
  const writable = !stale && v.status !== '已作废'
  const editable = writable && !saving && v.status !== '已确认'
  const nextPending = index >= 0 ? rows.slice(index + 1).find((row) => row.status === '待核对') : undefined
  const subtotal = (estimateData.amount / 100).toFixed(2)
  const complete = !estimateData.partial && related.length === v.files.filter((f) => f.kind === '发票').length
  const canUseSubtotal =
    editable &&
    complete &&
    estimateData.amount > 0 &&
    estimateData.amount <= 99999999999 &&
    related.every((j) => !j.issues.length && (j.corrected || !j.error))
  function changeAmount(value: string) {
    setAmountError('')
    setAmount(value)
  }
  function leave(target?: ReviewRow) {
    if (saving) return
    const proceed = () => (target ? show(target.id) : close())
    if (!dirty) return proceed()
    Modal.confirm({
      title: '放弃本组未保存的修改？',
      okText: target ? '放弃并切换' : '放弃并关闭',
      cancelText: '继续核对',
      autoFocusButton: 'cancel',
      okButtonProps: { danger: true },
      onOk: proceed,
    })
  }
  useImperativeHandle(requestClose, () => () => leave())
  async function review(status: Item['status'], values: object = {}) {
    setSaving(true)
    try {
      await post(`admin/items/${v.id}/review`, {
        version: initial.version,
        status,
        code,
        date,
        memo,
        award: award ? { ...info, level: info.level === v.category ? '' : info.level } : undefined,
        ...values,
      })
      if (status === '已确认' && nextPending) show(nextPending.id)
      else close()
    } finally {
      setSaving(false)
    }
  }
  function confirm() {
    if (!editable) return
    let approved: number | undefined
    try {
      if (!award) approved = cents(amount)
    } catch (error) {
      setAmountError((error as Error).message)
      amountInput.current?.focus({ cursor: 'all' })
      return
    }
    void perform(() => review('已确认', { approved }))
  }
  return (
    <>
      {extra &&
        index >= 0 &&
        createPortal(
          <Space className="review-position">
            <Button disabled={saving || index === 0} onClick={() => leave(rows[index - 1])}>
              上一组
            </Button>
            <span>
              {index + 1} / {rows.length}
            </span>
            <Button disabled={saving || index === rows.length - 1} onClick={() => leave(rows[index + 1])}>
              下一组
            </Button>
          </Space>,
          extra,
        )}
      {footer &&
        writable &&
        createPortal(
          <div className="review-actions" inert={saving}>
            <div className="review-tools">
              <Editor
                title="作废"
                button={{ danger: true, type: 'text' }}
                onSave={(v) => review('已作废', v)}
              >
                <Field label="作废原因" name="reason" need />
              </Editor>
              {v.status !== '已确认' && (
                <>
                  <AppendFiles contest={c.id} award={award} save={(values) => review('待核对', values)} />
                  <Editor<{
                    registration: string
                    targets?: Record<string, string>
                    category: string
                    reason: string
                  }>
                    title="修正归属或类别"
                    initial={{
                      registration: v.registration,
                      targets: {
                        [v.registration]: v.teacher ? 'teacher/' + v.teacher : (v.owner ?? wholeTeam),
                      },
                      category: v.category,
                    }}
                    onSave={({ targets, ...form }) => {
                      const target = registrations.find((r) => r.id === form.registration)!
                      const owner =
                        targets?.[form.registration] ??
                        (target.kind === 'individual' ? target.member : wholeTeam)
                      return review('待核对', { ...form, ...ownerFields(owner) })
                    }}
                  >
                    <Field name="registration" label={c.solo ? '参赛人' : '队伍'} need>
                      <Select
                        showSearch
                        optionFilterProp="label"
                        options={named(registrationLabels(registrations, people))}
                      />
                    </Field>
                    <Form.Item noStyle shouldUpdate>
                      {({ getFieldValue }) => {
                        const t = registrations.find((t) => t.id === getFieldValue('registration'))
                        if (!t || (t.kind === 'individual' && (!award || !t.teachers.length))) return null
                        return (
                          <Field name={['targets', String(t.id)]} key={t.id} label="归属" need>
                            <Select
                              options={ownerOptions(
                                participant(t, people),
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
                </>
              )}
            </div>
            {v.status === '已确认' ? (
              <Button onClick={() => perform(() => review('待核对'))}>重新核对</Button>
            ) : (
              <div className="review-main">
                {v.receipt && (
                  <Editor title="要求补件" onSave={(v) => review('需补件', v)}>
                    <Field label="补件原因" name="reason" need />
                  </Editor>
                )}
                <Button type="primary" loading={saving} onClick={confirm}>
                  {nextPending ? '确认并查看下一组' : '确认材料'}
                </Button>
              </div>
            )}
          </div>,
          footer,
        )}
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
          <Explanation solo={c.solo} note={v.note} issues={v.uploadIssues} />
          {!award ? (
            <>
              <h3>申报 {yuan(v.cents)}</h3>
              <div className="invoice-totals">
                {estimateData.count > 0 && (
                  <div>
                    可信小计 · {estimateData.count} 张 <b>{yuan(estimateData.amount)}</b>
                  </div>
                )}
                {!complete ? (
                  <div>
                    {estimateData.pendingText || '发票识别未完成'} <b>{estimateData.pending}</b>
                  </div>
                ) : (
                  <div>
                    可信小计与申报差额
                    <b className={estimateData.amount !== v.cents ? 'danger' : undefined}>
                      {yuan(estimateData.amount - v.cents)}
                    </b>
                  </div>
                )}
              </div>
              {!!otherIssues.length && (
                <Alert type="warning" message={[...new Set(otherIssues)].join(' · ')} />
              )}
              <div className="approved-label">
                <label htmlFor="approved-amount">核定金额（元）</label>
                {canUseSubtotal && subtotal !== amount && (
                  <Button size="small" type="link" onClick={() => changeAmount(subtotal)}>
                    填入可信小计
                  </Button>
                )}
              </div>
              <Input
                id="approved-amount"
                ref={amountInput}
                inputMode="decimal"
                prefix="¥"
                value={amount}
                status={amountError ? 'error' : undefined}
                aria-invalid={!!amountError}
                aria-describedby={amountError ? 'amount-error' : undefined}
                onChange={(e) => changeAmount(e.target.value)}
                disabled={!editable}
              />
              {amountError && (
                <small className="danger" role="alert" id="amount-error">
                  {amountError}
                </small>
              )}
            </>
          ) : (
            <>
              <AwardFields value={info} onChange={setInfo} disabled={!editable} />
              <div className="award-fields">
                <label>
                  证书编号
                  <Input
                    disabled={!editable}
                    maxLength={500}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
                <label>
                  颁发日期
                  <DateInput disabled={!editable} value={date} onChange={(e) => setDate(e.target.value)} />
                </label>
              </div>
            </>
          )}
          <label className="review-memo">
            管理备注
            <Input.TextArea
              disabled={!editable}
              maxLength={500}
              value={memo}
              onChange={(e) => note(e.target.value)}
            />
          </label>
          <h3>提交材料</h3>
          {v.files.map((f, i) => (
            <button
              key={f.id}
              type="button"
              className="review-file"
              aria-pressed={file.id === f.id}
              onClick={() => {
                setFileIndex(i)
                viewer.current?.scrollIntoView({ block: 'start' })
              }}
            >
              <span>{materialLabel(f.kind)}</span>
              <span>
                {f.name}
                {f.deleted && ' · 原件已清理'}
              </span>
              {!f.deleted && <EyeOutlined aria-hidden />}
            </button>
          ))}
          {v.additions.map((a) => (
            <div key={a.time}>
              <small>补件 {a.time.replace('T', ' ')}</small>
              <Explanation solo={c.solo} note={a.note} issues={a.uploadIssues} />
            </div>
          ))}
          {!!history.data?.length && (
            <details className="review-history">
              <summary>材料变更记录（{history.data.length}）</summary>
              {history.data.map((h) => (
                <p key={h.id}>
                  {[h.time.replace('T', ' '), h.actor, h.status, h.reason].filter(Boolean).join(' · ')}
                  <small>
                    {[h.team, h.owner, h.category].filter(Boolean).join(' · ')}{' '}
                    {h.approved !== null && yuan(h.approved)}
                  </small>
                </p>
              ))}
            </details>
          )}
        </section>
        <section>
          <div ref={viewer} className="review-viewer">
            {v.files.length > 1 && (
              <div className="attachment-nav">
                <Button
                  aria-label="上一份附件"
                  icon={<LeftOutlined />}
                  disabled={fileIndex === 0}
                  onClick={() => setFileIndex(fileIndex - 1)}
                />
                <span aria-live="polite">
                  {fileIndex + 1} / {v.files.length} · {materialLabel(file.kind)} · {file.name}
                </span>
                <Button
                  aria-label="下一份附件"
                  icon={<RightOutlined />}
                  disabled={fileIndex === v.files.length - 1}
                  onClick={() => setFileIndex(fileIndex + 1)}
                />
              </div>
            )}
            {!file.deleted && file.kind === '凭证' && /\.(png|jpe?g)$/i.test(file.name) && (
              <PaymentDetails file={file.id} />
            )}
            <FileViewer key={file.id} file={file} admin />
          </div>
          {job && (
            <Recognition key={job.id} job={job} deleted={file.deleted} writable={writable && !saving} />
          )}
        </section>
      </div>
    </>
  )
}
function reviewInterval({ jobs }: Pick<ReviewData, 'jobs'>) {
  return jobs.some((job) => ['排队', '识别中'].includes(job.status)) ? 3500 : 30000
}
export function ReviewList({ c, type }: { c: Contest; type: Kind }) {
  return (
    <AdminData<ReviewData> path={`contests/${c.id}/${type}`} interval={reviewInterval}>
      {(data) => <ReviewTable c={c} type={type} {...data} />}
    </AdminData>
  )
}
function ReviewTable({
  c,
  registrations,
  items,
  type,
  people,
  jobs,
}: ReviewData & { c: Contest; type: Kind }) {
  const award = type === 'awards'
  const [activeParams, setParams] = useSearchParams()
  const exiting = useContext(ExitingView)
  const params = exiting ? new URLSearchParams(exiting.search) : activeParams
  const [adding, add] = useState(false),
    [id, show] = useState<string>()
  const registration = registrations.find((t) => t.id === params.get('registration'))?.id
  const status = states.find((s) => s === params.get('status'))
  const selectedCategory = params.get('category') || undefined
  const category = selectedCategory && !award ? expenseCategory(selectedCategory) : selectedCategory
  const abnormal = !award && params.has('issues')
  const [query, search] = useState('')
  const q = query.trim().toLowerCase()
  const filtered = !!(q || registration || category || status || abnormal)
  const pendingOnly = status === '待核对' && !q && !registration && !category && !abnormal
  function clearFilters() {
    search('')
    setParams({ tab: type }, { replace: true })
  }
  function filter(key: string, value?: number | string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, String(value))
    else next.delete(key)
    setParams(next, { replace: true })
  }
  const rows = items.filter(
    (v) =>
      (!registration || v.registration === registration) &&
      (!status || v.status === status) &&
      (!category || category === v.category) &&
      (!abnormal || v.issues.length || v.explained) &&
      [v.snapshot.owner, v.snapshot.team, v.snapshot.submitter, v.category, ...v.snapshot.names]
        .join(' ')
        .toLowerCase()
        .includes(q),
  )
  const current = items.find((v) => v.id === id)
  return (
    <Card
      className="review-list"
      title={`${titles[type]} · ${filtered ? `${rows.length} / ` : ''}${items.length}`}
      extra={
        <Space wrap>
          {!award && <BatchRecognition key={c.id} contest={c.id} jobs={jobs} />}
          <Button type="primary" onClick={() => add(true)} disabled={!registrations.length}>
            管理员代录
          </Button>
        </Space>
      }
    >
      <div className="review-filters">
        <Input.Search
          placeholder={c.solo ? '提交人、参赛人或类别' : '提交人、归属或队名'}
          aria-label="搜索材料"
          value={query}
          allowClear
          onChange={(e) => search(e.target.value)}
        />
        <Select
          allowClear
          showSearch
          optionFilterProp="label"
          value={registration}
          aria-label={c.solo ? '按参赛人筛选' : '按队伍筛选'}
          placeholder={c.solo ? '参赛人' : '队伍'}
          options={named(registrationLabels(registrations, people))}
          onChange={(v) => filter('registration', v)}
        />
        <Select
          allowClear
          value={status}
          aria-label="按核对状态筛选"
          placeholder="核对状态"
          options={options(states)}
          onChange={(v) => filter('status', v)}
        />
        <Select
          allowClear
          value={category}
          aria-label={award ? '按奖项筛选' : '按费用类别筛选'}
          placeholder={award ? '奖项' : '费用类别'}
          options={options([...new Set(items.map((v) => v.category))])}
          onChange={(v) => filter('category', v)}
        />
        {!award && (
          <Checkbox checked={abnormal} onChange={(e) => filter('issues', e.target.checked ? '1' : undefined)}>
            仅识别异常
          </Checkbox>
        )}
        {filtered && (
          <Button type="link" onClick={clearFilters}>
            清除筛选
          </Button>
        )}
      </div>
      <Listing
        rows={rows}
        emptyText={
          pendingOnly
            ? `暂无待核对的${titles[type]}`
            : filtered
              ? '没有符合筛选条件的材料'
              : `尚未收到${titles[type]}`
        }
        columns={[
          { title: '编号', dataIndex: 'id' },
          { title: '队伍', hidden: c.solo, render: (_, v) => v.snapshot.team },
          { title: '提交人', render: (_, v) => v.snapshot.submitter },
          { title: c.solo ? (award ? '获奖对象' : '参赛人') : '归属', render: (_, v) => v.snapshot.owner },
          { title: award ? '奖项' : '类别', dataIndex: 'category' },
          { title: '获奖等级', hidden: !award, render: (_, v) => certificateInfo(v).level },
          { title: '获奖时间', hidden: !award, render: (_, v) => certificateInfo(v).date || '—' },
          { title: '申报金额', hidden: award, render: (_, v) => yuan(v.cents) },
          {
            title: '识别金额',
            hidden: award,
            render: (_, v) => (
              <div>
                {v.result.count ? yuan(v.result.amount) : '—'}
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
                {v.explained && <small>{c.solo ? '参赛人' : '队员'}已补充说明</small>}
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
            render: (_, v) => (
              <Space>
                {award && v.status === '已确认' && <AwardEditor item={v} />}
                <Button onClick={() => show(v.id)}>查看核对</Button>
              </Space>
            ),
          },
        ]}
        card={(v) => (
          <div className="review-summary">
            <div>
              <strong>{v.snapshot.team ?? v.snapshot.owner}</strong>
              <State value={v.status} />
            </div>
            <div className="review-owner">
              {!c.solo && <span>{v.snapshot.owner}</span>}
              <span>{v.category}</span>
              {award && (
                <span>
                  {[
                    certificateInfo(v).level !== v.category && certificateInfo(v).level,
                    certificateInfo(v).date,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              )}
            </div>
            {!!v.issues.length && <small className="danger">{v.issues.join(' · ')}</small>}
            {v.explained && <small>{c.solo ? '参赛人' : '队员'}已补充说明</small>}
            <div>
              {!award && (
                <span>
                  申报 <b>{yuan(v.cents)}</b>
                  {v.approved !== null && <small>核定 {yuan(v.approved)}</small>}
                </span>
              )}
              {award && v.status === '已确认' && <AwardEditor item={v} />}
              <Button onClick={() => show(v.id)}>查看核对</Button>
            </div>
          </div>
        )}
      />
      {!exiting && adding && (
        <NewItem c={c} type={type} registrations={registrations} people={people} close={() => add(false)} />
      )}
      {!exiting && current && (
        <ReviewDrawer
          row={current}
          people={people}
          registrations={registrations}
          c={c}
          rows={rows}
          close={() => show(undefined)}
          show={show}
        />
      )}
    </Card>
  )
}
