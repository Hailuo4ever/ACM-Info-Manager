"""Keep positions through PDF extraction, scan alignment and ticket splitting."""
from functools import lru_cache
import re
from typing import NamedTuple
import unicodedata

import cv2
import fitz
import numpy as np

cv2.setNumThreads(1)
cv2.setLogLevel(1)


def clean(text):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', text)).replace('−', '-')


class Word(NamedTuple):
    text: str
    x: float  # left, vertical center, right, height, relative to page
    y: float
    right: float
    height: float
    score: float = 1.0


def pdf_words(page):
    width, height = page.cropbox.width, page.cropbox.height
    return [Word(clean(text), x / width, (y + y1) / (2 * height), x1 / width, (y1 - y) / height)
            for x, y, x1, y1, text, *_ in page.get_text('words') if clean(text)]


def lines(words):
    rows = []
    for word in sorted(words, key=lambda w: w.y):
        if not rows or word.y - rows[-1][0].y > .56 * max(rows[-1][0].height, word.height):
            rows.append([])
        rows[-1].append(word)
    return [sorted(row, key=lambda w: w.x) for row in rows]


def row_text(row):
    """Group nearby fragments into cells while keeping unrelated columns apart."""
    cells = []
    for i, word in enumerate(row):
        if not i or word.x - row[i-1].right > .018:
            cells.append(word.text)
        else:
            cells[-1] += word.text
    return '　'.join(cells)


def preview_rows(words):
    return [row_text(row) for row in lines(words)]


def regions(words):
    """A row of invoice headers defines columns. The next row starts a new band."""
    headers = [w for w in words if re.search(r'(?<!原)(?<!蓝字)发票号码', w.text)]
    if len(headers) < 2:
        return [(0, 0, 1, 1)]
    bands = []
    for word in sorted(headers, key=lambda w: w.y):
        if not bands or word.y - bands[-1][0].y > max(.04, word.height):
            bands.append([])
        bands[-1].append(word)
    tops = [0] + [row[0].y - row[0].height * .8 for row in bands[1:]] + [1]
    result = []
    for row, top, bottom in zip(bands, tops, tops[1:]):
        for col in range(len(row)):
            result.append((col / len(row), top, (col + 1) / len(row), bottom))
    return result


def section(words, rect):
    x0, y0, x1, y1 = rect
    return [w._replace(x=(w.x - x0) / (x1 - x0), right=(w.right - x0) / (x1 - x0))
            for w in words if x0 <= (w.x + w.right) / 2 < x1 and y0 <= w.y < y1]


def qr_values(image):
    detector = cv2.QRCodeDetector()
    try:
        ok, data, points, _ = detector.detectAndDecodeMulti(image)
        if not ok or not any(data):
            value, points, _ = detector.detectAndDecode(image)
            if not value:
                return []
            data = [value]
        return [(float(p[:, 0].mean()) / image.shape[1], float(p[:, 1].mean()) / image.shape[0], value)
                for p, value in zip(points, data) if value.startswith('01,')]
    except (cv2.error, UnicodeError):
        return []


def pdf_codes(page):
    codes = []
    for image in page.get_image_info():
        box = fitz.Rect(image['bbox'])
        if image['width'] < 55 or abs(image['width'] - image['height']) > 6 or box.is_empty:
            continue
        scale = min(6, 380 / max(box.width, box.height))
        pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), clip=box * page.rotation_matrix,
                              colorspace=fitz.csGRAY, alpha=False)
        if not pix.width or not pix.height:
            continue
        gray = np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width)
        padded = cv2.copyMakeBorder(gray, 30, 30, 30, 30, cv2.BORDER_CONSTANT, value=255)
        for _, _, raw in qr_values(padded):
            codes.append(((box.x0 + box.x1) / (2 * page.cropbox.width),
                          (box.y0 + box.y1) / (2 * page.cropbox.height), raw))
    return codes


@lru_cache(maxsize=1)
def engine():
    from paddleocr import PaddleOCR
    return PaddleOCR(lang='ch', use_gpu=False, show_log=False, use_angle_cls=True, cpu_threads=2)


