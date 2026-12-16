import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import {
  Alert,
  Button,
  Card,
  Checkbox,
  Form,
  Input,
  Modal,
  Popconfirm,
  Result,
  Select,
  Space,
  Typography,
  message,
} from 'antd'
import {
  FileTextOutlined,
  TrophyOutlined,
  ArrowRightOutlined,
  CheckCircleFilled,
  CalendarOutlined,
} from '@ant-design/icons'
import {
  state,
  types,
  titles,
  yuan,
  cents,
  compareAmounts,
  registrationLabels,
  type Entry,
  type NamedPerson,
  type PublicRegistration,
  type History,
  type Kind,
  type Material,
  type MaterialCheck,
  type PublicItem,
} from '@club/shared'
import { api, post, report, batchId } from './api'
import { DateInput, Field, PageLoading, State, options, named, useLeaveWarning } from './ui'
import { FilePreview } from './FilePreview'
import { MaterialPicker, materialKinds } from './MaterialPicker'
import { Brand, ThemeButton } from './appearance'
import { wholeTeam, ownerFields, ownerOptions } from './ownership'
import { entryDraft, readDraft, storeDraft, supplementDraft, type SubmissionDraft } from './submissionDraft'
import './collection.css'

export const receiptLink = (token: string) => `${location.origin}/r/${token}`
type Submitted = { id: string; receipt: string; token?: string }
async function validateAmount(_: unknown, value = '') {
  if (!value.trim()) throw Error('请输入申报金额')
  if (!cents(value)) throw Error('申报金额须大于零')
}

function enteredAmount(value?: string) {
  try {
    return value ? cents(value) : undefined
  } catch {
    return undefined
  }
}

