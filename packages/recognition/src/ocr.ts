import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import cv from '@techstark/opencv-js'
import { InferenceSession, Tensor } from 'onnxruntime-node'
import { arena, crop, decode, matrix, resize, sharpBand, type Box, type Gray } from './image.ts'
import { clean, type Word, type Region } from './layout.ts'

// RapidOCR stores the UTF-8 dictionary in the ONNX metadata_props entry named
// "character". Read the length-delimited value so the alphabet matches this model.
function dictionary(model: Buffer) {
  const marker = Buffer.from('\x0a\x09character\x12')
  const offset = model.lastIndexOf(marker)
  if (offset < 0) throw Error('缺少识别字典')
  let start = offset + marker.length,
    length = 0
  for (let shift = 0; shift <= 28; shift += 7) {
    const byte = model[start++]
    length += (byte & 127) << shift
    if (byte < 128) break
  }
  return ['', ...model.toString('utf8', start, start + length).split('\n'), ' ']
}
function modelPath(name: string) {
  return fileURLToPath(import.meta.resolve(`paddle-ocr-onnx-models/models/${name}.onnx`))
}
async function load() {
  const options: InferenceSession.SessionOptions = {
    executionProviders: ['cpu'],
    intraOpNumThreads: 2,
    interOpNumThreads: 1,
    logSeverityLevel: 3,
    enableCpuMemArena: false,
  }
  const detector = await InferenceSession.create(modelPath('ch_PP-OCRv4_det_infer'), options)
  const direction = await InferenceSession.create(modelPath('ch_ppocr_mobile_v2.0_cls_infer'), options)
  const data = readFileSync(modelPath('ch_PP-OCRv4_rec_infer'))
  const recognizer = await InferenceSession.create(data, options)
  return { detector, direction, recognizer, alphabet: dictionary(data) }
}
let models: ReturnType<typeof load> | undefined

