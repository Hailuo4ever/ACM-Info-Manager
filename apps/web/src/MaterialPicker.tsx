import { useState, type Dispatch, type SetStateAction } from 'react'
import { Button, Space, Tooltip } from 'antd'
import { DeleteOutlined, SwapOutlined, CloudUploadOutlined, LoadingOutlined } from '@ant-design/icons'
import { yuan, type Attachment, type Material, type MaterialCheck } from '@club/shared'
import { api } from './api'
import { FilePreview } from './FilePreview'

type Kind = Material['kind']
type Failure = { file: File; kind: Kind; error: string }
const visibleName = (file: Material) => file.name.replace(/^(发票|凭证)_/, file.kind + '_')
export const materialKinds = (award: boolean): Kind[] => (award ? ['证书'] : ['发票', '凭证'])
export function MaterialPicker({
  files,
  change,
  disabled,
  onBusy,
  onFailure,
  endpoint,
  batch,
  award,
  missing = [],
  checks = [],
}: {
  files: Material[]
  change: Dispatch<SetStateAction<Material[]>>
  disabled: boolean
  onBusy: (value: boolean) => void
  onFailure: (value: boolean) => void
  endpoint: string
  batch: string
  award: boolean
  missing?: Kind[]
  checks?: MaterialCheck[]
}) {
  const [active, setActive] = useState<{ kind: Kind; name: string; index: number; total: number }>()
  const [errors, setErrors] = useState<Failure[]>([])
  const [drag, highlight] = useState<Kind>()
  const [removed, setRemoved] = useState<{ file: Material; index: number }[]>([])
  const latest = removed.at(-1)
  function remove(file: Material) {
    const index = files.findIndex((f) => f.id === file.id)
    setRemoved((old) => [...old, { file, index }])
    change((old) => old.filter((f) => f.id !== file.id))
  }
  function undo() {
    if (!latest) return
    const { file, index } = latest
    change((old) => old.toSpliced(index, 0, file))
    setRemoved((old) => old.slice(0, -1))
  }
  function showErrors(next: Failure[]) {
    setErrors(next)
    onFailure(next.length > 0)
  }
  async function upload(kind: Kind, list: File[], retry?: Failure) {
    if (disabled || !list.length) return
    onBusy(true)
    const failed = errors.filter((e) => e !== retry)
    showErrors(failed)
    try {
      for (const [i, file] of list.entries()) {
        setActive({ kind, name: file.name, index: i + 1, total: list.length })
        try {
          if (file.size > 20 * 1024 * 1024) throw Error('文件超过 20 MB')
          if (!/\.(pdf|jpe?g|png)$/i.test(file.name)) throw Error('请选择 PDF、JPG 或 PNG')
          const data = new FormData()
          data.append('file', file)
          const params = new URLSearchParams({ batch, kind })
          const attachment = await api<Attachment>(`${endpoint}/uploads?${params}`, data)
          change((old) => [...old, { ...attachment, kind }])
        } catch (error) {
          failed.push({ kind, file, error: error instanceof Error ? error.message : '上传失败' })
        }
      }
    } finally {
      showErrors([...failed])
      setActive(undefined)
      onBusy(false)
    }
  }
  return (
    <div className={award ? 'certificate-picker' : 'materials'}>
      {materialKinds(award).map((kind) => {
        const added = files.filter((f) => f.kind === kind)
        const other = kind === '发票' ? '凭证' : '发票'
        const invalid = missing.includes(kind)
        return (
          <section key={kind}>
            <div className="material-header">
              <strong>{kind}</strong>
              {invalid ? (
                <span role="alert">请添加{kind}</span>
              ) : (
                <span>{added.length ? `已添加 ${added.length} 份` : '待添加'}</span>
              )}
            </div>
            <label
              className={`drop ${drag === kind ? 'dragging' : ''}`}
              onDragOver={(e) => {
                e.preventDefault()
                highlight(kind)
              }}
              onDragLeave={() => highlight(undefined)}
              onDrop={(e) => {
                e.preventDefault()
                highlight(undefined)
                void upload(kind, Array.from(e.dataTransfer.files))
              }}
            >
              {active?.kind === kind ? (
                <>
                  <LoadingOutlined /> 上传中 {active.index} / {active.total}
                  <small>{active.name}</small>
                </>
              ) : (
                <>
                  <CloudUploadOutlined /> 添加{kind}
                  <small>
                    {award
                      ? '证书扫描件或电子证书'
                      : kind === '发票'
                        ? '电子发票、纸质发票照片'
                        : '付款截图、行程单、订单明细'}
                  </small>
                </>
              )}
              <input
                aria-label={`上传${kind}`}
                aria-invalid={invalid}
                type="file"
                multiple
                disabled={disabled}
                accept=".pdf,.png,.jpg,.jpeg"
                onChange={(e) => {
                  const list = Array.from(e.target.files || [])
                  e.target.value = ''
                  void upload(kind, list)
                }}
              />
            </label>
            {errors
              .filter((e) => e.kind === kind)
              .map((error, i) => (
                <div className="material error" role="alert" key={i}>
                  <b>{error.file.name}</b>
                  <small className="danger">{error.error}</small>
                  <Space>
                    <Button
                      size="small"
                      disabled={disabled}
                      onClick={() => upload(kind, [error.file], error)}
                    >
                      重试
                    </Button>
                    <Button
                      size="small"
                      disabled={disabled}
                      onClick={() => showErrors(errors.filter((e) => e !== error))}
                    >
                      忽略
                    </Button>
                  </Space>
                </div>
              ))}
            {added.map((f) => {
              const name = visibleName(f)
              return (
                <div className="material" key={f.id}>
                  <div>
                    <FilePreview file={{ ...f, name }} batch={batch} admin={endpoint.startsWith('admin/')} />
                    {!award && (
                      <Tooltip title={`移到${other}`}>
                        <Button
                          type="text"
                          disabled={disabled}
                          aria-label={`移到${other} ${name}`}
                          icon={<SwapOutlined />}
                          onClick={() =>
                            change((old) =>
                              old.map((v) => (v.id === f.id ? { id: v.id, name: v.name, kind: other } : v)),
                            )
                          }
                        />
                      </Tooltip>
                    )}
                    <Button
                      disabled={disabled}
                      type="text"
                      danger
                      aria-label={`移除${name}`}
                      icon={<DeleteOutlined />}
                      onClick={() => remove(f)}
                    />
                  </div>
                  <Reading check={checks.find((result) => result.id === f.id)} />
                </div>
              )
            })}
            {latest?.file.kind === kind && (
              <div className="removed-file" role="status">
                <span>已移除 {visibleName(latest.file)}</span>
                <Button size="small" type="link" disabled={disabled} onClick={undo}>
                  撤销移除
                </Button>
              </div>
            )}
          </section>
        )
      })}
    </div>
  )
}

function Reading({ check }: { check?: MaterialCheck }) {
  if (!check) return null
  if (check.pending)
    return (
      <small role="status">
        <LoadingOutlined /> 识别中
      </small>
    )
  return (
    <small className="material-reading">
      {check.cents !== null && (
        <strong>
          {check.kind === '发票' ? '票面' : '实付'} {yuan(check.cents)}
        </strong>
      )}
      {check.issues.map((issue) => (
        <span className="danger" key={issue}>
          {issue}
        </span>
      ))}
    </small>
  )
}
