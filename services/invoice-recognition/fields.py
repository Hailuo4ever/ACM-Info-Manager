"""Extract typed values from a single invoice region. Never return raw document text."""
from datetime import date
from decimal import Decimal, InvalidOperation
import re

from defusedxml import ElementTree

from layout import clean, lines, row_text


def money(raw, signed=False):
    if not re.fullmatch(r'-?(?:\d{1,3}(?:,\d{3})+|\d{1,9})(?:\.\d{1,2})?', raw):
        return None
    amount = Decimal(raw.replace(',', ''))
    if abs(amount) < 1000000000 and (signed or amount >= 0):
        return int(amount * 100)
    return None


def match(pattern, text):
    found = re.search(pattern, text)
    return found[1] if found else ''


def iso(value):
    digits = re.fullmatch(r'(20\d\d)[年./-]?(\d{1,2})[月./-]?(\d{1,2})日?', value)
    if digits:
        try:
            return date(*map(int, digits.groups())).isoformat()
        except ValueError:
            pass
    return ''


def masked(value):
    last = match(r'[*×•]{2,}([0-9]{3}[0-9X])(?![A-Z0-9])', value.upper())
    return '****' + last if last else ''


def printed_document_number(words, kind):
    """Read the visible passenger cell, including the issuer's original masking."""
    rows = lines(words)
    label = r'(?:身份证|证件|护照)号码?'
    token = r'([A-Za-z0-9*×•·-]{6,32})(?![A-Za-z0-9*×•·-])'
    for index, row in enumerate(rows):
        line = row_text(row)
        value = match(label + r':?\s*' + token, line)
        if value:
            return value
        if index + 1 == len(rows):
            break
        for column, word in enumerate(row):
            if not re.search(label + ':?$', word.text):
                continue
            left = (row[column-1].right + word.x)/2 if column else 0
            right = (word.right + row[column+1].x)/2 if column+1 < len(row) else 1
            cell = row_text([w for w in rows[index+1] if left <= w.x < right])
            if re.fullmatch(token, cell):
                return cell
    if kind in ('铁路电子客票', '航空运输电子客票行程单'):
        for row in rows:
            # Railway tickets typically print the number next to the name, without a label.
            if len(row) >= 2 and name(row[1].text) and re.fullmatch(r'\d{17}[\dXx]|\d{15}', row[0].text):
                return row[0].text
            value = match(r'(?<![A-Za-z0-9])([A-Za-z0-9]*[*×•]{2,}[A-Za-z0-9]{2,})(?![A-Za-z0-9])',
                          row_text(row))
            if value:
                return value
    return ''


def name(value):
    return value if re.fullmatch(r'[\u3400-\u9fffA-Za-z·/.-]{2,60}', value) else ''


def tax_id(value):
    value = value.upper().replace('×', 'X')
    # The number printed in a tax cell can itself be incomplete. Never take a valid-looking suffix.
    return value if re.fullmatch(r'[0-9A-Z]{15,20}', value) else ''


def percent(rate):
    try:
        value = Decimal(rate)
        if value.is_finite() and 0 <= value <= 1:
            return format((value * 100).normalize(), 'f') + '%'
    except InvalidOperation:
        pass
    return ''


DIGITS = '零壹贰叁肆伍陆柒捌玖'
UNITS = {'拾': 10, '佰': 100, '仟': 1000, '万': 10000, '亿': 100000000}
UPPER = rf'([负-]?[{DIGITS}拾佰仟万亿]+[圆元][{DIGITS}角分整正]*)'
DATE = r'(20\d\d[年./-]\d{1,2}[月./-]\d{1,2}日?|20\d{6})'
NUMBER = r'(\d{20}|\d{8})(?!\d)'
AMOUNT = r'(?:CNY|RMB)?¥?(-?[\d,]+(?:\.\d{1,2})?)(?![\d.])'


def chinese_cents(text):
    """Convert a financial uppercase amount, including zero jiao and red invoices."""
    if not re.fullmatch(UPPER, text):
        return None
    whole, fraction = re.split('[元圆]', text.lstrip('负-'))
    if not re.fullmatch(rf'(?:[{DIGITS}]角)?(?:零?[{DIGITS}]分)?[整正]?', fraction):
        return None
    value = section = digit = 0
    for char in whole:
        if char in DIGITS:
            digit = DIGITS.index(char)
        elif char in '万亿':
            value += (section + digit) * UNITS[char]
            section = digit = 0
        else:
            section += (digit or 1) * UNITS[char]
            digit = 0
    total = (value + section + digit) * 100
    for unit, multiplier in [('角', 10), ('分', 1)]:
        part = match(rf'([{DIGITS}]){unit}', fraction)
        if part:
            total += DIGITS.index(part) * multiplier
    return -total if text.startswith(('负', '-')) else total