function input(images: Gray[], width: number, height: number, detect = false) {
  const area = width * height
  const buffer = new Float32Array(images.length * 3 * area)
  const means = detect ? [0.485, 0.456, 0.406] : [0.5, 0.5, 0.5]
  const stds = detect ? [0.229, 0.224, 0.225] : [0.5, 0.5, 0.5]
  for (const [index, image] of images.entries()) {
    const w = detect ? width : Math.min(width, Math.ceil((height * image.width) / image.height))
    const { pixels } = resize(image, w, height)
    for (let channel = 0; channel < 3; channel++) {
      const start = (index * 3 + channel) * area
      for (let y = 0; y < height; y++)
        for (let x = 0; x < w; x++) {
          buffer[start + y * width + x] = (pixels[y * w + x] / 255 - means[channel]) / stds[channel]
        }
    }
  }
  return new Tensor('float32', buffer, [images.length, 3, height, width])
}
async function infer(session: InferenceSession, tensor: Tensor) {
  const outputs = await session.run({ [session.inputNames[0]]: tensor })
  const result = outputs[session.outputNames[0]]
  return { data: result.data as Float32Array, dims: result.dims }
}
// PP-OCR's DB detector emits a probability map. Expand each text contour
// by area / perimeter before cutting out the line for the direction and CTC models.
async function boxes(image: Gray, detector: InferenceSession) {
  const scale = Math.min(1, 960 / Math.max(image.width, image.height))
  const side = (size: number) => Math.max(32, Math.round((size * scale) / 32) * 32)
  const width = side(image.width),
    height = side(image.height)
  const { data } = await infer(detector, input([image], width, height, true))
  const memory = arena()
  try {
    const mask = memory.use(
      cv.matFromArray(
        height,
        width,
        cv.CV_8UC1,
        Uint8Array.from(data, (p) => (p > 0.3 ? 255 : 0)),
      ),
    )
    const contours = memory.use(new cv.MatVector())
    cv.findContours(mask, contours, memory.use(new cv.Mat()), cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE)
    const found: Box[] = []
    for (let i = 0; i < Math.min(1000, contours.size()); i++) {
      const contour = contours.get(i)
      const rect = cv.minAreaRect(contour)
      const bounds = cv.boundingRect(contour)
      contour.delete()
      let w = rect.size.width,
        h = rect.size.height,
        angle = rect.angle
      if (Math.min(w, h) < 3) continue
      if (angle > 45) {
        angle -= 90
        ;[w, h] = [h, w]
      }
      let total = 0,
        count = 0
      for (let y = bounds.y; y < bounds.y + bounds.height; y++)
        for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
          const p = data[y * width + x]
          if (p > 0.3) {
            count++
            total += p
          }
        }
      if (!count || total / count < 0.6) continue
      const pad = (1.5 * w * h) / (w + h)
      found.push({
        x: (rect.center.x * image.width) / width,
        y: (rect.center.y * image.height) / height,
        width: ((w + pad) * image.width) / width,
        height: ((h + pad) * image.height) / height,
        angle,
      })
    }
    return found.sort((a, b) => a.width / a.height - b.width / b.height)
  } finally {
    memory.close()
  }
}
function decodeLine(data: Float32Array, alphabet: string[]) {
  const classes = alphabet.length
  let previous = 0,
    total = 0,
    chars = 0,
    text = ''
  for (let start = 0; start < data.length; start += classes) {
    let best = 0
    for (let i = 1; i < classes; i++) if (data[start + i] > data[start + best]) best = i
    if (best !== 0 && best !== previous) {
      text += alphabet[best]
      total += data[start + best]
      chars++
    }
    previous = best
  }
  return { text: clean(text), score: chars ? total / chars : 0 }
}
async function detect(image: Gray) {
  const { detector, direction, recognizer, alphabet } = await (models ??= load().catch((error) => {
    models = undefined
    throw error
  }))
  const detected = await boxes(image, detector)
  const words: Word[] = []
  const source = matrix(image)
  try {
    for (let i = 0; i < detected.length; i += 6) {
      const group = detected.slice(i, i + 6)
      const crops = group.map((rect) => crop(source, rect))
      const angles = await infer(direction, input(crops, 192, 48))
      for (const [j, line] of crops.entries()) if (angles.data[2 * j + 1] > 0.9) line.pixels.reverse()
      const width = Math.min(1600, Math.max(320, ...crops.map((c) => Math.ceil((48 * c.width) / c.height))))
      const { data, dims } = await infer(recognizer, input(crops, width, 48))
      if (dims[2] !== alphabet.length) throw Error('OCR 模型与字典不匹配')
      const stride = dims[1] * dims[2]
      for (const [j, box] of group.entries()) {
        const line = decodeLine(data.subarray(j * stride, (j + 1) * stride), alphabet)
        if (!line.text || line.score < 0.45) continue
        words.push({
          ...line,
          x: (box.x - box.width / 2) / image.width,
          y: box.y / image.height,
          right: (box.x + box.width / 2) / image.width,
          height: box.height / image.height,
        })
      }
    }
  } finally {
    source.delete()
  }
  return words
}
export async function scanImage(bytes: Uint8Array) {
  const image = await decode(bytes)
  let words = await detect(image)
  const headings = words.filter((w) => /发票号码|开票日期|电子发票/.test(w.text))
  const poor = words.length > 0 && words.reduce((sum, w) => sum + (w.score ?? 0), 0) / words.length < 0.8
  if (headings.length ? headings.every((w) => w.y > 0.55) : poor) {
    const rotated = await detect({ ...image, pixels: image.pixels.slice().reverse() })
    if (rotated.some((w) => /发票号码|开票日期|价税合计|电子客票|行程单/.test(w.text))) {
      words = rotated
      image.pixels.reverse()
    }
  }
  return { words, image }
}
export async function reread(image: Gray, region: Region) {
  const left = Math.floor(region.left * image.width),
    width = Math.floor((region.right - region.left) * image.width)
  const words: Word[] = []
  for (const [start, end] of [
    [0, 0.48],
    [0.48, 1],
  ]) {
    const top = Math.floor((region.top + (region.bottom - region.top) * start) * image.height)
    const height = Math.floor((end - start) * (region.bottom - region.top) * image.height)
    if (Math.min(width, height) < 16) continue
    const band = sharpBand(image, left, top, width, height)
    for (const w of await detect(band))
      words.push({ ...w, y: start + w.y * (end - start), height: w.height * (end - start) })
  }
  return words
}
