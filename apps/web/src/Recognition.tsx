import { useRef, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Alert, Button, Card, Collapse, Form, Space } from 'antd'
import {
  cents,
  yuan,
  invoiceFields,
  invoiceLabels,
  moneyField,
  type Invoice,
  type InvoiceField,
  type InvoicePreview,
  type Payment,
  type Job,
} from '@club/shared'
import { api, perform, post } from './api'
import { Editor } from './admin-ui'
import { Field, State } from './ui'

export function PaymentDetails({ file }: { file: string }) {
  const preview = useQuery({
    queryKey: ['payment', file],
    queryFn: () => api<{ payment: Payment | null }>(`admin/files/${file}/payment`),
    staleTime: 'static',
  })
  const payment = preview.data?.payment
  if (preview.isFetching) return <small role="status">正在读取支付截图…</small>
  if (preview.isError)
    return (
      <Button type="link" size="small" onClick={() => preview.refetch()}>
        重试识别支付截图
      </Button>
    )
  if (!payment) return null
  return (
    <div className="payment-detail" role="status">
      <span>
        实付 <strong>{yuan(payment.cents)}</strong>
      </span>
      {payment.channel && <span>{payment.channel}</span>}
      {payment.merchant && <span>{payment.merchant}</span>}
      {payment.paidAt && <time>{payment.paidAt}</time>}
    </div>
  )
}

export function estimate(jobs: Job[]) {
  let amount = 0,
    pending = 0,
    count = 0,
    excluded = 0,
    unknown = 0,
    missing = 0
  for (const job of jobs) {
    const bills = job.corrected ?? job.original
    const stale = !job.corrected && ['排队', '识别中', '识别失败'].includes(job.status)
    if (!bills.length || (!job.corrected && job.error && job.status === '部分识别')) missing++
    bills.forEach((bill, index) => {
      if (stale || job.checks[index].excluded || bill.cents === null) {
        excluded++
        if (bill.cents === null) unknown++
        pending += bill.cents ?? 0
      } else {
        count++
        amount += bill.cents
      }
    })
  }
  const notes = []
  if (missing) notes.push(`${missing} 份附件未读全`)
  if (excluded) notes.push(`${excluded} 张待复核`)
  if (unknown) notes.push(`${unknown} 张金额待定`)
  return {
    amount,
    pending: excluded > unknown ? yuan(pending) : '—',
    count,
    partial: !!(missing || excluded || !jobs.length),
    pendingText: notes.join(' · '),
  }
}

type Batch = { queued: number; skipped: number; ids: number[] }
export function BatchRecognition({ contest, jobs }: { contest: number; jobs: Job[] }) {
  const [batch, setBatch] = useState<Batch>()
  const queued = new Set(batch?.ids)
  const current = jobs.filter((job) => queued.has(job.id))
  const pending = current.filter((job) => ['排队', '识别中'].includes(job.status)).length
  const failed = current.filter((job) => job.status === '识别失败').length
  return (
    <div className="batch-recognition">
      <Editor
        title="批量重识别"
        submit="加入队列"
        button={{ disabled: !!pending }}
        onSave={async () => setBatch(await post<Batch>(`admin/contests/${contest}/ocr/retry`))}
      >
        <p>重新识别本场比赛「待核对」和「需补件」的发票附件。已人工修正、排队和识别中的附件会自动跳过。</p>
        <p>识别成功后更新机器结果，失败时保留原值。</p>
      </Editor>
      {batch && (
        <small role="status">
          已入队 {batch.queued} 份 · 跳过 {batch.skipped} 份 · 已结束 {batch.queued - pending}/{batch.queued}
          {failed ? ` · 失败 ${failed} 份` : ''}
        </small>
      )}
    </div>
  )
}

const basic: InvoiceField[] = [
  'type',
  'number',
  'code',
  'date',
  'cents',
  'netCents',
  'taxCents',
  'buyer',
  'buyerTax',
  'seller',
  'sellerTax',
  'summary',
]
const extra = invoiceFields.filter((key) => !basic.includes(key))
type PreviewBill = InvoicePreview['invoices'][number]
type Draft = Partial<Record<InvoiceField, string>> & {
  pages?: number[]
  printedId?: string
  storedId?: string
}
function draft(bill: PreviewBill): Draft {
  return {
    pages: bill.pages,
    printedId: bill.printedId,
    storedId: bill.maskedId,
    ...Object.fromEntries(
      invoiceFields.map((key) => {
        const value = fieldValue(bill, key)
        return [key, typeof value === 'number' ? (value / 100).toFixed(2) : (value ?? '')]
      }),
    ),
  }
}
function corrected(row: Draft) {
  const values = invoiceFields.map((key) => {
    const raw = row[key]?.trim() ?? ''
    // Saving another field must not copy a number read from the original into the database.
    if (key === 'maskedId' && raw === row.printedId) return [key, row.storedId]
    if (!moneyField(key)) return [key, raw]
    if (!raw && key !== 'cents') return [key, null]
    return [key, raw.startsWith('-') ? -cents(raw.slice(1)) : cents(raw)]
  })
  return { ...Object.fromEntries(values), pages: row.pages ?? [1], source: '人工', uncertain: false }
}

