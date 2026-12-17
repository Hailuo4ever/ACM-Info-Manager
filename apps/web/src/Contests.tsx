import { useState } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import {
  Button,
  Alert,
  Card,
  Form,
  Input,
  Select,
  Space,
  Tabs,
  Typography,
  QRCode,
  Modal,
  message,
  Popconfirm,
} from 'antd'
import {
  CalendarOutlined,
  DeleteOutlined,
  EnvironmentOutlined,
  DownloadOutlined,
  PaperClipOutlined,
} from '@ant-design/icons'
import {
  expenseSummary,
  total,
  types,
  titles,
  yuan,
  type Contest,
  type LineupData,
  type FinanceData,
  type ContestDetails,
  type ContestDeletion,
  type ReceiptSummary,
  type Attachment,
} from '@club/shared'
import { api, client, post, perform, batchId, report } from './api'
import { FilePreview } from './FilePreview'
import { Lineup } from './Lineup'
import { ContestTags } from './ContestTags'
import { size } from './Storage'
import { AdminData, Heading } from './admin-ui'
import { useViewTransition, ViewReady } from './ViewTransition'
import { DateInput, Field, named, options, State } from './ui'
import { ReviewList } from './Review'
import { receiptLink } from './Collection'
import { ContestForm, Overview, status } from './ContestIndex'
const endpoint = (c: Contest) => `admin/contests/${c.id}`
const link = (c: Contest) => `${location.origin}/s/${c.slug}`
function CollectionSettings({ c, list }: { c: Contest; list: ReceiptSummary[] }) {
  type Settings = Pick<Contest, 'slug' | 'expenses' | 'awards'>
  const latest = { slug: c.slug, expenses: c.expenses, awards: c.awards }
  const [previous, setPrevious] = useState<Settings>(latest)
  const stale = JSON.stringify(previous) !== JSON.stringify(latest)
  const [form] = Form.useForm()
  return (
    <div className="stack">
      <Card title="比赛收集链接" className="collection-settings">
        <Form
          layout="vertical"
          form={form}
          initialValues={previous}
          onFinish={(values) =>
            perform(async () => {
              const { settings } = await post<{ settings: Settings }>(endpoint(c) + '/collection', {
                ...values,
                previous,
              })
              setPrevious(settings)
            })
          }
        >
          <div className="share-entry">
            <QRCode value={link(c)} size={146} color="#191917" bgColor="#fff" />
            <div>
              <div className="share-link">
                <Typography.Text copyable>{link(c)}</Typography.Text>
                <a href={link(c)} target="_blank" rel="noreferrer">
                  打开收集页
                </a>
              </div>
              <Field name="slug" label="短地址 · 修改后旧地址永久停用" need>
                <Input
                  addonBefore="/s/"
                  addonAfter={
                    <Button
                      type="link"
                      size="small"
                      onClick={() => form.setFieldValue('slug', batchId().slice(0, 13))}
                    >
                      随机生成
                    </Button>
                  }
                />
              </Field>
            </div>
          </div>
          <div className="profile-fields collection-gates">
            {types.map((k) => (
              <section key={k}>
                <h3>{titles[k]}</h3>
                <Field name={[k, 'mode']} label="收集状态">
                  <Select options={options(['开放', '关闭'])} />
                </Field>
                <Field label="截止时间（北京时间）" name={[k, 'deadline']}>
                  <DateInput withTime />
                </Field>
                <Field label={c.solo ? '参赛人端说明' : '队员端说明'} name={[k, 'note']}>
                  <Input.TextArea rows={3} />
                </Field>
              </section>
            ))}
          </div>
          {stale && (
            <Alert
              type="warning"
              message="收集设置已更新，请载入最新设置后再编辑。"
              action={
                <Button
                  onClick={() => {
                    form.setFieldsValue(latest)
                    setPrevious(latest)
                  }}
                >
                  重新载入
                </Button>
              }
            />
          )}
          <Button htmlType="submit" type="primary" disabled={stale}>
            保存入口设置
          </Button>
        </Form>
      </Card>
      <Card title="私密回执">
        {!list.length && <span className="muted">首次交件后生成回执</span>}
        {list.map((r) => (
          <div className="row" key={r.id}>
            <div>
              #{r.id} · {[r.team, r.submitter].filter(Boolean).join(' · ')}
              <small>{r.created.replace('T', ' ')}</small>
            </div>
            <Button
              onClick={() =>
                Modal.confirm({
                  title: '已核实提交人身份？',
                  content: '重发后已有回执和旧设备访问权限将失效。',
                  onOk: async () => {
                    const data = await post<{ token: string }>(`admin/receipts/${r.id}/reissue`, {})
                    Modal.info({
                      title: '仅发给本人',
                      content: (
                        <Typography.Paragraph copyable>{receiptLink(data.token)}</Typography.Paragraph>
                      ),
                    })
                  },
                })
              }
            >
              重发回执
            </Button>
          </div>
        ))}
      </Card>
    </div>
  )
}
function Exports({ c, registrations, items }: { c: Contest } & FinanceData) {
  const navigate = useNavigate()
  const [registration, choose] = useState<string>(),
    [category, filter] = useState<string>()
  const url = (key: string, format = 'zip') =>
    `/api/${endpoint(c)}/exports/${key}?${new URLSearchParams({ format, registration: registration ? String(registration) : '', category: key === 'expenses' ? category || '' : '' })}`
  const list = items.filter(
    (v) =>
      v.type === 'expenses' &&
      v.status === '已确认' &&
      (!registration || registration === v.registration) &&
      (!category || v.category === category),
  )
  return (
    <div className="stack">
      <Card title="已核定报销">
        <Space wrap>
          <Select
            placeholder={c.solo ? '全部参赛人' : '全部队伍'}
            allowClear
            options={named(registrations)}
            onChange={choose}
          />
          <Select placeholder="全部类别" allowClear options={options(c.categories)} onChange={filter} />
          <Button href={url('expenses', 'xlsx')}>报销汇总 Excel</Button>
          <Button type="primary" href={url('expenses')}>
            打包财务原件
          </Button>
        </Space>
        <h2>{yuan(total(list))}</h2>
        {list.length ? (
          <div className="expense-groups">
            {expenseSummary(list, c.solo).map(({ title, rows }) => (
              <Card size="small" key={title} title={'按' + title}>
                {rows.map((group) => (
                  <div className="row" key={group.id}>
                    <span>{group.label}</span>
                    <b>{yuan(group.cents)}</b>
                  </div>
                ))}
              </Card>
            ))}
          </div>
        ) : (
          <span className="muted">当前范围内没有已确认的报销材料</span>
        )}
      </Card>
      <Card title="获奖与名单">
        <Space wrap>
          <Button type="primary" onClick={() => navigate(`/contests/statistics?contest=${c.id}`)}>
            获奖统计
          </Button>
          <Button href={url('awards', 'xlsx')}>获奖台账</Button>
          <Button href={url('awards')}>打包证书原件</Button>
          <Button href={url('roster')}>全场参赛名单</Button>
        </Space>
      </Card>
    </div>
  )
}
function ContestDocuments({ c, list }: { c: Contest; list: Attachment[] }) {
  const [busy, setBusy] = useState(false)
  const [failures, setFailures] = useState<string[]>([])
  const route = `${endpoint(c)}/documents`
  async function upload(files: File[]) {
    if (busy || !files.length) return
    setBusy(true)
    setFailures([])
    const errors: string[] = []
    const batch = batchId()
    try {
      for (const file of files) {
        const body = new FormData()
        body.append('file', file)
        try {
          if (file.size > 20 * 1024 * 1024) throw Error('单份文件上限 20 MB')
          await api(`${route}?batch=${batch}`, body)
        } catch (error) {
          errors.push(`${file.name} · ${error instanceof Error ? error.message : '上传失败'}`)
        }
      }
      await client.invalidateQueries({ queryKey: ['admin', `contests/${c.id}`] })
    } finally {
      setFailures(errors)
      setBusy(false)
    }
  }
  return (
    <section className="contest-documents">
      <header>
        <div>
          <h3>比赛附件</h3>
          <small>邀请函、通知等，支持 PDF、图片、Word 和 Excel，单份上限 20 MB。</small>
        </div>
        <label className="add-document">
          <PaperClipOutlined /> {busy ? '上传中…' : '添加附件'}
          <input
            type="file"
            aria-label="上传比赛附件"
            multiple
            disabled={busy}
            accept=".pdf,.png,.jpg,.jpeg,.docx,.xlsx"
            onChange={(e) => {
              void upload(Array.from(e.target.files || []))
              e.target.value = ''
            }}
          />
        </label>
      </header>
      {failures.map((error, i) => (
        <p key={i} className="danger" role="alert">
          {error}
        </p>
      ))}
      {list.map((file) => {
        const download = `/api/admin/files/${file.id}?download=1`
        return (
          <div className="contest-document" key={file.id}>
            {/\.(docx|xlsx)$/i.test(file.name) ? (
              <a href={download}>
                <PaperClipOutlined /> {file.name}
              </a>
            ) : (
              <FilePreview file={file} admin />
            )}
            <Button
              type="text"
              href={download}
              aria-label={`下载${file.name}`}
              title="下载"
              icon={<DownloadOutlined />}
            />
            <Popconfirm
              title={`移除附件「${file.name}」？`}
              okText="移除"
              cancelText="取消"
              onConfirm={() => perform(() => post(`${route}/${file.id}/remove`))}
            >
              <Button
                type="text"
                danger
                aria-label={`移除${file.name}`}
                title="移除"
                icon={<DeleteOutlined />}
              />
            </Popconfirm>
          </div>
        )
      })}
    </section>
  )
}

