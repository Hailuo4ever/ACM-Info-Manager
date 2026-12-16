import cv, { type Mat, type Point } from '@techstark/opencv-js'
import sharp from 'sharp'

// Emscripten resolves its thenable to itself. Await the readiness signal only.
export const ready = new Promise<void>((resolve) => {
  if (typeof cv.Mat === 'function') resolve()
  else (cv as typeof cv & { then(cb: () => void): void }).then(() => resolve())
})
export type Gray = { pixels: Uint8Array; width: number; height: number }
export type Box = { x: number; y: number; width: number; height: number; angle: number }

// OpenCV's WASM allocations must be released even on a corrupt image.
export function arena() {
  const allocated: { delete(): void }[] = []
  return {
    use<T extends { delete(): void }>(item: T) {
      allocated.push(item)
      return item
    },
    close() {
      for (const item of allocated.reverse()) item.delete()
    },
  }
}
function pixels(mat: Mat): Gray {
  return { pixels: mat.data.slice(), width: mat.cols, height: mat.rows }
}
export function matrix(image: Gray) {
  return cv.matFromArray(image.height, image.width, cv.CV_8UC1, image.pixels)
}
function rectify(gray: Mat) {
  const memory = arena()
  try {
    const paper = memory.use(new cv.Mat())
    cv.threshold(gray, paper, 0, 255, cv.THRESH_BINARY | cv.THRESH_OTSU)
    const contours = memory.use(new cv.MatVector())
    cv.findContours(paper, contours, memory.use(new cv.Mat()), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
    const size = gray.cols * gray.rows
    for (let i = 0; i < contours.size(); i++) {
      const border = contours.get(i)
      try {
        const area = cv.contourArea(border) / size
        if (area < 0.4 || area > 0.99) continue
        const points = memory.use(new cv.Mat())
        cv.approxPolyDP(border, points, 0.02 * cv.arcLength(border, true), true)
        if (points.rows !== 4 || !cv.isContourConvex(points)) continue
        const corners = Array.from({ length: 4 }, (_, j) => ({
          x: points.data32S[j * 2],
          y: points.data32S[j * 2 + 1],
        }))
        const original = memory.use(gray.clone())
        warp(original, corners, gray)
        break
      } finally {
        border.delete()
      }
    }
  } finally {
    memory.close()
  }
}
function warp(input: Mat, corners: Point[], output: Mat) {
  const memory = arena()
  try {
    const sorted = corners.toSorted((a, b) => a.x - b.x)
    const byY = (a: Point, b: Point) => a.y - b.y
    const [tl, bl] = sorted.slice(0, 2).sort(byY)
    const [tr, br] = sorted.slice(2).sort(byY)
    const src = memory.use(
      cv.matFromArray(
        4,
        1,
        cv.CV_32FC2,
        [tl, tr, br, bl].flatMap((p) => [p.x, p.y]),
      ),
    )
    const w = output.cols - 1,
      h = output.rows - 1
    const dst = memory.use(cv.matFromArray(4, 1, cv.CV_32FC2, [0, 0, w, 0, w, h, 0, h]))
    const transform = memory.use(cv.getPerspectiveTransform(src, dst))
    cv.warpPerspective(
      input,
      output,
      transform,
      new cv.Size(w + 1, h + 1),
      cv.INTER_CUBIC,
      cv.BORDER_REPLICATE,
    )
  } finally {
    memory.close()
  }
}
function straighten(gray: Mat) {
  const memory = arena()
  try {
    const std = memory.use(new cv.Mat())
    cv.meanStdDev(gray, memory.use(new cv.Mat()), std)
    if (std.data64F[0] < 38) memory.use(new cv.CLAHE(2, new cv.Size(8, 8))).apply(gray, gray)
    const ink = memory.use(new cv.Mat())
    cv.threshold(gray, ink, 0, 255, cv.THRESH_BINARY_INV | cv.THRESH_OTSU)
    const longest = Math.max(gray.cols, gray.rows)
    const k = Math.max(3, Math.floor(longest / 95))
    cv.dilate(ink, ink, memory.use(cv.Mat.ones(k, k, cv.CV_8UC1)))
    const contours = memory.use(new cv.MatVector())
    cv.findContours(ink, contours, memory.use(new cv.Mat()), cv.RETR_EXTERNAL, cv.CHAIN_APPROX_SIMPLE)
    const angles: number[] = []
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i)
      const {
        size: { width, height },
        angle,
      } = cv.minAreaRect(contour)
      contour.delete()
      const long = Math.max(width, height)
      if (long > longest * 0.09 && long > 3 * Math.min(width, height))
        angles.push(width >= height ? angle : angle - 90)
    }
    if (!angles.length) return
    if (angles.filter((a) => Math.abs(a) > 60).length > angles.length / 2)
      cv.rotate(gray, gray, cv.ROTATE_90_CLOCKWISE)
    const tilts = angles.map((a) => ((a + 225) % 90) - 45).sort((a, b) => a - b)
    const tilt = (tilts[Math.floor(tilts.length / 2)] + tilts[Math.floor((tilts.length - 1) / 2)]) / 2
    if (Math.abs(tilt) > 0.3 && Math.abs(tilt) < 15) {
      const rotation = memory.use(cv.getRotationMatrix2D(new cv.Point(gray.cols / 2, gray.rows / 2), tilt, 1))
      const original = memory.use(gray.clone())
      cv.warpAffine(
        original,
        gray,
        rotation,
        gray.size(),
        cv.INTER_LINEAR,
        cv.BORDER_CONSTANT,
        new cv.Scalar(255),
      )
    }
  } finally {
    memory.close()
  }
}
export async function decode(bytes: Uint8Array): Promise<Gray> {
  await ready
  const image = sharp(bytes, { limitInputPixels: 48000000 })
    .autoOrient()
    .flatten({ background: 'white' })
    .greyscale()
  const meta = await image.metadata()
  const longest = Math.max(meta.width, meta.height)
  const edge = Math.min(1900, Math.round(longest * 2.25))
  const { data, info } = await image
    .resize(edge, edge, { fit: 'inside' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const gray = matrix({ pixels: data, width: info.width, height: info.height })
  try {
    rectify(gray)
    straighten(gray)
    return pixels(gray)
  } finally {
    gray.delete()
  }
}
export function resize(image: Gray, width: number, height: number) {
  const mat = matrix(image)
  try {
    cv.resize(mat, mat, new cv.Size(width, height))
    return pixels(mat)
  } finally {
    mat.delete()
  }
}
export function crop(image: Mat, box: Box) {
  const width = Math.max(2, Math.round(box.width)),
    height = Math.max(2, Math.round(box.height))
  const out = new cv.Mat(height, width, cv.CV_8UC1)
  try {
    const rect = new cv.RotatedRect(new cv.Point(box.x, box.y), new cv.Size(width, height), box.angle)
    warp(image, cv.RotatedRect.points(rect), out)
    return pixels(out)
  } finally {
    out.delete()
  }
}
export function sharpBand(image: Gray, left: number, top: number, width: number, height: number) {
  const memory = arena()
  try {
    const mat = memory.use(matrix(image))
    const region = memory.use(mat.roi(new cv.Rect(left, top, width, height)))
    const blur = memory.use(new cv.Mat())
    cv.GaussianBlur(region, blur, new cv.Size(0, 0), 2)
    cv.addWeighted(region, 1.8, blur, -0.8, 0, blur)
    cv.resize(blur, blur, new cv.Size(Math.round(width * 1.2), Math.round(height * 1.2)))
    return pixels(blur)
  } finally {
    memory.close()
  }
}