function EditFields({ index, fields }: { index: number; fields: InvoiceField[] }) {
  return (
    <div className="fields">
      {fields.map((key) => (
        <Field
          key={key}
          name={[index, key]}
          need={key === 'cents'}
          label={invoiceLabels[key] + (moneyField(key) ? '（元）' : '')}
        />
      ))}
    </div>
  )
}

function Correction({ job, bills }: { job: Job; bills: PreviewBill[] }) {
  const previous = useRef(job.corrected)
  return (
    <Editor<{ rows: Draft[] }>
      width={820}
      title="修正识别"
      onOpen={() => {
        previous.current = job.corrected
      }}
      initial={{ rows: bills.length ? bills.map(draft) : [{}] }}
      onSave={({ rows }) =>
        post(`admin/ocr/${job.id}`, { previous: previous.current, corrected: rows.map(corrected) })
      }
    >
      <Form.List name="rows">
        {(rows, { add, remove }) => (
          <div className="stack">
            {rows.map((f) => (
              <Card
                size="small"
                key={f.key}
                title={`发票 ${f.name + 1}`}
                extra={rows.length > 1 && <Button onClick={() => remove(f.name)}>移除</Button>}
              >
                <EditFields index={f.name} fields={basic} />
                <Collapse
                  items={[
                    {
                      key: 'extra',
                      label: '税率、红字、行程与住宿',
                      forceRender: true,
                      children: <EditFields index={f.name} fields={extra} />,
                    },
                  ]}
                />
              </Card>
            ))}
            <Button onClick={() => add({})}>新增一张票</Button>
          </div>
        )}
      </Form.List>
    </Editor>
  )
}

const format = (value: number | string | null | undefined) =>
  typeof value === 'number' ? yuan(value) : value || '—'
const labels = {
  ...invoiceLabels,
  voucherType: '凭证全称',
  railBusiness: '铁路业务',
  railTicketType: '客票类别',
  departurePinyin: '出发站拼音',
  destinationPinyin: '到达站拼音',
  airConditioning: '空调类型',
  currency: '币种',
} satisfies Partial<Record<keyof Invoice, string>>
type DisplayField = keyof typeof labels
const fields = Object.keys(labels) as DisplayField[]
const groups: { title: string; keys: DisplayField[] }[] = [
  {
    title: '行程与旅客',
    keys: [
      'departure',
      'destination',
      'travelDate',
      'departureTime',
      'service',
      'passenger',
      'maskedId',
      'seatClass',
      'carriage',
      'seat',
      'ticketNumber',
      'railBusiness',
      'railTicketType',
      'airConditioning',
      'departurePinyin',
      'destinationPinyin',
    ],
  },
  { title: '住宿信息', keys: ['hotel', 'checkIn', 'checkOut'] },
  {
    title: '项目与金额',
    keys: [
      'summary',
      'suggestedCategory',
      'cents',
      'upperAmount',
      'netCents',
      'taxCents',
      'taxRate',
      'taxExempt',
      'fareCents',
      'fuelCents',
      'fundCents',
      'refundCents',
      'currency',
    ],
  },
  { title: '购销双方', keys: ['buyer', 'buyerTax', 'seller', 'sellerTax'] },
]
const grouped = new Set(groups.flatMap((group) => group.keys))
groups.push({ title: '发票信息', keys: fields.filter((key) => !grouped.has(key)) })

function fieldValue(bill: PreviewBill, key: DisplayField) {
  return key === 'maskedId' ? (bill.printedId ?? bill.maskedId) : bill[key]
}

function sameTicket(bill: Invoice, candidates: PreviewBill[]) {
  const matches = candidates.filter(
    (other) =>
      bill.number && other.number === bill.number && (!bill.code || !other.code || bill.code === other.code),
  )
  if (matches.length === 1) return matches[0]
}

