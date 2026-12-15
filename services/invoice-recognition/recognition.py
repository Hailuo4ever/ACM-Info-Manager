"""Local invoice recognition. Compare independent evidence before proposing a total."""
from collections import defaultdict
import re

import fitz

from fields import category, chinese_cents, money, printed_document_number, qr_fields, railway_xml, visible
from layout import Scan, Word, clean, engine, pdf_codes, pdf_words, preview_rows, read_image, regions, reread, section


COMMON = ('type', 'number', 'code', 'date', 'buyer', 'buyerTax', 'seller', 'sellerTax')
LABELS = {'cents': '价税合计', 'netCents': '不含税金额', 'taxCents': '税额', 'number': '发票号码',
          'buyer': '抬头', 'buyerTax': '购方税号', 'date': '开票日期', 'passenger': '旅客姓名'}


def safe_value(key, value):
    if isinstance(value, str):
        if len(value) > 500:
            return None
        # Keep only explicitly labelled identifiers. Free text must never carry document numbers.
        if key not in ('number', 'code', 'originalNumber', 'buyerTax', 'sellerTax', 'ticketNumber'):
            if re.search(r'\d{15}|\d{4,}[*×•]{2,}', value):
                return None
        if key in ('ticketNumber', 'originalNumber') and re.fullmatch(r'\d{17}[\dXx]', value.replace('-', '')):
            return None
    return value


def reconcile(records):
    candidates = defaultdict(list)
    warnings = []
    pages = sorted({page for page, _, _, _ in records})
    bill = dict.fromkeys(COMMON, '')
    bill.update(cents=None, source=records[0][1], pages=pages, evidence={}, warnings=warnings)
    low = set()
    for page, source, values, weak in records:
        for key, value in values.items():
            value = safe_value(key, value)
            if value is None or value == '':
                continue
            evidence = dict(source=source, page=page, value=value)
            if key in weak:
                low.add(key)
            if evidence not in candidates[key]:
                candidates[key].append(evidence)
    for key in (*COMMON, 'cents', 'netCents', 'taxCents'):
        candidates.setdefault(key, [])
    # Uppercase and net + tax are checks, never substitutes for a conflicting printed total.
    for entry in candidates.get('upperAmount', []):
        amount = chinese_cents(entry['value'])
        if amount is not None:
            candidates['cents'].append(dict(value=amount, source='大写金额', page=entry['page']))
    for page, _, values, _ in records:
        if values.get('netCents') is not None and values.get('taxCents') is not None:
            check = dict(value=values['netCents'] + values['taxCents'], source='不含税金额＋税额', page=page)
            if check not in candidates['cents']:
                candidates['cents'].append(check)
    for key, entries in candidates.items():
        distinct = {e['value'] for e in entries}
        sources = {e['source'] for e in entries}
        if not entries:
            status = '未识别'
        elif len(distinct) > 1:
            status = '需复核'
            if key in LABELS:
                warnings.append(LABELS[key] + '来源冲突')
            elif '票面字段来源冲突' not in warnings:
                warnings.append('票面字段来源冲突')
        elif len(sources - {'OCR复读'}) > 1:
            status = '已交叉验证'
        elif key in low:
            status = '需复核'
        else:
            status = '单一来源'
        if entries and not (key == 'cents' and len(distinct) > 1):
            bill[key] = entries[0]['value']
        bill['evidence'][key] = dict(status=status, candidates=entries)
    if not bill['type']:
        bill['type'] = '电子发票'
    if len(pages) > 1:
        warnings.append('同一票号跨页出现，已合并')
    if bill.get('operation') in ('退票', '红字', '改签'):
        warnings.append(bill['operation'] + '票据，请核对金额方向')
    if (bill['cents'] or 0) < 0 or bill.get('refundCents'):
        warnings.append('涉及负数或退款')
    if any(bill['evidence'][key]['status'] != '已交叉验证' and
           any(c['source'].startswith('OCR') for c in candidates[key]) for key in ('number', 'cents')):
        warnings.append('图片识别，请核对票号和金额')
    if candidates['cents'] and all(c['source'] in ('大写金额', '不含税金额＋税额') for c in candidates['cents']):
        warnings.append('缺少小写总额，请核对推算金额')
    bill['uncertain'] = bool(warnings or not bill['number'] or bill['cents'] is None or any(
        v['status'] == '需复核' for v in bill['evidence'].values()))
    bill['suggestedCategory'] = category(bill)
    return bill


def weak_fields(words, values):
    weak = set()
    for word in words:
        if word.score >= .88:
            continue
        for key, value in values.items():
            if value is None or value == '':
                continue
            token = f'{value / 100:.2f}' if isinstance(value, int) else value
            if token in word.text or word.text in token:
                weak.add(key)
    return weak


def complete(values):
    return values.get('number') and values.get('cents') is not None


def needs_scan(page, parts, embedded, codes):
    if not page.parent.is_pdf:
        return True
    # A small logo/QR on an otherwise digital page should not trigger full-page OCR.
    raster = any(fitz.Rect(image['bbox']).get_area() > page.rect.get_area() * .15
                 for image in page.get_image_info())
    for part in parts:
        if part.get('number') in embedded:
            continue
        if part and not complete(part) and not codes:
            return True
        if raster and not (complete(part) and part.get('buyer') and part.get('buyerTax') and part.get('date')):
            return True
    return False