def railway_xml(document):
    for index in range(document.embfile_count()):
        data = document.embfile_get(index)
        if b'ElectronicInvoiceRailwayETicketNumber' not in data:
            continue
        try:
            root = ElementTree.fromstring(data)
        except (ElementTree.ParseError, ValueError):
            continue
        fields = {node.tag.split('}')[-1]: clean(node.text or '') for node in root.iter()}
        number = fields.get('ElectronicInvoiceRailwayETicketNumber', '')
        if not re.fullmatch(NUMBER, number):
            continue
        values = {key: fields.get(tag, '') for key, tag in {
            'buyer': 'NameOfPurchaser', 'seller': 'IssueParty', 'departure': 'DepartureStation',
            'destination': 'DestinationStation', 'service': 'TrainNumber', 'departureTime': 'DepartureTime',
            'seatClass': 'SeatLevel', 'carriage': 'Carriage', 'seat': 'Seat', 'ticketNumber': 'ETicketNumber',
            'originalNumber': 'OriginalInvoiceNumber',
            'voucherType': 'TypeOfVoucher', 'departurePinyin': 'PhonicsOfDepartureStation',
            'destinationPinyin': 'PhonicsOfDestinationStation', 'airConditioning': 'AirConditioningCharacteristics',
        }.items()}
        values['currency'] = match(r'^(?:iso4217:)?([A-Z]{3})$', fields.get('measure', ''))
        ticket_type = fields.get('TypeOfRailwayTicket', '')
        values['railTicketType'] = {'学': '学生票', '孩': '儿童票'}.get(ticket_type, ticket_type)
        values.update(type='铁路电子客票', number=number, date=iso(fields.get('DateOfIssue', '')),
                      travelDate=iso(fields.get('TravelDate', '')), taxRate=percent(fields.get('TaxRate', '')),
                      buyerTax=tax_id(fields.get('UnifiedSocialCreditCodeOfPurchaser', '')),
                      sellerTax=tax_id(fields.get('IssuePartyCode', '')), passenger=name(fields.get('Name', '')),
                      maskedId=masked(fields.get('IdNumber', '')))
        for key, tag in [('cents', 'Fare'), ('netCents', 'TotalAmountExcludingTax'),
                         ('taxCents', 'TaxAmount'), ('refundCents', 'AmountRefunded')]:
            values[key] = money(fields.get(tag, ''), signed=True)
        business = fields.get('TypeOfBusiness', '')
        values['railBusiness'] = {'售': '售票', '退': '退票', '改': '改签'}.get(business, business)
        values['operation'] = {'退': '退票', '改': '改签'}.get(business, '')
        if business not in ('退', '改'):
            values['fareCents'] = values['cents']
        yield values


def qr_fields(raw):
    parts = clean(raw).split(',')
    if len(parts) < 6 or parts[0] != '01' or not iso(parts[5]):
        return {}
    # The fourth data field in a legacy VAT QR is the pre-tax amount.
    if parts[1] in ('31', '32') and re.fullmatch(r'\d{20}', parts[3]):
        return dict(number=parts[3], cents=money(parts[4], signed=True), date=iso(parts[5]))
    if (parts[1] in ('01', '04', '10') and re.fullmatch(r'\d{10,12}', parts[2])
            and re.fullmatch(r'\d{8}', parts[3])):
        return dict(number=parts[3], code=parts[2], netCents=money(parts[4], signed=True), date=iso(parts[5]))
    return {}


TAX_CELL = re.compile(r'(购买方|购方|销售方|销方)?(?:统一社会)?(?:信用代码(?:/?纳税人识别号)?|(?:纳税人)?识别号|税号):?([A-Za-z0-9×]*)')


def tax_cell(label, value, words):
    # Fonts with different heights can put the label and its value in adjacent layout rows.
    nearby = [w for w in words if w.x > label.x and w.x >= label.right - .02
              and abs(w.y - label.y) < label.height * .6]
    right = label.right
    for word in sorted(nearby, key=lambda w: w.x):
        if word.x - right > (.018 if value else .1) or not re.fullmatch(r'[:A-Za-z0-9×]+', word.text):
            break
        value += word.text.lstrip(':')
        right = word.right
    return tax_id(value)