export function Submission({
  entry,
  registration,
  submitter,
  type,
  done,
  cancel,
  ref,
  admin,
  supplement,
}: {
  entry: Pick<Entry, 'slug' | 'categories' | 'prizes'>
  submitter: string | null
  type: Kind
  done: (data: Submitted) => void
  cancel: () => void
  ref?: Ref<() => void>
  admin?: { contest: string; teachers: NamedPerson[] }
} & (
  | { registration: PublicRegistration; supplement?: undefined }
  | { registration?: undefined; supplement: { receipt: string; item: PublicItem } }
)) {
  const award = type === 'awards'
  const key = supplement
    ? supplementDraft(supplement.receipt, supplement.item)
    : submitter
      ? entryDraft(entry.slug, registration.id, submitter, type)
      : undefined
  const personal = registration?.kind === 'individual' ? registration.member : undefined
  const defaultOwner = personal ?? (award ? wholeTeam : (submitter ?? wholeTeam))
  const chooseOwner = !personal || (award && !!admin?.teachers.length)
  const [draft] = useState(() => (key ? readDraft(key) : undefined))
  const [batch] = useState(() => draft?.batch ?? batchId()),
    [started] = useState(() => draft?.started ?? Date.now()),
    [files, change] = useState<Material[]>(draft?.files ?? []),
    [fields, setFields] = useState<SubmissionDraft['values']>(() => {
      const initial: SubmissionDraft['values'] = { owner: defaultOwner, ...draft?.values }
      if (personal) initial.owner = personal
      if (
        initial.owner &&
        initial.owner !== wholeTeam &&
        registration?.kind === 'team' &&
        !registration.people.some((p) => p.id === initial.owner)
      )
        initial.owner = undefined
      const choices = award ? [...entry.prizes, '__other'] : entry.categories
      if (initial.category && !choices.includes(initial.category)) initial.category = undefined
      return initial
    }),
    [stored, setStored] = useState(!!draft),
    [uploading, upload] = useState(false),
    [errors, failed] = useState(false),
    [saving, save] = useState(false)
  const endpoint = supplement
    ? `public/receipts/${supplement.receipt}`
    : admin
      ? `admin/contests/${admin.contest}`
      : `public/s/${entry.slug}`
  const checkEnabled = !award && !admin && files.length > 0
  const context = supplement
    ? { item: supplement.item.id, version: supplement.item.version }
    : {
        registration: registration.id,
        submitter,
        owner: personal ?? (fields.owner === wholeTeam ? null : (fields.owner ?? null)),
        category: fields.category,
      }
  const checkInput = { batch, files, ...context }
  const [retrying, setRetrying] = useState(false)
  const recognition = useQuery({
    queryKey: ['upload-check', endpoint, checkInput],
    enabled: checkEnabled && !saving,
    queryFn: () => api<MaterialCheck[]>(endpoint + '/check', checkInput),
    staleTime: Infinity,
    refetchInterval: (query) =>
      !query.state.error && query.state.data?.some((file) => file.pending) ? 1000 : false,
    gcTime: 0,
  })
  const checks = recognition.data ?? []
  const checking = checkEnabled && (retrying || !recognition.data || checks.some((file) => file.pending))
  const { totals, issues } = compareAmounts(checks, supplement?.item.cents ?? enteredAmount(fields.amount))
  const flagged = issues.length > 0 || checks.some((file) => file.issues.length)
  const needsNote = flagged || (checks.length > 0 && !!fields.reported)
  const checkBlocked = checking || !!recognition.error || recognition.isPaused
  async function retryRecognition() {
    setRetrying(true)
    try {
      await api(endpoint + '/check', { ...checkInput, retry: true })
      await recognition.refetch()
    } catch (error) {
      report(error)
    } finally {
      setRetrying(false)
    }
  }
  const busy = uploading || saving
  const [attempted, setAttempted] = useState(false)
  const picker = useRef<HTMLDivElement>(null)
  const missing = supplement ? [] : materialKinds(award).filter((kind) => !files.some((f) => f.kind === kind))
  const emptySupplement = supplement && !files.length && !fields.note?.trim()
  const dirty = !!(
    files.length ||
    fields.amount ||
    fields.awardDate ||
    fields.note ||
    fields.category ||
    (fields.owner != null && fields.owner !== defaultOwner)
  )
  useEffect(() => {
    if (key) setStored(storeDraft(key, dirty ? { batch, started, files, values: fields } : undefined))
  }, [key, dirty, batch, started, files, fields])
  const unsaved = errors || (dirty && !stored)
  useLeaveWarning(busy || unsaved)
  function requestCancel() {
    if (busy) return
    if (!unsaved) return cancel()
    Modal.confirm({
      title: '放弃未保存的内容？',
      content: errors && stored ? '上传失败的文件需要重新选择。' : '返回后需要重新填写和上传材料。',
      okText: '放弃并返回',
      okButtonProps: { danger: true },
      cancelText: '继续填写',
      autoFocusButton: 'cancel',
      onOk: cancel,
    })
  }
  useImperativeHandle(ref, () => requestCancel)
  function finish(result: Submitted) {
    if (key) storeDraft(key)
    done(result)
  }
  async function submit(values: {
    owner: string
    amount: string
    note?: string
    category: string
    custom?: string
    awardDate?: string
  }) {
    if (busy || errors || checkBlocked) return
    if (missing.length || emptySupplement) {
      setAttempted(true)
      picker.current?.scrollIntoView({ block: 'center' })
      return
    }
    save(true)
    try {
      const base = { files, batch, note: values.note || '', reported: checks.length > 0 && !!fields.reported }
      if (supplement) {
        finish(
          await post<Submitted>(endpoint + '/supplement', {
            ...base,
            item: supplement.item.id,
            version: supplement.item.version,
          }),
        )
        return
      }
      const input = {
        ...base,
        registration: registration.id,
        submitter,
        ...ownerFields(chooseOwner ? values.owner : defaultOwner),
        cents: award ? 0 : cents(values.amount),
        category: values.category === '__other' ? values.custom : values.category,
        awardDate: values.awardDate,
      }
      const send = () => post<Submitted>(`${endpoint}/${type}`, input)
      // Serialize the first receipt cookie across tabs for the same submitter.
      const submitted =
        !admin && navigator.locks
          ? await navigator.locks.request(`collection/${registration.id}/${submitter}`, send)
          : await send()
      finish(submitted)
    } catch (e) {
      report(e)
      // A lost response may follow a successful commit. Keep the batch available for an idempotent retry.
      if (checkEnabled && e instanceof Error && 'status' in e && (e.status === 400 || e.status === 409))
        void recognition.refetch()
    } finally {
      save(false)
    }
  }
  return (
    <Form
      className="submission"
      layout="vertical"
      requiredMark={false}
      initialValues={fields}
      onValuesChange={(_, values) => setFields(values)}
      disabled={saving}
      scrollToFirstError={{ focus: true, block: 'center' }}
      onFinishFailed={() => setAttempted(true)}
      onFinish={submit}
    >
      <div className="submission-heading">
        <h2>{supplement ? '追加补件' : titles[type]}</h2>
        {key && dirty && (
          <Popconfirm
            title="清空本组草稿并返回？"
            okText="清空草稿"
            cancelText="继续填写"
            okButtonProps={{ danger: true }}
            onConfirm={() => {
              if (storeDraft(key)) cancel()
              else message.error('清空草稿失败')
            }}
          >
            <Button type="link" size="small" disabled={busy}>
              清空草稿
            </Button>
          </Popconfirm>
        )}
      </div>
      {supplement ? (
        <Alert type="warning" message={supplement.item.reason} showIcon />
      ) : (
        <>
          {chooseOwner && (
            <Field name="owner" need label={award ? '获奖对象' : '费用归属'}>
              <Select options={ownerOptions(registration, award, submitter, admin?.teachers)} />
            </Field>
          )}
          {award ? (
            <>
              <Field name="category" label="获得奖项" need>
                <Select
                  placeholder="选择奖项"
                  options={[...options(entry.prizes), { value: '__other', label: '其他奖项' }]}
                />
              </Field>
              <Form.Item noStyle shouldUpdate>
                {({ getFieldValue }) =>
                  getFieldValue('category') === '__other' && <Field name="custom" label="奖项原文" need />
                }
              </Form.Item>
              <Field name="awardDate" label="获奖时间（选填）">
                <DateInput />
              </Field>
            </>
          ) : (
            <div className="profile-fields">
              <Field name="category" label="费用类别" need>
                <Select placeholder="选择类别" options={options(entry.categories)} />
              </Field>
              <Form.Item
                name="amount"
                label="申报金额（元）"
                required
                validateTrigger="onBlur"
                rules={[{ validator: validateAmount }]}
              >
                <Input inputMode="decimal" prefix="¥" placeholder="本组合计" />
              </Form.Item>
            </div>
          )}
        </>
      )}
      <div ref={picker}>
        <MaterialPicker
          endpoint={endpoint}
          batch={batch}
          award={award}
          missing={attempted ? missing : []}
          checks={checks}
          files={files}
          change={change}
          disabled={busy}
          onFailure={failed}
          onBusy={upload}
        />
        {attempted && emptySupplement && (
          <p role="alert" className="danger">
            请上传补充文件或填写说明
          </p>
        )}
      </div>
      <p className="muted file-guide">
        {!award && !supplement && '每组至少一张发票和一份凭证。'}PDF、JPG 或 PNG，单份上限 20 MB。
      </p>
      {checkEnabled && (
        <div className="upload-check" aria-live="polite">
          {recognition.error || recognition.isPaused ? (
            <div role="alert">
              {recognition.error?.message || '网络连接中断，请重新核对材料。'}
              <Button type="link" onClick={() => recognition.refetch()}>
                重新核对
              </Button>
            </div>
          ) : checking ? (
            <span role="status">正在识别材料，可继续填写或上传附件。</span>
          ) : (
            <>
              {totals.length > 0 && (
                <div className="reading-totals">
                  {totals.map((total) => (
                    <span key={total.kind}>
                      {supplement && '补件后'}
                      {total.kind === '发票' ? '发票合计' : '截图实付合计'} <b>{yuan(total.cents)}</b>
                    </span>
                  ))}
                </div>
              )}
              {issues.map((issue) => (
                <div className="danger" key={issue}>
                  {issue}
                </div>
              ))}
              {checks.some((file) => file.failed) && (
                <Button size="small" onClick={retryRecognition}>
                  重试识别
                </Button>
              )}
              {flagged ? (
                <span>请核对标记的材料。原件和申报无误时，填写补充说明后提交。</span>
              ) : (
                checks.length > 0 && (
                  <Form.Item name="reported" valuePropName="checked" noStyle>
                    <Checkbox>识别结果有误</Checkbox>
                  </Form.Item>
                )
              )}
            </>
          )}
        </div>
      )}
      <Form.Item
        key={needsNote ? 'required-note' : 'note'}
        name="note"
        label={needsNote ? '补充说明（必填）' : supplement ? '补充说明' : '备注（选填）'}
        rules={
          needsNote
            ? [{ required: true, whitespace: true, message: '请填写补充说明，说明识别差异和实际情况' }]
            : []
        }
      >
        <Input.TextArea
          rows={needsNote ? 3 : 2}
          maxLength={500}
          placeholder={needsNote ? '请注明涉及的附件、实际金额和差异原因' : undefined}
        />
      </Form.Item>
      {!supplement && !admin && <p className="muted">提交后仅可查看，修改请联系管理员。</p>}
      {key && dirty && (
        <p className={stored ? 'muted' : 'danger'} role="status">
          {stored ? '草稿已暂存，本标签页内最多保留 24 小时。' : '草稿暂存失败，请在本页完成提交。'}
        </p>
      )}
      <div className="submit-bar">
        <Button disabled={busy} onClick={requestCancel}>
          返回
        </Button>
        <Button
          type="primary"
          htmlType="submit"
          disabled={uploading || errors || checkBlocked}
          loading={saving}
        >
          确认提交 <ArrowRightOutlined aria-hidden />
        </Button>
      </div>
    </Form>
  )
}
function invalidLink(error: Error | null) {
  return error && 'status' in error && (error.status === 403 || error.status === 404)
}

