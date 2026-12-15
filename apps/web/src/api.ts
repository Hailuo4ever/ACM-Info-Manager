import { QueryClient } from '@tanstack/react-query'
import { message } from 'antd'

export const client = new QueryClient({
  defaultOptions: { queries: { retry: false, refetchOnWindowFocus: true } },
})

export function batchId() {
  // Phones opening a LAN address over HTTP only have getRandomValues.
  if (crypto.randomUUID) return crypto.randomUUID()
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  bytes[6] = (bytes[6] & 0x0f) | 0x40
  bytes[8] = (bytes[8] & 0x3f) | 0x80
  const hex = Array.from(bytes, (n) => n.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

export async function api<T = unknown>(path: string, body?: unknown): Promise<T> {
  const form = body instanceof FormData
  const res = await fetch('/api/' + path, {
    method: body === undefined ? 'GET' : 'POST',
    headers: {
      'x-club': '1',
      ...(!form && body !== undefined ? { 'Content-Type': 'application/json' } : {}),
    },
    body: form ? body : JSON.stringify(body),
  })
  if (!res.ok) {
    const error = await res.json().catch(() => ({ message: '连接服务器失败' }))
    if (res.status === 401 && path !== 'auth/login' && path !== 'admin/board') location.replace('/login')
    throw Object.assign(Error(error.message), { status: res.status })
  }
  return res.json()
}
export async function post<T = unknown>(path: string, body: unknown = {}) {
  const data = await api<T>(path, body)
  await client.invalidateQueries()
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
