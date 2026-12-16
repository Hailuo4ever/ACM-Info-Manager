import { useRef } from 'react'
import { AutoComplete, Form, Input } from 'antd'
import { certificateInfo, type AwardInfo, type ReviewRow } from '@club/shared'
import { Editor } from './admin-ui'
import { post } from './api'
import { DateInput, options } from './ui'

export function AwardFields({
  value,
  onChange,
  disabled,
}: {
  value?: AwardInfo
  onChange?: (award: AwardInfo) => void
  disabled?: boolean
}) {
  if (!value) return null
  return (
    <div className="award-fields">
      <label>
        获奖等级
        <AutoComplete
          aria-label="获奖等级"
          disabled={disabled}
          value={value.level}
          onInputKeyDown={(event) => {
            if (event.key === 'Escape') event.preventDefault()
          }}
          options={options(['特等奖', '一等奖', '二等奖', '三等奖', '优秀奖'])}
          onChange={(level) => onChange?.({ ...value, level })}
        />
      </label>
      <label>
        获奖时间
        <DateInput
          disabled={disabled}
          value={value.date}
          onChange={(e) => onChange?.({ ...value, date: e.target.value })}
        />
      </label>
      <label>
        统计备注（选填）
        <Input
          disabled={disabled}
          value={value.note}
          maxLength={500}
          onChange={(e) => onChange?.({ ...value, note: e.target.value })}
        />
      </label>
    </div>
  )
}

export function AwardEditor({ item }: { item: ReviewRow }) {
  const version = useRef(item.version)
  return (
    <Editor<{ award: AwardInfo }>
      title="编辑获奖信息"
      initial={{ award: certificateInfo(item) }}
      onOpen={() => {
        version.current = item.version
      }}
      onSave={({ award }) => post(`admin/items/${item.id}/award`, { version: version.current, award })}
    >
      <p>
        {item.snapshot.team && `${item.snapshot.team} · `}
        {item.owner || item.teacher ? item.snapshot.owner : item.snapshot.names.join('、')} · {item.category}
      </p>
      <Form.Item name="award" noStyle>
        <AwardFields />
      </Form.Item>
    </Editor>
  )
}
