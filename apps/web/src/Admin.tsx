import { lazy, useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Button, Form, Input, Result } from 'antd'
import { UserOutlined, LockOutlined, ArrowRightOutlined, TeamOutlined } from '@ant-design/icons'
import type { Board } from '@club/shared'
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
      await client.invalidateQueries()
    } catch (e) {
      setError(e instanceof Error ? e.message : '登录失败，请重试')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="login">
      <div className="login-stage">
        <header className="masthead">
          <Brand />
          <ThemeButton />
        </header>
        <div className="login-grid frame">
          <div className="flight-art" aria-hidden="true" />
          <section className="entry">
            <Form size="large" layout="vertical" requiredMark={false} onFinish={login}>
              <h1>管理员登录</h1>
              <Form.Item label="账号" name="login" rules={required}>
                <Input prefix={<UserOutlined />} autoComplete="username" placeholder="管理员账号" />
              </Form.Item>
              <Form.Item label="密码" name="password" rules={required}>
                <Input.Password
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
            <div className="login-note">
              <TeamOutlined />
              队员请通过比赛专属链接提交材料
            </div>
          </section>
        </div>
      </div>
    </main>
  )
}

export default function Admin() {
  const { data, error, isPending, refetch, isFetching } = useQuery({
    queryKey: ['board'],
    queryFn: () => api<Board>('admin/board'),
    refetchInterval: (query) => {
      if (!query.state.data || query.state.error) return false
      return query.state.data.jobs.some((job) => ['排队', '识别中'].includes(job.status)) ? 3500 : 30000
    },
  })
  if (isPending) return <PageLoading />
  if ((error as { status?: number } | null)?.status === 401) return <Login />
  if (!data)
    return (
      <Result status="error" title={error?.message} extra={<Button onClick={() => refetch()}>重试</Button>} />
    )
  return (
    <DeferredPage>
      <Workspace data={data} error={error} refetch={refetch} isFetching={isFetching} />
    </DeferredPage>
  )
}