def straighten(gray):
    height, width = gray.shape
    # Rectify the paper outline if all four corners are visible.
    _, paper = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    contours, _ = cv2.findContours(paper, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    if contours:
        border = max(contours, key=cv2.contourArea)
        polygon = cv2.approxPolyDP(border, .02 * cv2.arcLength(border, True), True)
        if len(polygon) == 4 and cv2.isContourConvex(polygon) and .4 < cv2.contourArea(polygon) / gray.size < .99:
            points = polygon[:, 0].astype('float32')
            points = np.roll(points, -points.sum(axis=1).argmin(), axis=0)
            target = np.float32([[0, 0], [0, height-1], [width-1, height-1], [width-1, 0]])
            gray = cv2.warpPerspective(gray, cv2.getPerspectiveTransform(points, target), (width, height))
    if np.std(gray) < 38:
        gray = cv2.createCLAHE(clipLimit=2).apply(gray)
    # Long connected text lines give a more stable angle than the entire ink bounding box.
    ink = cv2.threshold(gray, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)[1]
    kernel = max(3, max(width, height) // 95)
    connected = cv2.dilate(ink, np.ones((kernel, kernel), np.uint8))
    angles = []
    for contour in cv2.findContours(connected, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0]:
        _, (w, h), angle = cv2.minAreaRect(contour)
        if max(w, h) > max(width, height) * .09 and max(w, h) > 3 * min(w, h):
            angles.append(angle if w >= h else angle - 90)
    if angles:
        if sum(abs(a) > 60 for a in angles) > len(angles) / 2:
            gray = cv2.rotate(gray, cv2.ROTATE_90_CLOCKWISE)
            height, width = gray.shape
        tilt = np.median([(a + 45) % 90 - 45 for a in angles])
        if .3 < abs(tilt) < 15:
            rotation = cv2.getRotationMatrix2D((width / 2, height / 2), tilt, 1)
            gray = cv2.warpAffine(gray, rotation, (width, height), borderValue=255)
    return gray


def detect(gray):
    h, w = gray.shape
    blocks = engine().ocr(cv2.cvtColor(gray, cv2.COLOR_GRAY2BGR), cls=True)[0] or []
    words = []
    for points, (text, score) in blocks:
        if score < .45 or not clean(text):
            continue
        x, y, width, height = cv2.boundingRect(np.float32(points))
        words.append(Word(clean(text), x / w, (y + height / 2) / h, (x + width) / w, height / h, float(score)))
    return words


class Scan(NamedTuple):
    words: list
    codes: list
    image: np.ndarray


def read_image(page):
    scale = min(3, 1900 / max(page.rect.width, page.rect.height))
    pix = page.get_pixmap(matrix=fitz.Matrix(scale, scale), colorspace=fitz.csGRAY, alpha=False)
    gray = straighten(np.frombuffer(pix.samples, np.uint8).reshape(pix.height, pix.width))
    words = detect(gray)
    header = [w.y for w in words if re.search('发票号码|开票日期|电子发票', w.text)]
    poor_read = words and sum(w.score for w in words) / len(words) < .8
    if (header and min(header) > .55) or (not header and poor_read):
        other = cv2.rotate(gray, cv2.ROTATE_180)
        rotated = detect(other)
        if any(re.search('发票号码|开票日期|价税合计|电子客票|行程单', w.text) for w in rotated):
            words, gray = rotated, other
    return Scan(words, qr_values(gray), gray)


def reread(scan, rect):
    """Re-run only the heading and total bands, at a different contrast and scale."""
    x0, y0, x1, y1 = rect
    h, w = scan.image.shape
    result = []
    for start, end in [(0, .48), (.48, 1)]:
        top = y0 + (y1 - y0) * start
        bottom = y0 + (y1 - y0) * end
        crop = scan.image[int(h*top):int(h*bottom), int(w*x0):int(w*x1)]
        if min(crop.shape) < 16:
            continue
        sharp = cv2.addWeighted(crop, 1.8, cv2.GaussianBlur(crop, (0, 0), 2), -.8, 0)
        for word in detect(cv2.resize(sharp, None, fx=1.2, fy=1.2)):
            result.append(word._replace(y=start + word.y * (end-start), height=word.height * (end-start)))
    return result