// Manual edits, including deliberate blanks, take precedence over the live reading.
function expanded(bill: Invoice, extra: PreviewBill | undefined, manual = false): PreviewBill {
  if (!extra) return bill
  const values: PreviewBill = { ...bill }
  if (!manual || !('maskedId' in bill) || bill.maskedId === extra.maskedId) values.printedId = extra.printedId
  // Legacy jobs sometimes used the adjacent seller's number or only the last 15 characters.
  if (
    !manual &&
    bill.buyerTax &&
    extra.buyerTax &&
    bill.evidence?.buyerTax?.status !== '需复核' &&
    extra.evidence?.buyerTax?.status !== '需复核' &&
    ((!bill.sellerTax && bill.buyerTax === extra.sellerTax) ||
      (bill.buyerTax.length === 15 && extra.buyerTax.endsWith(bill.buyerTax)))
  ) {
    values.buyerTax = extra.buyerTax
  }
  const evidence = { ...bill.evidence }
  for (const key of fields) {
    const current = bill[key]
    if (manual && key in bill) continue
    if (current !== undefined && current !== '' && current !== null) continue
    if (bill.evidence?.[key]?.status === '需复核' || extra[key] == null || extra[key] === '') continue
    Object.assign(values, { [key]: extra[key] })
    const proof = extra.evidence?.[key]
    if (proof) evidence[key] = proof
  }
  return { ...values, evidence }
}

function Bill({ bill, manual = false }: { bill: PreviewBill; manual?: boolean }) {
  return (
    <section className="invoice-detail">
      <h4>
        {bill.cents === null ? '金额待核对' : yuan(bill.cents)} · 第 {bill.pages.join('、')} 页
        {manual && ' · 人工修正'}
      </h4>
      {groups.map((group) => {
        const visible = group.keys.filter((key) => {
          const value = fieldValue(bill, key)
          return key === 'cents' || (value != null && value !== '') || bill.evidence?.[key]?.candidates.length
        })
        if (!visible.length) return null
        return (
          <section className="bill-section" key={group.title}>
            <h5>{group.title}</h5>
            <dl>
              {visible.map((key) => {
                const candidates = new Set(bill.evidence?.[key]?.candidates.map((v) => format(v.value)))
                return (
                  <div className="bill-line" key={key}>
                    <dt>{labels[key]}</dt>
                    {candidates.size > 1 && !(key === 'maskedId' && bill.printedId) ? (
                      <dd className="danger">{[...candidates].join(' / ')}</dd>
                    ) : (
                      <dd>{format(fieldValue(bill, key))}</dd>
                    )}
                  </div>
                )
              })}
            </dl>
          </section>
        )
      })}
    </section>
  )
}

export function Recognition({ job, writable }: { job: Job; writable: boolean }) {
  const busy = ['排队', '识别中'].includes(job.status)
  const preview = useQuery({
    queryKey: ['invoice-preview', job.id, job.file],
    queryFn: () => api<InvoicePreview>(`admin/ocr/${job.id}/preview`),
    enabled: !busy,
    staleTime: 'static',
  })
  const fresh = preview.data?.invoices ?? []
  const originals = job.original.map((bill) => expanded(bill, sameTicket(bill, fresh)))
  const bills = job.corrected?.map((bill) => expanded(bill, sameTicket(bill, originals), true)) ?? originals
  const unmatched = fresh.filter((bill) => !sameTicket(bill, job.original))
  const pages = Map.groupBy(preview.data?.pages ?? [], (part) => part.page)
  return (
    <Card
      size="small"
      title={job.status === '已识别' ? null : <State value={job.status} />}
      extra={
        writable && (
          <Space>
            <Button disabled={busy} onClick={() => perform(() => post(`admin/ocr/${job.id}`))}>
              重试
            </Button>
            <Correction job={job} bills={bills} />
          </Space>
        )
      }
    >
      {job.error && <p>{job.error}</p>}
      {preview.isFetching && <small role="status">正在读取票面文字…</small>}
      {preview.isError && (
        <Alert
          type="warning"
          message={preview.error.message}
          action={<Button onClick={() => preview.refetch()}>重新读取</Button>}
        />
      )}
      {!bills.length && job.issues.map((t) => <Alert type="warning" key={t} message={t} />)}
      {bills.map((bill, index) => (
        <div key={index}>
          {job.checks[index].issues.map((t) => (
            <Alert type="warning" key={t} message={t} />
          ))}
          <Bill bill={bill} manual={!!job.corrected} />
        </div>
      ))}
      {job.corrected && !!originals.length && (
        <Collapse
          items={[
            {
              key: 'original',
              label: '识别原始值',
              children: originals.map((bill, i) => <Bill bill={bill} key={i} />),
            },
          ]}
        />
      )}
      {!!unmatched.length && (
        <section className="preview-only">
          <h4>原件中的其他票据</h4>
          {unmatched.map((bill, index) => (
            <Bill bill={bill} key={index} />
          ))}
        </section>
      )}
      {!!pages.size && (
        <section className="invoice-text">
          <h4>票面文字</h4>
          {Array.from(pages, ([page, parts]) => (
            <section key={page}>
              {(pages.size > 1 || page !== 1) && <h5>第 {page} 页</h5>}
              <div>{parts.map((part) => part.rows.join('\n')).join('\n')}</div>
            </section>
          ))}
        </section>
      )}
    </Card>
  )
}
