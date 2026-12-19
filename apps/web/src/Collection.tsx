import { useEffect, useImperativeHandle, useRef, useState, type Ref } from 'react'
import { Link, useParams } from 'react-router-dom'
import { queryOptions, useQueries, useQuery } from '@tanstack/react-query'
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
  PlusOutlined,
} from '@ant-design/icons'
import {
  state,
  types,
  titles,
  yuan,
  cents,
  compareAmounts,
  expenseCategories,
  expenseCategory,
  materialLabel,
  registrationLabels,
  type Entry,
  type NamedPerson,
  type PublicRegistration,
  type History,
  type Kind,
  type MaterialCheck,
  type PublicItem,
} from '@club/shared'
import { api, post, report, batchId } from './api'
import { DateInput, Field, PageLoading, State, options, named, useLeaveWarning } from './ui'
import { FilePreview } from './FilePreview'
import { MaterialPicker, materialKinds } from './MaterialPicker'
import { Brand, ThemeButton } from './appearance'
import { wholeTeam, ownerFields, ownerOptions } from './ownership'
import { entryDraft, readDraft, storeDraft, supplementDraft, type SubmissionGroup } from './submissionDraft'
import './collection.css'

export const receiptLink = (token: string) => `${location.origin}/r/${token}`
type Submitted = { id: string; ids?: string[]; receipt: string; token?: string }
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
  const teamDeleted = registration?.kind === 'team' && registration.teamDeleted
  const defaultOwner = personal ?? (!award && submitter ? submitter : teamDeleted ? undefined : wholeTeam)
  const chooseOwner = !personal || (award && !!admin?.teachers.length)
  const [form] = Form.useForm()
  const [draft] = useState(() => (key ? readDraft(key) : undefined))
  const [started] = useState(() => draft?.started ?? Date.now())
  const categories = expenseCategories(entry.categories)
  const canAdd = !award && !supplement
  const requestedItinerary = supplement?.item.reason.includes('行程单')
  function newGroup(): SubmissionGroup {
    return { batch: batchId(), files: [], values: { owner: defaultOwner } }
  }
  const [groups, setGroups] = useState<SubmissionGroup[]>(() =>
    (draft?.groups ?? [newGroup()]).map((group) => {
      const values: SubmissionGroup['values'] = { owner: defaultOwner, ...group.values }
      if (personal) values.owner = personal
      if (teamDeleted && values.owner === wholeTeam) values.owner = undefined
      if (
        values.owner &&
        values.owner !== wholeTeam &&
        registration?.kind === 'team' &&
        !registration.people.some((p) => p.id === values.owner)
      )
        values.owner = undefined
      if (!award && values.category) values.category = expenseCategory(values.category)
      const choices = award ? [...entry.prizes, '__other'] : categories
      if (values.category && !choices.includes(values.category)) values.category = undefined
      return { ...group, values }
    }),
  )
  const [stored, setStored] = useState(!!draft),
    [uploading, upload] = useState(false),
    [failed, setFailed] = useState<string[]>([]),
    [saving, save] = useState(false),
    [attempted, setAttempted] = useState<string[]>([]),
    [retrying, setRetrying] = useState<string>()
  const root = useRef<HTMLDivElement>(null)
  const busy = uploading || saving
  const errors = failed.length > 0
  const endpoint = supplement
    ? `public/receipts/${supplement.receipt}`
    : admin
      ? `admin/contests/${admin.contest}`
      : `public/s/${entry.slug}`
  // A stable batch identifies the form fields, staged uploads and recognition results
  // even when an earlier expense is removed.
  const items = groups.map(({ batch, files, values }) => {
    const category = supplement?.item.category ?? values.category
    const kinds = materialKinds(award, category, requestedItinerary)
    const missing = supplement ? [] : kinds.filter((kind) => !files.some((f) => f.kind === kind))
    // Keep a taxi itinerary in the draft if the user switches categories and comes back.
    const activeFiles = files.filter((file) => kinds.includes(file.kind))
    const context = supplement
      ? { item: supplement.item.id, version: supplement.item.version }
      : {
          registration: registration.id,
          submitter,
          owner: personal ?? (values.owner === wholeTeam ? null : (values.owner ?? null)),
          category,
        }
    const checkInput = { batch, files: activeFiles.filter((f) => f.kind !== '行程单'), ...context }
    return {
      batch,
      category,
      files,
      values,
      activeFiles,
      missing,
      checkInput,
      emptySupplement: !!supplement && !activeFiles.length && !values.note?.trim(),
      checkEnabled: !award && !admin && !!checkInput.files.length && (!teamDeleted || !!values.owner),
    }
  })
  const recognition = useQueries({
    queries: items.map(({ checkEnabled, checkInput }) =>
      queryOptions({
        queryKey: ['upload-check', endpoint, checkInput],
        enabled: checkEnabled && !saving,
        queryFn: () => api<MaterialCheck[]>(endpoint + '/check', checkInput),
        staleTime: Infinity,
        refetchInterval: (query) =>
          !query.state.error && query.state.data?.some((file) => file.pending) ? 1000 : false,
        gcTime: 0,
      }),
    ),
  })
  function checking(index: number) {
    const { data } = recognition[index]
    return retrying === items[index].batch || !data || data.some((file) => file.pending)
  }
  const checkBlocked = items.some(
    ({ checkEnabled }, index) =>
      checkEnabled && (checking(index) || !!recognition[index].error || recognition[index].isPaused),
  )
  async function retryRecognition(index: number) {
    const { batch, checkInput } = items[index]
    setRetrying(batch)
    try {
      await api(endpoint + '/check', { ...checkInput, retry: true })
      await recognition[index].refetch()
    } catch (error) {
      report(error)
    } finally {
      setRetrying(undefined)
    }
  }
  const dirty =
    groups.length > 1 ||
    groups.some(
      ({ files, values }) =>
        files.length ||
        values.amount ||
        values.awardDate ||
        values.note ||
        values.category ||
        (values.owner != null && values.owner !== defaultOwner),
    )
  useEffect(() => {
    if (key) setStored(storeDraft(key, dirty ? { started, groups } : undefined))
  }, [key, dirty, started, groups])
  function addGroup() {
    const group = newGroup()
    form.setFieldValue([group.batch], group.values)
    setGroups((current) => [...current, group])
    requestAnimationFrame(() => root.current?.lastElementChild?.scrollIntoView({ block: 'start' }))
  }
  function removeGroup(batch: string) {
    setGroups((current) => current.filter((group) => group.batch !== batch))
    setFailed((current) => current.filter((id) => id !== batch))
  }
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
  function markAttempted() {
    setAttempted(groups.map((group) => group.batch))
  }
  async function submit(
    values: Record<
      string,
      {
        owner: string
        amount: string
        note?: string
        category: string
        custom?: string
        awardDate?: string
      }
    >,
  ) {
    if (busy || errors || checkBlocked) return
    const incomplete = items.findIndex(({ missing, emptySupplement }) => missing.length || emptySupplement)
    if (incomplete >= 0) {
      markAttempted()
      root.current?.children[incomplete].querySelector('.picker')?.scrollIntoView({ block: 'center' })
      return
    }
    save(true)
    try {
      const attachments = items.map(({ batch, activeFiles, values }, index) => ({
        files: activeFiles,
        batch,
        note: values.note || '',
        reported: !!recognition[index].data?.length && !!values.reported,
      }))
      if (supplement) {
        finish(
          await post<Submitted>(endpoint + '/supplement', {
            ...attachments[0],
            item: supplement.item.id,
            version: supplement.item.version,
          }),
        )
        return
      }
      const requests = attachments.map((base) => {
        const fields = values[base.batch]
        return {
          ...base,
          registration: registration.id,
          submitter,
          ...ownerFields(chooseOwner ? fields.owner : personal!),
          cents: award ? 0 : cents(fields.amount),
          category: fields.category === '__other' ? fields.custom : fields.category,
          awardDate: fields.awardDate,
        }
      })
      const input = requests.length > 1 ? { groups: requests } : requests[0]
      const send = () => post<Submitted>(`${endpoint}/${type}`, input)
      // Serialize the first receipt cookie across tabs for the same submitter.
      const submitted =
        !admin && navigator.locks
          ? await navigator.locks.request(`collection/${registration.id}/${submitter}`, send)
          : await send()
      finish(submitted)
    } catch (e) {
      report(e)
      // A lost response may follow a successful commit. Keep each batch for an idempotent retry.
      if (e instanceof Error && 'status' in e && (e.status === 400 || e.status === 409))
        items.forEach(({ checkEnabled }, index) => {
          if (checkEnabled) void recognition[index].refetch()
        })
    } finally {
      save(false)
    }
  }
  function renderGroup(item: (typeof items)[number], index: number) {
    const { batch, category, values, files, activeFiles, checkEnabled, missing, emptySupplement } = item
    const query = recognition[index]
    const checks = query.data ?? []
    const { totals, issues } = compareAmounts(checks, supplement?.item.cents ?? enteredAmount(values.amount))
    const flagged = issues.length > 0 || checks.some((file) => file.issues.length)
    const needsNote = flagged || (checks.length > 0 && !!values.reported)
    const showMissing = attempted.includes(batch)
    return (
      <div key={batch} className={canAdd ? 'expense-group' : undefined}>
        {canAdd && (
          <div className="expense-heading">
            <h3>第 {index + 1} 份</h3>
            {items.length > 1 && (
              <Popconfirm
                title={`移除第 ${index + 1} 份报销材料？`}
                okText="确认移除"
                cancelText="取消"
                okButtonProps={{ danger: true }}
                onConfirm={() => removeGroup(batch)}
              >
                <Button type="link" danger size="small" disabled={busy}>
                  移除本份
                </Button>
              </Popconfirm>
            )}
          </div>
        )}
        {supplement ? (
          <>
            <div className="supplement-item">
              <b>
                #{supplement.item.id}　{supplement.item.category}
              </b>
              <State value={supplement.item.status} />
            </div>
            <Alert type="warning" message="管理员留言" description={supplement.item.reason} />
          </>
        ) : (
          <>
            {award ? (
              <>
                {chooseOwner && (
                  <Field name={[batch, 'owner']} need label="获奖对象">
                    <Select options={ownerOptions(registration, award, submitter, admin?.teachers)} />
                  </Field>
                )}
                <Field name={[batch, 'category']} label="获得奖项" need>
                  <Select
                    placeholder="选择奖项"
                    options={[...options(entry.prizes), { value: '__other', label: '其他奖项' }]}
                  />
                </Field>
                <Form.Item noStyle shouldUpdate>
                  {({ getFieldValue }) =>
                    getFieldValue([batch, 'category']) === '__other' && (
                      <Field name={[batch, 'custom']} label="奖项原文" need />
                    )
                  }
                </Form.Item>
                <Field name={[batch, 'awardDate']} label="获奖时间（选填）">
                  <DateInput />
                </Field>
              </>
            ) : (
              <div className="profile-fields">
                <Field name={[batch, 'category']} label="费用类别" need>
                  <Select placeholder="选择类别" options={options(categories)} disabled={busy} />
                </Field>
                {chooseOwner && (
                  <Field name={[batch, 'owner']} need label="费用归属">
                    <Select options={ownerOptions(registration, award, submitter, admin?.teachers)} />
                  </Field>
                )}
                <Form.Item
                  className={chooseOwner ? 'claim-amount' : ''}
                  name={[batch, 'amount']}
                  label="申报金额（元）"
                  required
                  validateTrigger="onBlur"
                  rules={[{ validator: validateAmount }]}
                >
                  <Input inputMode="decimal" prefix="¥" placeholder="本份合计" />
                </Form.Item>
              </div>
            )}
          </>
        )}
        <div className="picker">
          <MaterialPicker
            endpoint={endpoint}
            batch={batch}
            award={award}
            category={category}
            allowItinerary={requestedItinerary}
            missing={showMissing ? missing : []}
            checks={checks}
            files={files}
            change={(update) =>
              setGroups((current) =>
                current.map((group) =>
                  group.batch === batch
                    ? { ...group, files: typeof update === 'function' ? update(group.files) : update }
                    : group,
                ),
              )
            }
            disabled={busy}
            onFailure={(hasError) =>
              setFailed((current) => {
                if (current.includes(batch) === hasError) return current
                return hasError ? [...current, batch] : current.filter((id) => id !== batch)
              })
            }
            onBusy={upload}
          />
          {showMissing && emptySupplement && (
            <p role="alert" className="danger">
              请上传补充文件或填写说明
            </p>
          )}
        </div>
        <p className="muted file-guide">
          {supplement ? '请按要求补充附件或填写说明。' : canAdd && '每项至少上传一份。'}
          支持 PDF、JPG 或 PNG，单个文件上限 20 MB。
          {activeFiles.length < files.length && '已上传的行程单仅随打车费提交。'}
        </p>
        {checkEnabled && (
          <div className="upload-check" aria-live="polite">
            {query.error || query.isPaused ? (
              <div role="alert">
                {query.error?.message || '网络连接中断，请重新核对材料。'}
                <Button type="link" onClick={() => query.refetch()}>
                  重新核对
                </Button>
              </div>
            ) : checking(index) ? (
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
                  <Button size="small" disabled={!!retrying || busy} onClick={() => retryRecognition(index)}>
                    重试识别
                  </Button>
                )}
                {flagged ? (
                  <span>请核对标记的材料。原件和申报无误时，填写补充说明后提交。</span>
                ) : (
                  checks.length > 0 && (
                    <Form.Item name={[batch, 'reported']} valuePropName="checked" noStyle>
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
          name={[batch, 'note']}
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
      </div>
    )
  }
  return (
    <Form
      className="submission"
      layout="vertical"
      requiredMark={false}
      form={form}
      initialValues={Object.fromEntries(groups.map((group) => [group.batch, group.values]))}
      onValuesChange={(changes) =>
        setGroups((current) =>
          current.map((group) =>
            changes[group.batch] ? { ...group, values: { ...group.values, ...changes[group.batch] } } : group,
          ),
        )
      }
      disabled={saving}
      scrollToFirstError={{ focus: true, block: 'center' }}
      onFinishFailed={markAttempted}
      onFinish={submit}
    >
      <div className="submission-heading">
        {admin ? (
          <h2>{titles[type]}</h2>
        ) : (
          <Button type="text" aria-label="返回" disabled={busy} onClick={requestCancel}>
            返回 ‹
          </Button>
        )}
        {key && dirty && (
          <Popconfirm
            title="清空本次草稿并返回？"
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
      {teamDeleted && <p className="muted">该队伍已删除，本场仍可提交个人材料。</p>}
      <div ref={root}>{items.map(renderGroup)}</div>
      {canAdd && (
        <div className="expense-controls">
          <Button icon={<PlusOutlined aria-hidden />} disabled={busy} onClick={addGroup}>
            再添加一份
          </Button>
          <span aria-live="polite">
            共 {items.length} 份，合计{' '}
            <b>{yuan(items.reduce((sum, { values }) => sum + (enteredAmount(values.amount) || 0), 0))}</b>
          </span>
        </div>
      )}
      {!supplement && !admin && <p className="muted">提交后仅可查看，修改请联系管理员。</p>}
      {key && dirty && (
        <p className={stored ? 'muted' : 'danger'} role="status">
          {stored ? '草稿已暂存，本标签页内最多保留 24 小时。' : '草稿暂存失败，请在本页完成提交。'}
        </p>
      )}
      {supplement && <p className="muted">附件将追加至原材料组，之前的提交记录会保留。</p>}
      <div className="submit-bar">
        {admin && (
          <Button disabled={busy} onClick={requestCancel}>
            返回
          </Button>
        )}
        <Button
          type="primary"
          htmlType="submit"
          disabled={uploading || errors || checkBlocked}
          loading={saving}
        >
          {supplement ? '提交补件' : '确认提交'} <ArrowRightOutlined aria-hidden />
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
      {!sent && !type && (
        <div className="entry-heading">
          <div>
            {[c.start?.slice(0, 4), c.solo ? '个人赛' : '团体赛', c.location].filter(Boolean).join('　/　')}
          </div>
          <h1>{c.name}</h1>
        </div>
      )}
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
            <b>{c.name}</b>
            <p>
              {sent.ids && sent.ids.length > 1
                ? `已提交 ${sent.ids.length} 份报销材料，等待核对。`
                : `材料 #${sent.id} 已进入核对队列`}
            </p>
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
          <h1 className="entry-title">{titles[type]}</h1>
          <b className="submitter">
            {c.name}　/　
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
                className={`collect-option${state(c[k]) === '收集中' ? ' collecting' : ''}`}
                key={k}
                disabled={!p || state(c[k]) !== '收集中'}
                onClick={() => {
                  start(k)
                  window.scrollTo(0, 0)
                }}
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
            <p className="identity-hint">请核对{c.solo ? '' : '队伍和'}姓名，提交后如需修改请联系管理员。</p>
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
      <div className="receipt-heading">
        <Link to={`/s/${r.slug}`}>‹ 返回比赛</Link>
        <h1>{selected ? '补交材料' : r.name}</h1>
        {selected && <div>{r.name}</div>}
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
                {materialLabel(f.kind)} <FilePreview file={f} />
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
