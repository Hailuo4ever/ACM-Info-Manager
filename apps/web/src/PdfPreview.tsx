/// <reference types="vite/client" />
import { useEffect, useRef, useState } from 'react'
import { Button, Spin } from 'antd'
import { LeftOutlined, RightOutlined, ZoomInOutlined, ZoomOutOutlined } from '@ant-design/icons'
import {
  getDocument,
  GlobalWorkerOptions,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist/legacy/build/pdf.mjs'
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'

GlobalWorkerOptions.workerSrc = workerUrl
const assets = import.meta.env.DEV ? '/node_modules/pdfjs-dist/' : '/pdfjs/'

export default function PdfPreview({ url, name, zoom }: { url: string; name: string; zoom?: number }) {
  const [pdf, setPdf] = useState<PDFDocumentProxy>()
  const [page, setPage] = useState(1)
  const [localZoom, setZoom] = useState(1)
  const [rendered, setRendered] = useState(0)
  const [failed, setFailed] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const task = getDocument({
      url,
      cMapUrl: assets + 'cmaps/',
      cMapPacked: true,
      standardFontDataUrl: assets + 'standard_fonts/',
      wasmUrl: assets + 'wasm/',
    })
    task.promise.then(setPdf, () => setFailed(true))
    return () => {
      void task.destroy()
    }
  }, [url])

  useEffect(() => {
    const target = canvas.current
    if (!pdf || !target) return
    let active = true
    let render: RenderTask | undefined
    async function draw(document: PDFDocumentProxy, element: HTMLCanvasElement) {
      const sheet = await document.getPage(page)
      if (!active) return
      const { width, height } = sheet.getViewport({ scale: 1 })
      const viewport = sheet.getViewport({ scale: 2400 / Math.max(width, height) })
      element.width = viewport.width
      element.height = viewport.height
      render = sheet.render({ canvas: element, viewport })
      await render.promise
      if (active) setRendered(page)
    }
    draw(pdf, target).catch(() => {
      if (active) setFailed(true)
    })
    return () => {
      active = false
      render?.cancel()
    }
  }, [pdf, page])

  if (failed)
    return (
      <p>
        无法预览 PDF，
        <a href={url} download={name}>
          下载原件
        </a>
      </p>
    )
  return (
    <div className="pdf-preview" title="PDF 原件">
      {pdf && (pdf.numPages > 1 || zoom === undefined) && (
        <div className="pdf-controls">
          {pdf.numPages > 1 && (
            <>
              <Button
                aria-label="上一页"
                icon={<LeftOutlined />}
                disabled={page === 1}
                onClick={() => setPage(page - 1)}
              />
              <span aria-live="polite">
                {page} / {pdf.numPages}
              </span>
              <Button
                aria-label="下一页"
                icon={<RightOutlined />}
                disabled={page === pdf.numPages}
                onClick={() => setPage(page + 1)}
              />
            </>
          )}
          {zoom === undefined && (
            <>
              <Button
                aria-label="缩小"
                icon={<ZoomOutOutlined />}
                disabled={localZoom === 1}
                onClick={() => setZoom(localZoom - 0.5)}
              />
              <Button
                aria-label="放大"
                icon={<ZoomInOutlined />}
                disabled={localZoom === 4}
                onClick={() => setZoom(localZoom + 0.5)}
              />
            </>
          )}
        </div>
      )}
      {rendered !== page && <Spin />}
      <div className="pdf-page" key={page}>
        <canvas
          ref={canvas}
          hidden={rendered !== page}
          aria-label={`${name} 第 ${page} 页`}
          style={{ width: `${(zoom ?? localZoom) * 100}%` }}
        />
      </div>
    </div>
  )
}
