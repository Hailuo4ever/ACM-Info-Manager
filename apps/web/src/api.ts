import { QueryClient } from '@tanstack/react-query'
import { message } from 'antd'

export const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true } },
})

export { randomId as batchId } from '@club/shared'

export async function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData
  const res = await fetch('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'x-club': '1',
      ...(!form && body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: form ? body : JSON.stringify(body),
  }).catch(() => {
    throw Error('网络连接失败，请检查网络后重试')
  })
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: '连接服务器失败' }))
    if (res.status === 401 && path !== 'auth/login' && path !== 'admin/session') location.replace('/login')
    throw Object.assign(Error(error.message), { status: res.status })
  }
  return res.json()
}
export async function post<T = unknown>(path: string, body: unknown = {}) {
  const data = await api<T>(path, body)
  if (path.startsWith('admin/')) await client.invalidateQueries({ queryKey: ['admin'] })
  else
    await client.invalidateQueries({
      predicate: ({ queryKey }) => ['receipt', 'entry'].includes(String(queryKey[0])),
    })
  return data
}
export function report(e: unknown) {
  message.error(e instanceof Error ? e.message : '操作失败')
}
export async function perform(action: () => Promise<unknown>) {
  try {
    await action()
    message.success('操作成功')
  } catch (e) {
    report(e)
  }
}
