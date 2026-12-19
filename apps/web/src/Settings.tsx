import { useState } from 'react'
import { useMutation } from '@tanstack/react-query'
import { Button, Form, Input, Modal, Tabs, message } from 'antd'
import {
  CloudServerOutlined,
  DeleteOutlined,
  KeyOutlined,
  PlusOutlined,
  SettingOutlined,
  CheckOutlined,
} from '@ant-design/icons'
import type { SettingsData, User } from '@club/shared'
import { api, client, report } from './api'
import { AdminData, Editor } from './admin-ui'
import { required } from './ui'
import { Storage } from './Storage'
import './settings.css'

type Account = User & { disabled: boolean }
const passwordRules = [...required, { min: 8, max: 128, message: '密码长度应为 8 至 128 位' }]

function MyAccount({ user }: { user: User }) {
  return (
    <section className="my-account" aria-label="当前账号">
      <span className="account-role">{user.root ? '主管理员' : '管理员'}</span>
      <strong>{user.login}</strong>
      <Editor
        title="修改密码"
        button={{ type: 'text', icon: <KeyOutlined aria-hidden /> }}
        width={420}
        submit="修改并重新登录"
        onSave={async ({ current, password }) => {
          await api('auth/password', { current, password })
          location.replace('/login')
        }}
      >
        <Form.Item label="当前密码" name="current" rules={required}>
          <Input.Password autoComplete="current-password" />
        </Form.Item>
        <Form.Item label="新密码" name="password" rules={passwordRules}>
          <Input.Password autoComplete="new-password" placeholder="8 至 128 位" />
        </Form.Item>
        <Form.Item
          label="确认新密码"
          name="confirm"
          dependencies={['password']}
          rules={[
            ...required,
            ({ getFieldValue }) => ({
              async validator(_, value) {
                if (value && value !== getFieldValue('password')) throw Error('两次输入的新密码不一致')
              },
            }),
          ]}
        >
          <Input.Password autoComplete="new-password" />
        </Form.Item>
      </Editor>
    </section>
  )
}

type InvoiceFields = { school: string; tax: string }
type InvoiceDraft = InvoiceFields & { previous: InvoiceFields }
function InvoiceSettings({ school, tax }: InvoiceFields) {
  const [draft, setDraft] = useState<InvoiceDraft>()
  const stale = draft && (draft.previous.school !== school || draft.previous.tax !== tax)
  const save = useMutation({
    mutationFn: (input: InvoiceDraft) => api('admin/settings', input),
    async onSuccess() {
      await client.invalidateQueries({ queryKey: ['admin', 'settings'] })
      setDraft(undefined)
      message.success('已保存发票核对信息')
    },
    onError(error) {
      report(error)
      void client.invalidateQueries({ queryKey: ['admin', 'settings'] })
    },
  })
  function edit(field: keyof InvoiceFields, value: string) {
    const next = { school, tax, previous: { school, tax }, ...draft, [field]: value }
    setDraft(next.school === school && next.tax === tax ? undefined : next)
  }
  return (
    <form
      className="invoice-settings"
      onSubmit={(event) => {
        event.preventDefault()
        if (draft && !stale && !save.isPending) save.mutate(draft)
      }}
    >
      <div className="invoice-fields">
        <label>
          学校抬头
          <Input
            value={draft?.school ?? school}
            onChange={(e) => edit('school', e.target.value)}
            disabled={save.isPending}
            placeholder="填写学校全称"
            maxLength={500}
          />
        </label>
        <label>
          购买方税号
          <Input
            value={draft?.tax ?? tax}
            onChange={(e) => edit('tax', e.target.value.toUpperCase())}
            disabled={save.isPending}
            placeholder="填写纳税人识别号"
            maxLength={500}
            spellCheck={false}
          />
        </label>
      </div>
      <div className="invoice-save">
        {stale && !save.isPending ? (
          <p role="alert" className="danger">
            其他管理员已更新核对信息，请载入最新值后再编辑。
          </p>
        ) : (
          <small>留空的项目不参与发票核对。</small>
        )}
        {draft && (
          <Button type="text" disabled={save.isPending} onClick={() => setDraft(undefined)}>
            {stale ? '载入最新值' : '撤销'}
          </Button>
        )}
        <Button
          htmlType="submit"
          type="primary"
          icon={<CheckOutlined aria-hidden />}
          disabled={!draft || stale || save.isPending}
          loading={save.isPending}
        >
          保存设置
        </Button>
      </div>
    </form>
  )
}

