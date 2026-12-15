import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Form, Input, Result, Select, Space, Typography, message } from 'antd'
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
  type Entry,
  type PublicTeam,
  type History,
  type Kind,
  type Material,
  type PublicItem,
} from '@club/shared'
import { api, post, report, batchId } from './api'
import { Field, PageLoading, State, options, named } from './ui'
import { FilePreview } from './FilePreview'
import { MaterialPicker } from './MaterialPicker'
import { Brand, ThemeButton } from './appearance'
import { ownerFields, ownerOptions } from './ownership'
import './collection.css'

export const receiptLink = (token: string) => `${location.origin}/r/${token}`
type Submitted = { id: number; receipt: number; token?: string }
export function Submission({
  entry,
  team,
  submitter,
  type,
  done,
  cancel,
  admin,
  supplement,
}: {
  entry: Pick<Entry, 'slug' | 'categories' | 'prizes'>
  team: PublicTeam
  submitter: number | null
  type: Kind
  done: (data: Submitted) => void
  cancel: () => void
  admin?: { contest: number; teachers: PublicTeam['people'] }
  supplement?: { receipt: number; item: PublicItem }
}) {
  const [batch] = useState(batchId),
    [files, change] = useState<Material[]>([]),
    [uploading, upload] = useState(false),
    [errors, failed] = useState(false),
    [saving, save] = useState(false)
  const award = type === 'awards'
  const endpoint = supplement
    ? `public/receipts/${supplement.receipt}`
    : admin
      ? 'admin'
      : `public/s/${entry.slug}`
  const busy = uploading || saving
  async function submit(values: {
    owner: number
    amount: string
    note?: string
    category: string
    custom?: string
  }) {
    if (busy || errors) return
    save(true)
    try {
      const base = { files, batch, note: values.note || '' }
      if (supplement) {
        if (!files.length && !values.note?.trim()) throw Error('请上传补充文件或填写说明')
        done(
          await post<Submitted>(endpoint + '/supplement', {
            ...base,
            item: supplement.item.id,
            version: supplement.item.version,
          }),
        )
        return
      }
      if (!files.length || (!award && ['发票', '凭证'].some((k) => !files.some((f) => f.kind === k))))
        throw Error(award ? '请上传证书' : '发票和凭证各至少一份')
      const amount = award ? 0 : cents(values.amount)
      if (!award && !amount) throw Error('请输入大于零的金额')
      const input = {
        ...base,
        team: team.id,
        submitter,
        ...ownerFields(values.owner),
        cents: amount,
        category: values.category === '__other' ? values.custom : values.category,
      }
      const submitPath = admin ? `admin/contests/${admin.contest}/${type}` : `${endpoint}/${type}`
      const send = () => post<Submitted>(submitPath, input)
      // Serialize the first receipt cookie across tabs for the same submitter.
      const submitted =
        !admin && navigator.locks
          ? await navigator.locks.request(`collection/${team.id}/${submitter}`, send)
          : await send()
      done(submitted)
    } catch (e) {
      report(e)
    } finally {
      save(false)
    }
  }
  return (
    <Form
      className="submission"
      layout="vertical"
      requiredMark={false}
      initialValues={{ owner: award ? 0 : submitter || 0 }}
      onFinish={submit}
    >
      <h2>{supplement ? '追加补件' : titles[type]}</h2>
      {supplement ? (
        <Alert type="warning" message={supplement.item.reason} showIcon />
      ) : (
        <>
          <Field name="owner" need label={award ? '获奖对象' : '费用归属'}>
            <Select options={ownerOptions(team, award, submitter, admin?.teachers)} />
          </Field>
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
            </>
          ) : (
            <div className="profile-fields">
              <Field name="category" label="费用类别" need>
                <Select placeholder="选择类别" options={options(entry.categories)} />
              </Field>
              <Field name="amount" label="申报金额（元）" need>
                <Input inputMode="decimal" prefix="¥" placeholder="本组合计" />
              </Field>
            </div>
          )}
        </>
      )}
      <MaterialPicker
        endpoint={endpoint}
        batch={batch}
        award={award}
        files={files}
        change={change}
        disabled={busy}
        onFailure={failed}
        onBusy={upload}
      />
      <p className="muted file-guide">
        {!award && !supplement && '每组至少一张发票和一份凭证。'}PDF、JPG 或 PNG，单份上限 20 MB。
      </p>
      <Field name="note" label={supplement ? '补充说明' : '备注（选填）'}>
        <Input.TextArea rows={2} maxLength={500} />
      </Field>
      {!supplement && !admin && <p className="muted">提交后仅可查看，修改请联系管理员。</p>}
      <div className="submit-bar">
        <Button disabled={busy} onClick={cancel}>
          返回
        </Button>
        <Button type="primary" htmlType="submit" disabled={uploading || errors} loading={saving}>
          确认提交 <ArrowRightOutlined aria-hidden />
        </Button>
      </div>
    </Form>
  )
}
function PublicEntry() {
  const { slug } = useParams(),
    [teamId, chooseTeam] = useState<number>(),
    [person, choose] = useState<number>(),
    [type, start] = useState<Kind>(),
    [sent, setSent] = useState<Submitted>()
  const { data: c, error } = useQuery({
    queryKey: ['entry', slug],
    queryFn: () => api<Entry>(`public/s/${slug}`),
    refetchInterval: type || sent ? false : 30000,
    refetchOnWindowFocus: !type,
  })
  if (error) return <Result title="收集链接已失效" subTitle="请向管理员获取当前链接。" />
  if (!c) return <PageLoading />
  const t = c.teams.find((t) => t.id === teamId),
    p = t?.people.find((p) => p.id === person)
  return (
    <>
      <div className="entry-heading">
        <h1>{c.name}</h1>
        <div>
          <CalendarOutlined /> {c.start}　{c.location}
        </div>
      </div>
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
            {t.name} · {p.name}
          </b>
          {c[type].note && <p className="entry-note">{c[type].note}</p>}
          <Submission
            entry={c}
            team={t}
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
            {c.teams.length ? (
              <Form className="identity" layout="vertical">
                <Form.Item label="我的队伍">
                  <Select
                    aria-label="我的队伍"
                    showSearch
                    optionFilterProp="label"
                    placeholder="请选择队伍"
                    options={named(c.teams)}
                    value={teamId}
                    onChange={(v) => {
                      chooseTeam(v)
                      choose(undefined)
                    }}
                  />
                </Form.Item>
                <Form.Item label="我的姓名">
                  <Select
                    aria-label="我的姓名"
                    disabled={!t}
                    placeholder="请选择姓名"
                    options={named(t?.people || [])}
                    value={person}
                    onChange={choose}
                  />
                </Form.Item>
              </Form>
            ) : (
              <p>当前没有开放的队伍</p>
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
                  提交{titles[k]}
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
  const { data: r, error } = useQuery({
    queryKey: ['receipt', token || id],
    queryFn: async () => {
      const key = token ? (await api<{ id: number }>('public/receipts/open', { token })).id : id
      return api<History>(`public/receipts/${key}`)
    },
  })
  if (error) return <Result title="回执已失效或本机未保存" subTitle="请联系管理员核实并重发私密回执。" />
  if (!r) return <PageLoading />
  return (
    <>
      <div className="entry-heading">
        <Link to={`/s/${r.slug}`}>‹ 返回比赛</Link>
        <h1>{r.name}</h1>
        {r.team} · {r.person}　私密回执 #{r.id}
      </div>
      {selected ? (
        <Card>
          <Submission
            entry={{ slug: r.slug, categories: [], prizes: [] }}
            team={{ id: 0, name: r.team, people: [] }}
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
            {v.status === '需补件' && r[v.type].mode !== '归档' && (
              <Button type="primary" block onClick={() => select(v)}>
                追加补件
              </Button>
            )}
          </Card>
        ))
      )}
    </>
  )
}
export default function Collection({ receipt = false }: { receipt?: boolean }) {
  return (
    <main className="public-page">
      <header className="masthead">
        <Brand label={receipt ? '私密回执' : '材料收集'} />
        <ThemeButton />
      </header>
      <div className="frame">{receipt ? <Receipt /> : <PublicEntry />}</div>
    </main>
  )
}
