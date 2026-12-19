import { useRef, useState } from 'react'
import { Button, Form, Modal, Popconfirm, Radio, Select, Space, Tag } from 'antd'
import { tagColors, type ContestTag, type TagDetails } from '@club/shared'
import { HolderOutlined, TagsOutlined } from '@ant-design/icons'
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core'
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { AdminData, Editor } from './admin-ui'
import { Field } from './ui'
import { client, perform, post, report } from './api'

const labels: Record<ContestTag['color'], string> = {
  blue: '蓝色',
  green: '绿色',
  purple: '紫色',
  orange: '橙色',
  cyan: '青色',
  magenta: '玫红',
  red: '红色',
  gold: '金色',
}
export function ContestTags({
  tags,
  toggle,
  selected = [],
}: {
  tags: ContestTag[]
  toggle?: (id: string) => void
  selected?: string[]
}) {
  if (!tags.length) return null
  return (
    <div className="contest-tags">
      {tags.map((t) =>
        toggle ? (
          <button
            type="button"
            key={t.id}
            aria-label={`筛选分组 ${t.name}`}
            aria-pressed={selected.includes(t.id)}
            onClick={() => toggle(t.id)}
          >
            <Tag color={t.color}>{t.name}</Tag>
          </button>
        ) : (
          <Tag key={t.id} color={t.color}>
            {t.name}
          </Tag>
        ),
      )}
    </div>
  )
}

function TagEditor({ tag, onCreate }: { tag?: TagDetails; onCreate?: (id: string) => void }) {
  const version = useRef(tag?.version)
  return (
    <Editor<{ tagName: string; color: ContestTag['color'] }>
      title={tag ? '编辑分组' : '新建分组'}
      trigger={tag ? '编辑' : '新建分组'}
      initial={{ tagName: tag?.name, color: tag?.color ?? 'blue' }}
      button={tag ? { size: 'small' } : { type: 'primary' }}
      onOpen={() => {
        version.current = tag?.version
      }}
      onSave={async ({ tagName, color }) => {
        const saved = await post<ContestTag>('admin/contest-tags', {
          name: tagName,
          color,
          id: tag?.id,
          version: version.current,
        })
        if (!tag) onCreate?.(saved.id)
      }}
    >
      <Field label="分组名称" name="tagName" need />
      <Field label="标签颜色" name="color" need>
        <Radio.Group className="tag-colors">
          {tagColors.map((color) => (
            <Radio key={color} value={color}>
              <Tag color={color}>{labels[color]}</Tag>
            </Radio>
          ))}
        </Radio.Group>
      </Field>
    </Editor>
  )
}
type DeleteHandler = { onDelete?: (id: string) => void }

function SortableTag({ tag, onDelete, disabled }: DeleteHandler & { tag: TagDetails; disabled: boolean }) {
  const { attributes, listeners, setNodeRef, setActivatorNodeRef, transform, transition, isDragging } =
    useSortable({ id: tag.id, disabled })
  return (
    <div
      ref={setNodeRef}
      className="tag-management-row"
      data-dragging={isDragging}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      <button
        type="button"
        className="tag-grip"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`拖动分组 ${tag.name}`}
        title="拖动排序"
        tabIndex={disabled ? -1 : 0}
      >
        <HolderOutlined aria-hidden />
      </button>
      <Tag color={tag.color}>{tag.name}</Tag>
      <span className="muted">{tag.count} 场比赛</span>
      <Space>
        <TagEditor tag={tag} />
        <Popconfirm
          title={`删除分组「${tag.name}」？`}
          description={tag.count ? `将从 ${tag.count} 场比赛移除此标签，比赛和材料会保留。` : undefined}
          okText="删除"
          cancelText="取消"
          okButtonProps={{ danger: true }}
          onConfirm={() =>
            perform(async () => {
              await post(`admin/contest-tags/${tag.id}/delete`, {
                version: tag.version,
                count: tag.count,
              })
              onDelete?.(tag.id)
            })
          }
        >
          <Button danger size="small">
            删除
          </Button>
        </Popconfirm>
      </Space>
    </div>
  )
}

