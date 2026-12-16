import { useDeferredValue, useEffect, type ReactNode } from 'react'
import { Form, Input, Spin, type InputProps } from 'antd'

export function useLeaveWarning(active: boolean) {
  useEffect(() => {
    if (!active) return
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [active])
}

export function PageLoading() {
  return <Spin fullscreen delay={150} />
}

export function DeferredPage({ children }: { children: ReactNode }) {
  // Render lazy routes in the background to avoid React's 300 ms Suspense fallback throttle.
  const ready = useDeferredValue(true, false)
  return ready ? children : <PageLoading />
}

export const options = (list: readonly string[]) => list.map((value) => ({ value, label: value }))
export const named = <T extends string | number>(list: { id: T; name: string }[]) =>
  list.map((x) => ({ value: x.id, label: x.name }))
export const required = [{ required: true, message: '请填写此项' }]
export function DateInput({ withTime, value = '', onChange, ...props }: InputProps & { withTime?: boolean }) {
  return (
    <Input
      {...props}
      type={withTime ? 'datetime-local' : 'date'}
      max={withTime ? '9999-12-31T23:59' : '9999-12-31'}
      value={value}
      onChange={(event) => {
        if (!event.target.validity.rangeOverflow) onChange?.(event)
      }}
    />
  )
}
export function State({ value }: { value: string }) {
  if (value === '收集中') return <span className="status active">{value}</span>
  const tone = ['已确认', '已收齐', '已识别', '已交票'].includes(value)
    ? 'complete'
    : ['需补件', '识别失败', '已停用', '未交票'].includes(value)
      ? 'attention'
      : ['已截止', '已作废', '无需提交', '无需交票'].includes(value)
        ? 'inactive'
        : 'pending'
  return <span className={`status ${tone}`}>{value}</span>
}
export function Field({
  name,
  label,
  need,
  children,
}: {
  name: string | (string | number)[]
  label: string
  need?: boolean
  children?: ReactNode
}) {
  return (
    <Form.Item name={name} label={label} rules={need ? required : undefined}>
      {children ?? <Input />}
    </Form.Item>
  )
}