type AccountChange = { account: Account; action: '启用' | '停用' | '删除' }
function Accounts({ accounts }: { accounts: Account[] }) {
  const [pending, setPending] = useState<AccountChange>()
  const refresh = () => client.invalidateQueries({ queryKey: ['admin', 'settings'] })
  const change = useMutation({
    mutationFn: ({ account, action }: AccountChange) =>
      action === '删除'
        ? api(`admin/accounts/${account.id}/delete`, {})
        : api('admin/accounts', { id: account.id, disabled: action === '停用' }),
    async onSuccess(_, { action }) {
      await refresh()
      setPending(undefined)
      message.success(`已${action}管理员账号`)
    },
    onError(error) {
      report(error)
      setPending(undefined)
      void refresh()
    },
  })
  return (
    <section className="account-settings">
      <div className="settings-heading">
        <h2>管理员账号</h2>
        <Editor
          title="添加管理员"
          button={{ type: 'primary', icon: <PlusOutlined aria-hidden /> }}
          width={420}
          submit="添加"
          onSave={async (input) => {
            await api('admin/accounts', input)
            await refresh()
          }}
        >
          <Form.Item
            label="登录账号"
            name="login"
            rules={[{ required: true, whitespace: true, message: '请输入登录账号' }]}
          >
            <Input autoComplete="off" maxLength={500} />
          </Form.Item>
          <Form.Item label="初始密码" name="password" rules={passwordRules}>
            <Input.Password autoComplete="new-password" placeholder="8 至 128 位" />
          </Form.Item>
        </Editor>
      </div>
      <ul className="account-list">
        {accounts.map((account) => (
          <li key={account.id}>
            <div className="account-name">
              <strong>{account.login}</strong>
              <small>{account.root ? '主管理员' : '管理员'}</small>
            </div>
            <span className={`account-state${account.disabled ? ' disabled' : ''}`}>
              {account.disabled ? '已停用' : '已启用'}
            </span>
            <div className="account-actions">
              {account.root ? (
                <span className="muted">当前账号</span>
              ) : (
                <>
                  <Button
                    type="text"
                    disabled={change.isPending}
                    onClick={() =>
                      account.disabled
                        ? change.mutate({ account, action: '启用' })
                        : setPending({ account, action: '停用' })
                    }
                  >
                    {account.disabled ? '启用' : '停用'}
                  </Button>
                  <Button
                    type="text"
                    danger
                    icon={<DeleteOutlined aria-hidden />}
                    disabled={change.isPending}
                    onClick={() => setPending({ account, action: '删除' })}
                  >
                    删除
                  </Button>
                </>
              )}
            </div>
          </li>
        ))}
      </ul>
      <Modal
        title={pending && `${pending.action}管理员「${pending.account.login}」？`}
        open={!!pending}
        width={420}
        okText={pending && `确认${pending.action}`}
        okButtonProps={{ danger: true }}
        confirmLoading={change.isPending}
        onOk={() => pending && change.mutate(pending)}
        onCancel={() => !change.isPending && setPending(undefined)}
      >
        {pending?.action === '删除'
          ? '账号将永久删除，所有登录会话立即失效。已提交的材料会保留。'
          : '该账号会在所有设备上退出登录，重新启用后可再次登录。'}
      </Modal>
    </section>
  )
}

export function Settings({ user }: { user: User }) {
  return (
    <AdminData<SettingsData> path="settings" interval={30000}>
      {(data) => <SettingsPanel user={user} {...data} />}
    </AdminData>
  )
}
function SettingsPanel({ user, backup, accounts, school, tax }: SettingsData & { user: User }) {
  return (
    <div className="settings">
      <header className="settings-title">
        <h1>
          <SettingOutlined /> 系统设置
        </h1>
        <MyAccount user={user} />
      </header>
      <Tabs
        className="settings-tabs"
        items={[
          { key: 'invoice', label: '发票核对', children: <InvoiceSettings school={school} tax={tax} /> },
          ...(user.root
            ? [
                { key: 'accounts', label: '管理员账号', children: <Accounts accounts={accounts} /> },
                { key: 'storage', label: '存储管理', children: <Storage /> },
              ]
            : []),
        ]}
      />
      <section className="backup-status">
        <CloudServerOutlined />
        <strong>自动备份</strong>
        <span>每日 03:00（北京时间）</span>
        <span className={backup.includes('失败') ? 'danger' : ''}>
          {backup === '尚未备份' ? backup : `最近备份　${backup.replace('T', ' ')}`}
        </span>
      </section>
    </div>
  )
}