function TagList({ tags, onDelete }: DeleteHandler & { tags: TagDetails[] }) {
  const [saving, setSaving] = useState<TagDetails[]>()
  const sensors = useSensors(
    useSensor(PointerSensor),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )
  const rows = saving ?? tags
  async function reorder({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id || saving) return
    const previous = tags.map((tag) => tag.id)
    const from = previous.indexOf(String(active.id))
    const to = previous.indexOf(String(over.id))
    if (from < 0 || to < 0) return
    const sorted = arrayMove(tags, from, to)
    setSaving(sorted)
    try {
      await post('admin/contest-tags/reorder', { previous, order: sorted.map((tag) => tag.id) })
    } catch (error) {
      report(error)
      await client.invalidateQueries({ queryKey: ['admin', 'contest-tags'] })
    } finally {
      setSaving(undefined)
    }
  }
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      onDragEnd={reorder}
      accessibility={{
        screenReaderInstructions: {
          draggable: '按空格开始排序，用上下方向键移动分组，再按空格保存或按 Esc 取消。',
        },
      }}
    >
      <div className="tag-management-list" aria-busy={!!saving}>
        <SortableContext items={rows} strategy={verticalListSortingStrategy}>
          {rows.map((tag) => (
            <SortableTag key={tag.id} tag={tag} onDelete={onDelete} disabled={!!saving || rows.length < 2} />
          ))}
        </SortableContext>
      </div>
    </DndContext>
  )
}

export function ManageTags({
  onCreate,
  onDelete,
  compact = false,
}: {
  onCreate?: (id: string) => void
  onDelete?: (id: string) => void
  compact?: boolean
}) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button
        type={compact ? 'link' : 'default'}
        icon={!compact && <TagsOutlined aria-hidden />}
        onClick={() => setOpen(true)}
      >
        管理分组
      </Button>
      <Modal open={open} title="比赛分组" destroyOnHidden footer={null} onCancel={() => setOpen(false)}>
        <AdminData<TagDetails[]> path="contest-tags">
          {(tags) => (
            <>
              <TagEditor onCreate={onCreate} />
              <TagList tags={tags} onDelete={onDelete} />
            </>
          )}
        </AdminData>
      </Modal>
    </>
  )
}

export function TagField() {
  const form = Form.useFormInstance()
  const selected = (): string[] => form.getFieldValue('tagIds') ?? []
  return (
    <div className="contest-tag-field">
      <AdminData<TagDetails[]> path="contest-tags">
        {(tags) => (
          <Form.Item
            label="比赛分组"
            name="tagIds"
            getValueProps={(ids: string[] = []) => ({
              value: tags.filter((tag) => ids.includes(tag.id)).map((tag) => tag.id),
            })}
          >
            <Select
              mode="multiple"
              showSearch
              allowClear
              optionFilterProp="label"
              placeholder="选择分组，可多选"
              notFoundContent="点击管理分组新建标签"
              options={tags.map((t) => ({ value: t.id, label: t.name, color: t.color }))}
              optionRender={({ data }) => <Tag color={data.color}>{data.label}</Tag>}
              tagRender={({ value, label, closable, onClose }) => (
                <Tag
                  color={tags.find((t) => t.id === value)?.color}
                  closable={closable}
                  onClose={onClose}
                  onMouseDown={(e) => {
                    e.preventDefault()
                    e.stopPropagation()
                  }}
                >
                  {label}
                </Tag>
              )}
            />
          </Form.Item>
        )}
      </AdminData>
      <ManageTags
        compact
        onCreate={(id) => form.setFieldValue('tagIds', [...selected(), id])}
        onDelete={(id) =>
          form.setFieldValue(
            'tagIds',
            selected().filter((x) => x !== id),
          )
        }
      />
    </div>
  )
}
