import { createContext, useContext, useState, type ReactNode } from 'react'
import {
  Button,
  Form,
  Grid,
  Modal,
  Space,
  message,
  Empty,
  Table,
  Card,
  type TableColumnsType,
  type ButtonProps,
} from 'antd'
import type { Board } from '@club/shared'
import { report } from './api'

export const Context = createContext<Board | null>(null)
export const useBoard = () => useContext(Context)!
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
  submit = '保存',
}: {
  title: string
  trigger?: ReactNode
  initial?: object
  children: ReactNode
  onSave: (value: T) => Promise<unknown>
  onOpen?: () => void
  width?: number
  button?: ButtonProps
  submit?: string
}) {
  const [open, set] = useState(false),
    [busy, loading] = useState(false)
  const [form] = Form.useForm<T>()
  return (
    <>
      <Button
        {...button}
        onClick={() => {
          onOpen?.()
          set(true)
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
export function Listing<T extends { id: number }>({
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