def parties(rows):
    values = {}
    words = [word for row in rows for word in row]
    for row in rows:
        if any(re.search('项目名称|价税合计|出行人|备注', w.text) for w in row):
            break
        for i, word in enumerate(row):
            label = word.text
            if '证件' in label:
                continue
            party = 'seller' if '销方' in label or '销售方' in label else 'buyer'
            if word.x >= .48 and not re.search('购方|购买方', label) and not (
                    '信用代码' in label and any('购买方名称' in w.text for w in row)):
                party = 'seller'
            cells = TAX_CELL.findall(label)
            for column, (owner, raw) in enumerate(cells):
                # Some scans put both labelled cells in a single text box.
                side = party if len(cells) == 1 else ('buyer' if column == 0 else 'seller')
                if owner:
                    side = 'seller' if owner.startswith('销') else 'buyer'
                value = tax_cell(word, raw, words) if column == len(cells)-1 else tax_id(raw)
                if value:
                    values[side+'Tax'] = value
            if re.match(r'^(?:(?:购买方|销售方|购方|销方)?名称|购买方:|销售方:)', label):
                after = row[i+1].text if i+1 < len(row) and row[i+1].x - word.right < .1 else ''
                value = match(r'(?:名称:?|购买方:|销售方:)([^:]+)', label) or after
                value = re.split(r'销售方名称|统一社会信用代码|纳税人识别号', value)[0]
                if len(value) > 1 and not re.search('名称:|税号:|证件|\d{15}', value):
                    values[party] = value
    return values


def charges(rows, text):
    values = {}
    projects = []
    for row in rows:
        line = ''.join(w.text for w in row)
        if re.search('价税合计|出行人|证件号码', line):
            break
        if '合计' in line or line.count('¥') >= 2:
            totals = re.findall(r'¥(-?[\d,]+\.\d\d)(?!\d)', line)
            if not totals and line.startswith('合计'):
                totals = [w.text for w in row if re.fullmatch(r'-?[\d,]+\.\d\d', w.text)]
            if len(totals) == 2:
                values['netCents'], values['taxCents'] = [money(n, True) for n in totals]
            elif len(totals) == 1 and re.search(r'\*{3}|免税|不征税', line):
                values['netCents'] = money(totals[0], True)
            break
        first = row[0]
        if re.match(r'\*[^*]+\*', first.text):
            projects.append(first.text)
        elif projects and first.x < .15 and re.fullmatch(r'[\u3400-\u9fff*]{1,12}', first.text):
            projects[-1] += first.text
    if projects:
        values['summary'] = '、'.join(dict.fromkeys(projects))[:500]
    rates = [rate for row in rows for word in row for rate in re.findall(r'(?<!\d)\d{1,2}(?:\.\d+)?%', word.text)]
    values['taxRate'] = '、'.join(dict.fromkeys(rates))
    values['taxExempt'] = match(r'(免税|不征税|零税率)', text)
    if not values['taxExempt'] and re.search(r'合计[^\n]*\*{3}', text):
        values['taxExempt'] = '***'
    values['upperAmount'] = match(UPPER, text)
    for key, label in [('netCents', '不含税金额|金额合计'), ('taxCents', '合计税额|税额合计|税额:')]:
        if key not in values:
            values[key] = money(match(rf'(?:{label}):?{AMOUNT}', text), True)
    return values


def itinerary(rows, text, rail):
    values = dict(maskedId=masked(text), passenger=name(match(
        r'(?:旅客姓名|乘机人(?:姓名)?|乘车人(?:姓名)?|旅客|乘客):?([\u3400-\u9fffA-Za-z·/.-]+)', text)))
    for key, label in [('departure', '始发站|出发站|出发地|出发机场|起飞机场'),
                       ('destination', '终到站|到达站|目的地|到达地|到达机场|目的机场'),
                       ('seatClass', '席别|舱位|座席'), ('carriage', '车厢'), ('seat', '座位号|座位')]:
        values[key] = match(rf'(?:{label}):?([^:\n]+?)(?=\n|$|到达站|终到站|到达机场|目的地|座位|航班)', text)
    values['service'] = match(r'(?:车次|航班号?):?([A-Z0-9]{2,9})', text)
    values['ticketNumber'] = match(r'(?:电子客票号码?|电子票号|客票号码?|(?<!发)票号):?([A-Z0-9-]{8,30})', text)
    values['travelDate'] = iso(match(r'(?:乘车|出发|航班|乘机|起飞|旅行)日期:?' + DATE, text))
    values['departureTime'] = match(r'(?:出发时间|起飞时间|\d日):?([0-2]\d:[0-5]\d)', text)
    for key, label in [('fareCents', '票价|票款'), ('fuelCents', '燃油附加费?|燃油费'),
                       ('fundCents', '民航发展基金|机场建设费'), ('refundCents', '退款金额|退还金额|退票款')]:
        values[key] = money(match(rf'(?:{label}):?{AMOUNT}', text), True)
    if not rail:
        # Some itineraries use a row of headings and a second row of numeric values.
        labels = {'票价': 'fareCents', '民航发展基金': 'fundCents', '燃油附加费': 'fuelCents',
                  '合计': 'cents', '航班': 'service', '航班号': 'service', '日期': 'travelDate',
                  '时间': 'departureTime', '舱位': 'seatClass', '旅客姓名': 'passenger',
                  '出发地': 'departure', '目的地': 'destination'}
        for header, row in zip(rows, rows[1:]):
            if sum(w.text in labels for w in header) < 2:
                continue
            for i, word in enumerate(header):
                key = labels.get(word.text)
                if not key or values.get(key):
                    continue
                left = (header[i-1].right + word.x)/2 if i else 0
                right = (word.right + header[i+1].x)/2 if i+1 < len(header) else 1
                cell = ''.join(w.text for w in row if left <= (w.x+w.right)/2 < right)
                if key.endswith('Cents') or key == 'cents':
                    values[key] = money(cell.removeprefix('CNY').removeprefix('¥'), True)
                elif key == 'travelDate':
                    values[key] = iso(cell)
                elif key == 'passenger':
                    values[key] = name(cell)
                elif re.fullmatch(r'[\u3400-\u9fffA-Z0-9:]{1,24}', cell):
                    values[key] = cell
        return values
    for row in rows:
        line = ''.join(w.text for w in row)
        if re.search(r'\d{1,2}:\d{2}开', line):
            values['travelDate'] = iso(match(DATE, line))
            values['carriage'] = match(r'(加?\d{1,2}车)', line)
            values['seat'] = match(r'车([0-9A-Z]+号(?:[上中下]铺)?)', line)
            values['seatClass'] = match(r'(商务座|特等座|[一二]等[座卧]|硬座|软座|无座|[软硬]卧)', line)
        if len(row) >= 3 and re.fullmatch(r'[A-Z]?\d{1,5}', row[1].text):
            if name(row[0].text) and name(row[2].text):
                values.update(departure=row[0].text.removesuffix('站'), service=row[1].text,
                              destination=row[2].text.removesuffix('站'))
        if len(row) == 2 and masked(row[0].text) and name(row[1].text):
            values['passenger'] = row[1].text
    return values


