import { lazy, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Form, Input, Result } from 'antd'
import { UserOutlined, LockOutlined, ArrowRightOutlined } from '@ant-design/icons'
import type { User } from '@club/shared'
import { api, client } from './api'
import { Brand, ThemeButton } from './appearance'
import { DeferredPage, PageLoading, required } from './ui'
import './admin.css'

const Workspace = lazy(() => import('./Workspace'))

function Login() {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  async function login(credentials: { login: string; password: string }) {
    setBusy(true)
    setError('')
    try {
      await api('auth/login', credentials)
      client.removeQueries({ queryKey: ['admin'] })
      await client.invalidateQueries({ queryKey: ['session'] })
    } catch (e) {
      setError(e instanceof Error ? e.message : '登录失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="login">
      <div className="login-stage">
        <div className="login-grid frame">
          <div className="flight-art" aria-hidden="true" />
          <section className="entry">
            <header className="masthead">
              <Brand label="" />
              <ThemeButton />
            </header>
            <Form size="large" layout="vertical" requiredMark={false} onFinish={login}>
              <h1>管理员登录</h1>
              <Form.Item name="login" rules={required}>
                <Input
                  aria-label="账号"
                  prefix={<UserOutlined />}
                  autoComplete="username"
                  placeholder="管理员账号"
                />
              </Form.Item>
              <Form.Item name="password" rules={required}>
                <Input.Password
                  aria-label="密码"
                  prefix={<LockOutlined />}
                  autoComplete="current-password"
                  placeholder="输入密码"
                />
              </Form.Item>
              {error && (
                <p className="danger" role="alert">
                  {error}
                </p>
              )}
              <Button type="primary" block htmlType="submit" loading={busy}>
                登录 <ArrowRightOutlined />
              </Button>
            </Form>
            <div className="login-note">参赛者请通过比赛专属链接提交材料</div>
          </section>
        </div>
      </div>
    </main>
  )
}

export default function Admin() {
  const { data, error, isPending, refetch } = useQuery({
    queryKey: ['session'],
    queryFn: async () => {
      try {
        return await api<User>('admin/session')
      } catch (error) {
        // A signed-out session is a stable state while the next focus check runs.
        if (error instanceof Error && 'status' in error && error.status === 401) return null
        throw error
      }
    },
  })
  if (isPending) return <PageLoading />
  if (data === null) return <Login />
  if (!data)
    return (
      <Result status="error" title={error?.message} extra={<Button onClick={() => refetch()}>重试</Button>} />
    )
  return (
    <DeferredPage>
      <Workspace user={data} />
    </DeferredPage>
  )
}
