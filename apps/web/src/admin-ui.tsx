import { useState, type ReactNode } from 'react'
import {
  Button,
  Form,
  Grid,
  Modal,
  Space,
  message,
  Alert,
  Spin,
  Empty,
  Table,
  Card,
  type TableColumnsType,
  type ButtonProps,
} from 'antd'
import { useQuery, type UseQueryOptions } from '@tanstack/react-query'
import { api, report } from './api'
import { ViewReady } from './ViewTransition'

export function useAdminData<T>(
  path: string,
  interval?: number | ((data: T) => number | false),
  placeholderData?: UseQueryOptions<T>['placeholderData'],
) {
  return useQuery<T>({
    queryKey: ['admin', path],
    queryFn: () => api<T>('admin/' + path),
    placeholderData,
    // Reopened forms must take their initial version from a fresh response.
    gcTime: 0,
    refetchInterval: ({ state }) => {
      if (!state.data || state.error || !interval) return false
      return typeof interval === 'function' ? interval(state.data) : interval
    },
  })
}

export function AdminData<T>({
  path,
  interval,
  children,
}: {
  path: string
  interval?: number | ((data: T) => number | false)
  children: (data: T) => ReactNode
}) {
  const { data, error, isPending, refetch } = useAdminData<T>(path, interval)
  if (isPending) return <Spin delay={150} />
  return (
    <ViewReady>
      {error && (
        <Alert
          type="error"
          message={error.message}
          action={<Button onClick={() => refetch()}>重试</Button>}
        />
      )}
      {data && children(data)}
    </ViewReady>
  )
}
export function Heading({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="heading">
      <h1>{title}</h1>
      {children && <Space wrap>{children}</Space>}
    </div>
  )
}
export function Editor<T extends object = Record<string, unknown>>({
  title,
  trigger,
  initial,
  children,
  onSave,
  onOpen,
  width = 530,
  button,
  defaultOpen = false,
  submit = '保存',
}: {
  title: string
  trigger?: ReactNode
  initial?: object
  children: ReactNode
  onSave: (value: T) => Promise<unknown>
  onOpen?: () => void | Promise<void>
  width?: number
  button?: ButtonProps
  defaultOpen?: boolean
  submit?: string
}) {
  const [open, set] = useState(defaultOpen),
    [preparing, prepare] = useState(false),
    [busy, loading] = useState(false)
  const [form] = Form.useForm<T>()
  return (
    <>
      <Button
        {...button}
        loading={preparing}
        onClick={async () => {
          try {
            if (onOpen) {
              prepare(true)
              await onOpen()
            }
            set(true)
          } catch (e) {
            report(e)
          } finally {
            prepare(false)
          }
        }}
      >
        {trigger ?? title}
      </Button>
      <Modal
        title={title}
        open={open}
        onCancel={() => set(false)}
        destroyOnHidden
        width={width}
        confirmLoading={busy}
        okText={submit}
        onOk={() => form.submit()}
      >
        <Form
          layout="vertical"
          form={form}
          clearOnDestroy
          initialValues={initial}
          onFinish={async (values) => {
            loading(true)
            try {
              await onSave(values)
              set(false)
              message.success('操作成功')
            } catch (e) {
              report(e)
            } finally {
              loading(false)
            }
          }}
        >
          {children}
        </Form>
      </Modal>
    </>
  )
}
export function Listing<T extends { id: string }>({
  rows,
  columns,
  card,
  emptyText,
}: {
  rows: T[]
  columns: TableColumnsType<T>
  card: (r: T) => ReactNode
  emptyText?: string
}) {
  const desktop = Grid.useBreakpoint().md
  if (!rows.length && emptyText)
    return (
      <p className="no-matches" role="status">
        {emptyText}
      </p>
    )
  if (!desktop)
    return rows.length ? (
      <div className="stack">
        {rows.map((r) => (
          <Card size="small" key={r.id}>
            {card(r)}
          </Card>
        ))}
      </div>
    ) : (
      <Empty />
    )
  return (
    <Table
      rowKey="id"
      scroll={{ x: 'max-content' }}
      dataSource={rows}
      columns={columns}
      pagination={{ hideOnSinglePage: true, pageSize: 15 }}
    />
  )
}