function RetryLoading({ retry, loading }: { retry: () => void; loading: boolean }) {
  return (
    <Result
      status="warning"
      title="暂时无法连接服务器"
      subTitle="请检查网络后重试。"
      extra={
        <Button type="primary" loading={loading} onClick={retry}>
          重新加载
        </Button>
      }
    />
  )
}

function PublicEntry() {
  const { slug } = useParams(),
    [registrationId, chooseRegistration] = useState<string>(),
    [person, choose] = useState<string>(),
    [type, start] = useState<Kind>(),
    [sent, setSent] = useState<Submitted>()
  const {
    data: c,
    error,
    refetch,
    isFetching,
    isPaused,
  } = useQuery({
    queryKey: ['entry', slug],
    queryFn: () => api<Entry>(`public/s/${slug}`),
    refetchInterval: type || sent ? false : 30000,
    refetchOnWindowFocus: !type,
  })
  if (invalidLink(error)) return <Result title="收集链接已失效" subTitle="请向管理员获取当前链接。" />
  if (!c && (error || isPaused)) return <RetryLoading retry={refetch} loading={isFetching} />
  if (!c) return <PageLoading />
  const t = c.registrations.find((r) => r.id === registrationId)
  const p = t?.kind === 'individual' ? { id: t.member, name: t.name } : t?.people.find((p) => p.id === person)
  return (
    <>
      <div className="entry-heading">
        <h1>{c.name}</h1>
        {(c.start || c.location) && (
          <div>
            {c.start && <CalendarOutlined />} {[c.start, c.location].filter(Boolean).join('　')}
          </div>
        )}
      </div>
      {error && !sent && (
        <Alert
          type="warning"
          message="暂时无法更新收集状态"
          action={
            <Button loading={isFetching} onClick={() => refetch()}>
              重试
            </Button>
          }
        />
      )}
      {sent ? (
        <Card>
          <div className="success">
            <CheckCircleFilled />
            <h2>提交成功</h2>
            <p>材料 #{sent.id} 已进入核对队列</p>
          </div>
          {sent.token && (
            <>
              <p>保存私密回执，可在其他设备查看提交记录和补件。</p>
              <Typography.Paragraph copyable>{receiptLink(sent.token)}</Typography.Paragraph>
            </>
          )}
          <Space direction="vertical" style={{ width: '100%' }}>
            <Link className="receipt-link" to={`/receipts/${sent.receipt}`}>
              查看我的提交记录 <ArrowRightOutlined />
            </Link>
            <Button
              block
              type="primary"
              onClick={() => {
                setSent(undefined)
                start(undefined)
              }}
            >
              继续提交下一组
            </Button>
          </Space>
        </Card>
      ) : type && t && p ? (
        <Card>
          <b className="submitter">
            {t.kind === 'team' && `${t.name} · `}
            {p.name}
          </b>
          {c[type].note && <p className="entry-note">{c[type].note}</p>}
          <Submission
            entry={c}
            registration={t}
            submitter={p.id}
            type={type}
            done={(result) => {
              setSent(result)
              window.scrollTo(0, 0)
            }}
            cancel={() => start(undefined)}
          />
        </Card>
      ) : (
        <>
          <Card>
            {c.registrations.length ? (
              <Form className="identity" layout="vertical">
                <Form.Item label={c.solo ? '我的姓名' : '我的队伍'}>
                  <Select
                    aria-label={c.solo ? '我的姓名' : '我的队伍'}
                    showSearch
                    optionFilterProp="label"
                    placeholder={c.solo ? '请选择姓名' : '请选择队伍'}
                    options={named(registrationLabels(c.registrations))}
                    value={registrationId}
                    onChange={(v) => {
                      chooseRegistration(v)
                      choose(undefined)
                    }}
                  />
                </Form.Item>
                {!c.solo && (
                  <Form.Item label="我的姓名">
                    <Select
                      aria-label="我的姓名"
                      disabled={!t}
                      placeholder="请选择姓名"
                      options={named(t?.kind === 'team' ? t.people : [])}
                      value={person}
                      onChange={choose}
                    />
                  </Form.Item>
                )}
              </Form>
            ) : (
              <p>{c.solo ? '当前没有开放的参赛人' : '当前没有开放的队伍'}</p>
            )}
            {types.map((k) => (
              <button
                className="collect-option"
                key={k}
                disabled={!p || state(c[k]) !== '收集中'}
                onClick={() => start(k)}
              >
                {k === 'expenses' ? <FileTextOutlined /> : <TrophyOutlined />}
                <span>
                  {t && p && readDraft(entryDraft(c.slug, t.id, p.id, k)) ? '继续填写' : '提交'}
                  {titles[k]}
                  <small>
                    {state(c[k])} {c[k].deadline && ` · ${c[k].deadline.replace('T', ' ')} 截止`}
                  </small>
                </span>
                <ArrowRightOutlined />
              </button>
            ))}
          </Card>
          {c.history.map((r) => (
            <Link className="receipt-link" key={r} to={`/receipts/${r}`}>
              本机提交记录 · 回执 #{r} →
            </Link>
          ))}
        </>
      )}
    </>
  )
}
function Receipt() {
  const { token, id } = useParams(),
    [selected, select] = useState<PublicItem>()
  const {
    data: r,
    error,
    refetch,
    isFetching,
    isPaused,
  } = useQuery({
    queryKey: ['receipt', token || id],
    queryFn: async () => {
      const key = token ? (await api<{ id: string }>('public/receipts/open', { token })).id : id
      return api<History>(`public/receipts/${key}`)
    },
  })
  if (invalidLink(error))
    return <Result title="回执已失效或本机未保存" subTitle="请联系管理员核实并重发私密回执。" />
  if (!r && (error || isPaused)) return <RetryLoading retry={refetch} loading={isFetching} />
  if (!r) return <PageLoading />
  return (
    <>
      <div className="entry-heading">
        <Link to={`/s/${r.slug}`}>‹ 返回比赛</Link>
        <h1>{r.name}</h1>
        {[r.team, r.person].filter(Boolean).join(' · ')}　私密回执 #{r.id}
      </div>
      {error && (
        <Alert
          type="warning"
          message="暂时无法更新回执"
          action={
            <Button loading={isFetching} onClick={() => refetch()}>
              重试
            </Button>
          }
        />
      )}
      {selected ? (
        <Card>
          <Submission
            entry={{ slug: r.slug, categories: [], prizes: [] }}
            submitter={null}
            type={selected.type}
            supplement={{ receipt: r.id, item: selected }}
            cancel={() => select(undefined)}
            done={() => {
              message.success('补件已提交')
              select(undefined)
            }}
          />
        </Card>
      ) : (
        r.items.map((v) => (
          <Card key={v.id} title={`#${v.id} · ${v.category}`} extra={<State value={v.status} />}>
            <b>
              {v.owner}　{v.type === 'expenses' && `申报 ${yuan(v.cents)}`}
            </b>
            {v.approved !== null && <p>核定 {yuan(v.approved)}</p>}
            <small>{v.created.replace('T', ' ')}</small>
            <p>{v.note}</p>
            {v.files.map((f) => (
              <div className="row" key={f.id}>
                {f.kind} <FilePreview file={f} />
              </div>
            ))}
            {v.additions.map((a, i) => (
              <p key={i}>
                补件 · {a.time.replace('T', ' ')} {a.note}
              </p>
            ))}
            {v.reason && <Alert message={v.reason} type="warning" />}
            {v.status === '需补件' && (
              <Button type="primary" block onClick={() => select(v)}>
                {readDraft(supplementDraft(r.id, v)) ? '继续补件' : '追加补件'}
              </Button>
            )}
          </Card>
        ))
      )}
    </>
  )
}
export default function Collection({ receipt = false }: { receipt?: boolean }) {
  const { slug, token, id } = useParams()
  return (
    <main className="public-page">
      <header className="masthead">
        <Brand label={receipt ? '私密回执' : '材料收集'} />
        <ThemeButton />
      </header>
      <div className="frame">{receipt ? <Receipt key={token || id} /> : <PublicEntry key={slug} />}</div>
    </main>
  )
}
