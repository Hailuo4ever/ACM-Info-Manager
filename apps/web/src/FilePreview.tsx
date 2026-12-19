import { lazy, Suspense, useState } from 'react'
import { Image, Modal, Spin } from 'antd'
import { FileImageOutlined, FilePdfOutlined } from '@ant-design/icons'
import type { Attachment } from '@club/shared'

const PdfPreview = lazy(() => import('./PdfPreview'))
const isPdf = (file: Attachment) => /\.pdf$/i.test(file.name)

type FileProps = { file: Attachment; admin?: boolean; batch?: string }

export function FileViewer({ file, admin, batch, zoom }: FileProps & { zoom?: number }) {
  if (file.deleted) return <p className="muted">原件已清理</p>
  const url = `/api/${admin ? 'admin' : 'public'}/files/${file.id}${batch ? '?batch=' + batch : ''}`
  if (!isPdf(file))
    return zoom === undefined ? (
      <Image src={url} alt={file.name} />
    ) : (
      <Image
        alt={file.name}
        src={url}
        width={`${zoom * 100}%`}
        preview={{
          mask: false,
          getContainer: () =>
            document.fullscreenElement instanceof HTMLElement ? document.fullscreenElement : document.body,
        }}
      />
    )
  if (zoom === undefined && navigator.pdfViewerEnabled && !window.matchMedia('(pointer: coarse)').matches) {
    return <iframe key={url} title="PDF 原件" src={`${url}#navpanes=0`} />
  }
  return (
    <Suspense fallback={<Spin />}>
      <PdfPreview key={url} url={url} name={file.name} zoom={zoom} />
    </Suspense>
  )
}

export function FilePreview(props: FileProps) {
  const [open, setOpen] = useState(false)
  const { file } = props
  if (file.deleted) return <span className="muted">{file.name} · 原件已清理</span>
  return (
    <>
      <button
        type="button"
        className="file-preview-trigger"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        onKeyDown={(event) => {
          // Focus stays on the trigger until the modal finishes opening.
          if (open && event.key === 'Escape') {
            event.stopPropagation()
            setOpen(false)
          }
        }}
      >
        {isPdf(file) ? <FilePdfOutlined aria-hidden /> : <FileImageOutlined aria-hidden />}
        <span>{file.name}</span>
      </button>
      <Modal
        open={open}
        title={file.name}
        className="file-preview-modal"
        width={960}
        centered
        destroyOnHidden
        footer={null}
        onCancel={() => setOpen(false)}
      >
        <FileViewer {...props} />
      </Modal>
    </>
  )
}