def category(values):
    if values.get('type') == '铁路电子客票':
        return '铁路交通费'
    if values.get('type') == '航空运输电子客票行程单':
        return '飞机票'
    for pattern, result in [('住宿|房费|酒店', '住宿费'), ('参赛|报名|比赛|会务|会议|竞赛', '报名费'),
                            ('客运|出租车|网约车|打车', '市内交通费'), ('餐饮|餐费', '餐费')]:
        if re.search(pattern, values.get('summary', '')):
            return result
    return '其他费用'


def visible(words):
    rows = lines(words)
    text = '\n'.join(''.join(w.text for w in row) for row in rows)
    rail = '铁路电子客票' in text or ('铁路' in text and '票价' in text)
    air = '航空运输电子客票行程单' in text or ('行程单' in text and '航班' in text and '票价' in text)
    number = match(r'(?<!原)(?<!蓝字)发票号码:?\n?' + NUMBER, text)
    identifiers = {w.text for w in words if re.fullmatch(r'\d{20}', w.text)}
    if not number and len(identifiers) == 1 and '价税合计' in text:
        number, = identifiers
    if not (rail or air or '价税合计' in text or (number and re.search('开票日期|发票代码|电子发票|普通发票|税号|小写', text))):
        return {}
    kind = match(r'(增值税专用发票|普通发票|专用发票)', text) or '电子发票'
    if rail or air:
        kind = '铁路电子客票' if rail else '航空运输电子客票行程单'
    values = dict(type=kind, number=number, code=match(r'发票代码:?\n?(\d{10,12})(?!\d)', text),
                  date=iso(match(r'开票日期:?\n?' + DATE, text)),
                  originalNumber=match(r'(?:原(?:蓝字)?发票|蓝字发票)号码?:?' + NUMBER, text))
    values.update(parties(rows))
    values.update(charges(rows, text))
    total = match(r'(?:小写\)?|价税合计|(?<!不)含税金额):?\n?' + AMOUNT, text)
    if rail or air:
        values.update(itinerary(rows, text, rail))
        label = '退票费|改签费|票价' if rail else '合计|总计|实付金额'
        total = total or match(rf'(?:{label}):?{AMOUNT}', text)
    if total or 'cents' not in values:
        values['cents'] = money(total, True)
    if '红字' in text or '红冲' in text or (values['cents'] or 0) < 0:
        values['operation'] = '红字'
    elif re.search('退票费|退款金额|退票款|退票\b', text):
        values['operation'] = '退票'
    elif '改签' in text:
        values['operation'] = '改签'
    for key, label in [('checkIn', '入住'), ('checkOut', '退房|离店')]:
        values[key] = iso(match(rf'(?:{label})(?:时间|日期)?:?' + DATE, text))
    if values['checkIn'] or values['checkOut'] or category(values) == '住宿费':
        values['hotel'] = match(r'(?:酒店名称|住宿地点|入住酒店):([^\n:]+)', text)
    return values