def preview_text(words, invoice):
    rows = preview_rows(words)
    if invoice:
        return rows
    # A document may also contain unrelated pages, such as an order confirmation.
    def redact(line):
        line = re.sub(r'(?:\d\s*){0,14}(?:[*×•]\s*){2,}(\d{3}[\dXx])(?!\d)', r'****\1', line)
        line = re.sub(r'(?<![A-Za-z0-9])(?:\d[\s-]*){14}(?:(?:\d[\s-]*){3})?[\dXx](?![A-Za-z0-9])',
                      '[证件号已隐藏]', line)
        return re.sub(r'((?:身份证号|证件号|护照号)码?:?)\s*[A-Za-z0-9-]{6,}', r'\1[已隐藏]', line)

    return [redact(line) for line in rows]


def page_records(page, index, embedded, single, preview=None):
    words = pdf_words(page) if page.parent.is_pdf else []
    codes = pdf_codes(page) if page.parent.is_pdf else []
    text = ''.join(w.text for w in words)
    scan = None
    rects = regions(words)
    parts = {rect: visible(section(words, rect)) for rect in rects}
    if needs_scan(page, parts.values(), embedded, codes):
        scan = read_image(page)
        if not isinstance(scan, Scan):
            scan = Scan([Word(clean(t), 0, (i+.5)/len(scan), 1, .6/len(scan))
                         for i, t in enumerate(scan)], [], None)
        text += ''.join(w.text for w in scan.words)
        scan_rects = regions(scan.words)
        if len(scan_rects) > len(rects):
            parts = {rect: visible(section(words, rect)) for rect in scan_rects}
        codes.extend(scan.codes)
    records = []
    for rect, pdf in parts.items():
        qr = [qr_fields(raw) for x, y, raw in codes if rect[0] <= x < rect[2] and rect[1] <= y < rect[3]]
        qr = [v for v in qr if v]
        ocr_words = section(scan.words, rect) if scan else []
        ocr = visible(ocr_words) if ocr_words else {}
        weak = weak_fields(ocr_words, ocr)
        second = {}
        hints = any(re.search('发票号码|开票日期|税额|价税合计|旅客姓名', w.text) for w in ocr_words)
        if scan and scan.image is not None and (ocr or hints) and (
                not complete(ocr) or not ocr.get('buyerTax') or weak & {'number', 'cents'}):
            extra = reread(scan, rect)
            second = visible(extra)
            if not ocr and second:
                ocr, weak, second = second, weak_fields(extra, second), {}
        number = pdf.get('number') or ocr.get('number') or (qr[0]['number'] if qr else '')
        xml = embedded.get(number)
        if not xml and single and len(parts) == 1 and len(embedded) == 1:
            xml = next(iter(embedded.values()))
        invoice = xml or pdf or ocr or (qr[0] if qr else None)
        printed_id = ''
        if preview is not None:
            pdf_region = section(words, rect)
            printed = preview_text(pdf_region, invoice)
            if printed:
                preview.append(dict(page=index, source='PDF', rows=printed))
            if ocr_words:
                additional = [row for row in preview_text(ocr_words, invoice) if row not in printed]
                if additional:
                    preview.append(dict(page=index, source='OCR', rows=additional))
            if invoice:
                kind = invoice.get('type')
                printed_id = printed_document_number(pdf_region, kind) or printed_document_number(ocr_words, kind)
        if not invoice:
            continue
        sources = []
        if xml:
            sources.append((index, 'XBRL', xml, set()))
        if pdf:
            sources.append((index, 'PDF', pdf, set()))
        for code in qr:
            sources.append((index, '二维码', code, set()))
        if ocr:
            sources.append((index, 'OCR', ocr, weak))
        if second:
            sources.append((index, 'OCR复读', second, weak_fields(extra, second)))
        records.append((sources, printed_id))
    other = bool(re.search('支付成功|支付凭证|付款成功|交易单号|订单详情|订单编号|订单号|收款凭证|行程清单|预订成功', text))
    return records, other


def recognize(blob, preview=False):
    ext = 'pdf' if blob.startswith(b'%PDF') else 'png' if blob.startswith(b'\x89PNG') else 'jpeg'
    missed, ignored = [], []
    pages = [] if preview else None
    grouped = {}
    printed_ids = {}
    with fitz.open(stream=blob, filetype=ext) as doc:
        embedded = {v['number']: v for v in railway_xml(doc)} if doc.is_pdf else {}
        for index, page in enumerate(doc, 1):
            records, other = page_records(page, index, embedded, len(doc) == 1, pages)
            if not records:
                (ignored if other else missed).append(index)
            for sources, printed_id in records:
                number = next((v['number'] for _, _, v, _ in sources if v.get('number')), '')
                code = next((v['code'] for _, _, v, _ in sources if v.get('code')), '')
                key = (code, number) if number else ('unknown', len(grouped))
                grouped.setdefault(key, []).extend(sources)
                if printed_id:
                    printed_ids.setdefault(key, printed_id)
    invoices = []
    for key, values in grouped.items():
        bill = reconcile(values)
        if key in printed_ids:
            bill['printedId'] = printed_ids[key]
        invoices.append(bill)
    result = {'invoices': invoices, 'missed': missed, 'ignored': ignored}
    if preview:
        result['pages'] = pages
    return result