function DeleteContest({ c }: { c: Contest }) {
  const [preview, setPreview] = useState<ContestDeletion>()
  const [busy, setBusy] = useState(false)
  const navigate = useNavigate()
  const route = endpoint(c) + '/delete'
  async function showPreview() {
    if (busy || preview) return
    setBusy(true)
    try {
      setPreview(await api<ContestDeletion>(route))
    } catch (error) {
      report(error)
    } finally {
      setBusy(false)
    }
  }
  async function confirm() {
    if (busy || !preview) return
    setBusy(true)
    try {
      const { pending } = await api<{ pending: number }>(route, { token: preview.token })
      navigate('/contests', { replace: true })
      await client.invalidateQueries({ queryKey: ['admin', 'contests'] })
      if (pending) message.warning(`比赛已删除，${pending} 个占用中的文件将在服务重启时继续清理`)
      else message.success('比赛及相关文件已删除')
    } catch (error) {
      setPreview(undefined)
      report(error)
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Button aria-label="删除比赛" danger loading={busy && !preview && { delay: 200 }} onClick={showPreview}>
        删除比赛
      </Button>
      <Modal
        title={`删除比赛「${c.name}」？`}
        open={!!preview}
        okText="永久删除比赛及文件"
        cancelText="取消"
        okButtonProps={{ danger: true }}
        confirmLoading={busy}
        cancelButtonProps={{ autoFocus: true }}
        onCancel={() => {
          if (!busy) setPreview(undefined)
        }}
        onOk={confirm}
      >
        {preview && (
          <>
            <p>比赛编号　{c.id}</p>
            <p>
              将删除 {preview.registrations} 条参赛记录、{preview.submissions} 组材料、{preview.receipts}{' '}
              张回执和相关审核历史。
            </p>
            <p>
              同时清理本场比赛的附件、提交原件和临时上传，共{' '}
              <strong>
                {preview.files} 个文件（{size(preview.bytes)}）
              </strong>
              。
            </p>
            <Alert type="warning" showIcon message="收集链接和私密回执将失效。此操作无法撤销。" />
          </>
        )}
      </Modal>
    </>
  )
}
export function ContestPage() {
  const { id } = useParams()
  return (
    <AdminData<ContestDetails> path={`contests/${id}`} interval={30000}>
      {(data) => <ContestTabs key={data.contest.id} {...data} />}
    </AdminData>
  )
}
function ContestTabs({ contest: c, counts, documents, organizers, canDelete }: ContestDetails) {
  const [params, setParams] = useSearchParams()
  const tabs = ['overview', 'registrations', 'link', ...types, 'export']
  const requested = params.get('tab') || ''
  const tab = tabs.includes(requested) ? requested : 'overview'
  const { previous, layer } = useViewTransition(tab)
  const backwards = previous && tabs.indexOf(previous.key) > tabs.indexOf(tab)
  const base = `contests/${c.id}`
  return (
    <>
      <div className="contest-path">
        <Link to="/contests">‹ 比赛管理</Link>
        <State value={status(c)} />
      </div>
      <Heading title={c.name}>
        <ContestForm item={c} organizers={organizers} registered={!!counts.registrations} />
        {canDelete && <DeleteContest c={c} />}
      </Heading>
      <Tabs
        destroyOnHidden
        className={backwards ? 'contest-tabs backwards' : 'contest-tabs'}
        activeKey={tab}
        onChange={(key) => setParams(key === 'overview' ? {} : { tab: key })}
        items={[
          {
            key: 'overview',
            label: '比赛概览',
            children: (
              <section className="contest-info">
                <div className="contest-facts">
                  <span>比赛编号　{c.id}</span>
                  {c.start && (
                    <span>
                      <CalendarOutlined aria-hidden />
                      {c.start}
                      {c.end && ` 至 ${c.end}`}
                    </span>
                  )}
                  {c.location && (
                    <span>
                      <EnvironmentOutlined aria-hidden />
                      {c.location}
                    </span>
                  )}
                  {c.level && <span>{c.level}</span>}
                  <ContestTags tags={c.tags} />
                  {c.organizer && <span>主办单位　{c.organizer}</span>}
                  <span>
                    {c.solo
                      ? `个人赛 · ${counts.members} 名参赛人`
                      : `团体赛 · ${counts.registrations} 支队伍 · ${counts.members} 名队员`}
                  </span>
                </div>
                <Overview c={c} counts={counts} />
                <div className="contest-amount">
                  已核定报销<strong>{yuan(counts.approved)}</strong>
                </div>
                {c.note && <p>{c.note}</p>}
                <ContestDocuments c={c} list={documents} />
              </section>
            ),
          },
          {
            key: 'registrations',
            label: '参赛名单',
            children: (
              <AdminData<LineupData> path={base + '/registrations'} interval={30000}>
                {(data) => <Lineup c={c} lineup={data} />}
              </AdminData>
            ),
          },
          {
            key: 'link',
            label: '收集入口',
            children: (
              <AdminData<ReceiptSummary[]> path={base + '/receipts'} interval={30000}>
                {(data) => <CollectionSettings c={c} list={data} />}
              </AdminData>
            ),
          },
          ...types.map((k) => ({
            key: k,
            label: titles[k],
            children: <ReviewList c={c} type={k} />,
          })),
          {
            key: 'export',
            label: '汇总与导出',
            children: (
              <AdminData<FinanceData> path={base + '/summary'} interval={30000}>
                {(data) => <Exports c={c} {...data} />}
              </AdminData>
            ),
          },
        ].map(({ key, label, children }) => ({
          key,
          label,
          forceRender: key === previous?.key,
          children: layer(key, key === 'overview' ? <ViewReady>{children}</ViewReady> : children),
        }))}
      />
    </>
  )
}
