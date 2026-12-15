"""Offline comparison. Only aggregate scores are printed, even for private samples."""
import argparse
from collections import Counter
from decimal import Decimal
from hashlib import sha256
import importlib.util
import json
from pathlib import Path
import re
from time import perf_counter
import unicodedata

import cv2
from defusedxml import ElementTree
import fitz
import numpy as np


def normalize(value):
    return re.sub(r'\s+', '', unicodedata.normalize('NFKC', str(value)))


def amount(value):
    return int(Decimal(value.replace('¥', '').replace(',', '')) * 100)


def printed_fields(page, words):
    """Reference cells for the local digital VAT template, independent of parser order/QR."""
    cells = [(x/page.rect.width, (y+y1)/(2*page.rect.height), normalize(value))
             for x, y, _, y1, value, *_ in words]
    headers = [y for _, y, value in cells if value == '项目名称']
    if not headers:
        return {}
    top = min(headers)
    fields = {}
    dates = [s for _, y, s in cells if y < top and re.fullmatch(r'20\d\d年\d\d月\d\d日', s)]
    if len(dates) == 1:
        fields['date'] = dates[0]
    for key, left, right in [('buyer', 0, .5), ('seller', .5, .98)]:
        region = [(x, y, s) for x, y, s in cells if left < x < right and y < top and len(s) > 1]
        tax_rows = [y for _, y, s in region if re.search('识别号|信用代码|税号', s)]
        tax = [n for _, y, s in region if any(abs(y - label) < .012 for label in tax_rows)
               for n in re.findall(r'(?<![0-9A-Z])[0-9A-Z]{15,20}(?![0-9A-Z])', s)]
        if len(tax) == 1:
            fields[key + 'Tax'] = tax[0]
        labels = [y for _, y, s in region if s.startswith('名称:')]
        if len(labels) == 1:
            row = ''.join(s for x,y,s in sorted(region) if abs(y-labels[0]) < .012 and x < left+.32)
            fields[key] = row.split('名称:')[-1]
    subtotals = [y for x, y, s in cells if x > .52 and y > top and s.startswith('¥')]
    if not subtotals:
        return fields
    bottom = min(subtotals)
    values = [amount(s) for x, y, s in sorted(cells) if x > .52 and abs(y-bottom) < .012
              and re.fullmatch(r'¥?[0-9,]+\.\d\d', s)]
    if len(values) == 2:
        fields['netCents'], fields['taxCents'] = values
    # Local samples have one item, sometimes repeated as a discount line.
    project = ''.join(s for x, y, s in sorted(cells, key=lambda v: v[1])
                      if x < .165 and top+.002 < y < bottom-.004 and s not in ('合', '计', '合计'))
    if project.startswith('*'):
        half = project[:len(project)//2]
        fields['summary'] = half if half.count('*') >= 2 and half*2 == project else project
    return fields


def pdf_cases(folder, labels):
    seen_files, seen_tickets = set(), set()
    for path in sorted(folder.rglob('*.pdf')):
        if any(name.startswith('.') or name == 'node_modules' for name in path.relative_to(folder).parts):
            continue
        data = path.read_bytes()
        key = sha256(data).hexdigest()
        if key in seen_files:
            continue
        seen_files.add(key)
        with fitz.open(stream=data, filetype='pdf') as doc:
            if doc.needs_pass:
                continue
            tickets = {}
            for index in range(doc.embfile_count()):
                raw = doc.embfile_get(index)
                if b'ElectronicInvoiceRailwayETicketNumber' not in raw:
                    continue
                tags = {node.tag.split('}')[-1]: (node.text or '').strip()
                        for node in ElementTree.fromstring(raw).iter()}
                tickets[tags['ElectronicInvoiceRailwayETicketNumber']] = (raw, tags)
            for page in doc:
                text = normalize(page.get_text())
                reference = labels.get(f'{key}/{page.number + 1}', {})
                attachments = []
                if '价税合计' in text:
                    # Independent reference for the local sample: one isolated 20-digit
                    # word and the currency printed to the right of the 小写 caption.
                    words = page.get_text('words')
                    numbers = [w[4] for w in words if re.fullmatch(r'\d{20}', w[4])]
                    small = page.search_for('小写')
                    values = [normalize(w[4]) for w in words if len(small) == 1 and w[0] > small[0].x1
                              and w[1] < small[0].y1 and w[3] > small[0].y0
                              and re.fullmatch(r'¥?[\d,]+\.\d\d', normalize(w[4]))]
                    if len(numbers) != 1 or len(values) != 1:
                        raise ValueError('票面参照不唯一，请核对样本或更新参照规则')
                    expected = {'number': numbers[0], 'cents': amount(values[0]),
                                **printed_fields(page, words), **reference}
                    group = 'VAT'
                elif '铁路电子客票' in text:
                    found = [key for key in tickets if key in text]
                    if len(found) != 1 or found[0] in seen_tickets:
                        continue
                    number, = found
                    seen_tickets.add(number)
                    attachment, tags = tickets[number]
                    attachments.append(attachment)
                    expected = dict(number=number, cents=amount(tags['Fare']), date=tags['DateOfIssue'],
                                    travelDate=tags['TravelDate'], departure=tags['DepartureStation'],
                                    destination=tags['DestinationStation'], service=tags['TrainNumber'],
                                    departureTime=tags['DepartureTime'], seatClass=tags['SeatLevel'],
                                    seat=tags['Seat'], carriage=tags['Carriage'], ticketNumber=tags['ETicketNumber'],
                                    passenger=tags['Name'], taxCents=amount(tags['TaxAmount']),
                                    netCents=amount(tags['TotalAmountExcludingTax']))
                    expected.update(reference)
                    group = 'railway'
                else:
                    continue
                with fitz.open() as one:
                    one.insert_pdf(doc, from_page=page.number, to_page=page.number)
                    for attachment in attachments:
                        one.embfile_add('ticket.xml', attachment)
                    yield group, expected, one.tobytes()


def image_cases():
    fields = dict(number='26123456789012345678', date='2026-02-05', cents=10600,
                  buyer='示例大学', seller='示例酒店有限公司', buyerTax='91330000123456789X')
    with fitz.open() as doc:
        page = doc.new_page(width=640, height=396)
        lines = [
            (204, 45, '电子发票（普通发票）'), (288, 77, '发票号码：' + fields['number']),
            (372, 100, '开票日期：2026年02月05日'), (22, 141, '购买方名称：示例大学'),
            (340, 141, '销售方名称：示例酒店有限公司'), (22, 169, '纳税人识别号：' + fields['buyerTax']),
            (340, 169, '纳税人识别号：913300003333333333'), (26, 211, '项目名称'), (310, 211, '金额'),
            (438, 211, '税率'), (539, 211, '税额'), (26, 242, '*住宿服务*住宿费'), (310, 242, '100.00'),
            (438, 242, '6%'), (539, 242, '6.00'), (25, 290, '合计'), (310, 290, '￥100.00'),
            (539, 290, '￥6.00'), (22, 337, '价税合计（大写）壹佰零陆元整'), (412, 337, '（小写）￥106.00'),
        ]
        for x, y, text in lines:
            size = 19 if y == 45 else 11 if y == 169 else 13
            bounds = page.insert_text((x, y), text, fontsize=size, fontname='china-s')
            if not bounds:
                raise ValueError('文字超出测试票据边界')
        if not all(value in normalize(page.get_text()) for value in (fields['number'], fields['buyerTax'])):
            raise ValueError('测试票据字段不完整')
        bitmap = page.get_pixmap(matrix=fitz.Matrix(2, 2), colorspace=fitz.csGRAY)
        image = np.frombuffer(bitmap.samples, np.uint8).reshape(bitmap.height, bitmap.width)
    height, width = image.shape
    transform = cv2.getPerspectiveTransform(np.float32([[0, 0], [width, 0], [0, height], [width, height]]),
                                           np.float32([[50, 30], [width-70, 2], [5, height-2], [width-5, height-60]]))
    photo = cv2.warpPerspective(image, transform, (width, height), borderValue=120)
    rotated = cv2.warpAffine(image, cv2.getRotationMatrix2D((width/2, height/2), 5, .88),
                            (width, height), borderValue=255)
    for label, variant in [('clean', image), ('sideways', np.rot90(image)), ('upside_down', np.rot90(image, 2)),
                           ('tilt', rotated), ('perspective', photo), ('blur', cv2.GaussianBlur(image, (7, 7), 1.5)),
                           ('low_resolution', cv2.resize(image, (640, 396)))]:
        yield label, fields, cv2.imencode('.png', variant)[1].tobytes()
    yield 'jpeg', fields, cv2.imencode('.jpg', image, [cv2.IMWRITE_JPEG_QUALITY, 25])[1].tobytes()


def compare(parser, cases):
    scores, seconds = {}, Counter()
    for group, expected, blob in cases:
        start = perf_counter()
        rows = parser.recognize(blob)['invoices']
        seconds[group] += perf_counter() - start
        for key, expected_value in expected.items():
            value = rows[0].get(key) if len(rows) == 1 else None
            if key in ('date', 'travelDate') and value:
                value = re.sub(r'\D', '', value)
                expected_value = re.sub(r'\D', '', expected_value)
            result = 'missing' if value is None or value == '' else (
                'correct' if normalize(value) == normalize(expected_value) else 'wrong')
            scores.setdefault(group, {}).setdefault(key, Counter())[result] += 1
    for group, values in scores.items():
        print(group, f'{seconds[group]:.2f}s', ' '.join(f'{key}={s["correct"]}/{s["missing"]}/{s["wrong"]}'
                                                        for key, s in values.items()))
    if len(scores) > 2:
        total = sum((c for group in scores.values() for c in group.values()), Counter())
        print('all images', dict(total), f'{sum(seconds.values()):.2f}s')


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description='Scores are correct / missing / wrong, by field.')
    cli.add_argument('--root', type=Path)
    cli.add_argument('--labels', type=Path, help='local JSON keyed by file SHA-256 and 1-based page, e.g. hash/2')
    cli.add_argument('--parser', type=Path, default=Path(__file__).with_name('recognition.py'))
    args = cli.parse_args()
    spec = importlib.util.spec_from_file_location('evaluated_recognizer', args.parser)
    parser = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(parser)
    cv2.setLogLevel(1)
    fitz.TOOLS.mupdf_display_errors(False)
    fitz.TOOLS.mupdf_display_warnings(False)
    labels = json.loads(args.labels.read_text(encoding='utf8')) if args.labels else {}
    compare(parser, pdf_cases(args.root, labels) if args.root else image_cases())
