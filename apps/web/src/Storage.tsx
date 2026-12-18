import { useState } from 'react'
import { useMutation, useQuery } from '@tanstack/react-query'
import { Alert, Button, Input, Modal, Select, Spin, Table, message } from 'antd'
import { DeleteOutlined, ReloadOutlined, SearchOutlined } from '@ant-design/icons'
import { materialLabel, type StorageDeletion, type StorageFile, type StorageReport } from '@club/shared'
import { api, client, report } from './api'
import { named } from './ui'

export function size(bytes: number) {
  const units = ['B', 'KB', 'MB', 'GB', 'TB']
  let value = bytes
  let i = 0
  while (value >= 1024 && i < units.length - 1) {
    value /= 1024
    i++
  }
  return `${value.toLocaleString('zh-CN', { maximumFractionDigits: 2 })} ${units[i]}`
}

function combined(files: StorageFile[]) {
  return size(files.reduce((sum, file) => sum + file.bytes, 0))
}

export function Storage() {
  const [search, setSearch] = useState('')
  const [kind, setKind] = useState<string>()
  const [contest, setContest] = useState<string>()
  const [keys, setKeys] = useState<string[]>([])
  const [pending, setPending] = useState<StorageFile[]>([])
  const { data, error, isFetching, refetch } = useQuery({
    queryKey: ['storage'],
    queryFn: () => api<StorageReport>('admin/storage'),
  })
  const remove = useMutation({
    mutationFn: () => api<StorageDeletion>('admin/storage/delete', { keys: pending.map((f) => f.key) }),
    onSuccess(result) {
      if (result.deleted) message.success(`已删除 ${result.deleted} 个文件，共 ${size(result.bytes)}`)
    },
    onError: report,
    async onSettled() {
      setPending([])
      setKeys([])
      await Promise.all([refetch(), client.invalidateQueries({ queryKey: ['admin'] })])
    },
  })
  const contests = data?.contests ?? []
  const names = new Map(contests.map((c) => [c.id, c.name]))
  const files = data?.files ?? []
  const query = search.trim().toLowerCase()
  const rows = files.filter(
    (file) =>
      (!kind || file.kind === kind) &&
      (!contest || file.contest === contest) &&
      [file.name, file.participant, file.item && `#${file.item}`].join(' ').toLowerCase().includes(query),
  )
  const selected = new Set(keys)
  const chosen = rows.filter((f) => selected.has(f.key) && !f.busy)
  const source = (file: StorageFile) =>
    [file.contest && names.get(file.contest), file.participant, file.item && `#${file.item}`, file.status]
      .filter(Boolean)
      .join(' · ')
  return (
    <section className="storage-settings" aria-label="存储管理">
      <div className="settings-heading">
        <h2>存储管理</h2>
        <Button icon={<ReloadOutlined aria-hidden />} loading={isFetching} onClick={() => refetch()}>
          刷新用量
        </Button>
      </div>
      {error && <Alert type="error" message={error.message} />}
      {!data && isFetching && <Spin />}
      {data && (
        <>
          <div className="storage-meter">
            <span>
              数据盘已用 <b>{((1 - data.available / data.total) * 100).toFixed(1)}%</b>
            </span>
            <meter min={0} max={data.total} value={data.total - data.available} aria-label="数据盘已用空间" />
            <div>
              <span>
                可用 <b>{size(data.available)}</b> / {size(data.total)}
              </span>
              <span>
                上传文件 <b>{size(data.uploads)}</b>
              </span>
              <span>
                备份 <b>{size(data.backups)}</b>
              </span>
              <span>
                数据库 <b>{size(data.database)}</b>
              </span>
            </div>
          </div>
          <div className="storage-filters">
            <Input
              prefix={<SearchOutlined aria-hidden />}
              placeholder="文件名、参赛者或材料编号"
              aria-label="搜索文件"
              value={search}
              allowClear
              onChange={(event) => {
                setSearch(event.target.value)
                setKeys([])
              }}
            />
            <Select
              aria-label="按比赛筛选文件"
              placeholder="全部比赛"
              value={contest}
              allowClear
              showSearch
              optionFilterProp="label"
              options={named(contests)}
              onChange={(v) => {
                setContest(v)
                setKeys([])
              }}
            />
            <Select
              aria-label="按文件类型筛选"
              placeholder="全部类型"
              value={kind}
              allowClear
              options={[...new Set(files.map((file) => file.kind))].map((value) => ({
                value,
                label: materialLabel(value),
              }))}
              onChange={(v) => {
                setKind(v)
                setKeys([])
              }}
            />
          </div>
          <div className="storage-actions">
            <span>
              {chosen.length
                ? `已选 ${chosen.length} 个 · ${combined(chosen)}`
                : `共 ${rows.length} 个文件 · ${combined(rows)}`}
            </span>
            <Button
              danger
              icon={<DeleteOutlined aria-hidden />}
              disabled={!chosen.length || !!error || remove.isPending}
              onClick={() => setPending(chosen)}
            >
              删除所选
            </Button>
          </div>
          {!!remove.data?.failed.length && (
            <Alert type="error" message={`未能删除：${remove.data.failed.join('、')}`} />
          )}
          <Table<StorageFile>
            rowKey="key"
            size="small"
            tableLayout="fixed"
            dataSource={rows}
            locale={{ emptyText: '没有符合条件的文件' }}
            pagination={{ pageSize: 10, showSizeChanger: false, hideOnSinglePage: true }}
            rowSelection={{
              selectedRowKeys: chosen.map((file) => file.key),
              onChange: (ids) => setKeys(ids.map(String)),
              getCheckboxProps: (file) => ({
                disabled: file.busy,
                'aria-label': `选择 ${file.name}`,
              }),
            }}
            columns={[
              {
                title: '文件',
                render: (_, file) => (
                  <div className="storage-file">
                    <strong>{file.name}</strong>
                    <small>
                      {[materialLabel(file.kind), source(file), file.busy && '识别中']
                        .filter(Boolean)
                        .join(' · ')}
                    </small>
                    <small className="storage-mobile-date">{file.created.replace('T', ' ')}</small>
                  </div>
                ),
              },
              {
                title: '创建时间',
                responsive: ['md'],
                width: 190,
                sorter: (a, b) => a.created.localeCompare(b.created),
                render: (_, file) => file.created.replace('T', ' '),
              },
              {
                title: '大小',
                width: 100,
                align: 'right',
                sorter: (a, b) => a.bytes - b.bytes,
                render: (_, file) => size(file.bytes),
              },
            ]}
          />
        </>
      )}
      <Modal
        open={!!pending.length}
        title={`永久删除 ${pending.length} 个文件？`}
        okText="确认删除"
        okButtonProps={{ danger: true }}
        confirmLoading={remove.isPending}
        onOk={() => remove.mutate()}
        onCancel={() => !remove.isPending && setPending([])}
      >
        <p>
          预计释放 <b>{combined(pending)}</b>。删除后无法撤销。
        </p>
        {pending.some((f) => f.item) && <p>回执和审核记录将保留文件名，原件将无法预览和导出。</p>}
        {pending.some((f) => f.kind === '比赛附件') && <p>所选比赛附件将从比赛概览中移除。</p>}
        {pending.some((f) => f.kind === '临时附件') && <p>使用这些临时附件的草稿需要重新上传文件。</p>}
        {pending.some((f) => f.kind === '备份') && <p>删除备份后无法再从该备份恢复数据。</p>}
        <ul className="storage-selection">
          {pending.map((file) => (
            <li key={file.key}>
              {file.name} · {size(file.bytes)}
              <small>{source(file) || materialLabel(file.kind)}</small>
            </li>
          ))}
        </ul>
      </Modal>
    </section>
  )
}
