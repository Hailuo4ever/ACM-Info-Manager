import json
import unittest
from unittest.mock import patch

import fitz

from recognition import money, recognize
from fields import chinese_cents, parties, printed_document_number, qr_fields, tax_id
from layout import Word


def ticket(number='00000000000000000001', total='39.80'):
    return [
        f'发票号码：{number}',
        '开票日期：2026年02月05日',
        '购买方名称：示例大学',
        '统一社会信用代码：123456789012345678',
        f'价税合计（小写）￥{total}',
    ]


def example(*pages, xml=None):
    with fitz.open() as document:
        for lines in pages:
            page = document.new_page(width=740, height=520)
            for index, line in enumerate(lines):
                page.insert_text((36, 48 + index * 42), line, fontname='china-s', fontsize=22)
        if xml:
            document.embfile_add('rail.xml', xml.encode())
        return document.tobytes()


class RecognitionTests(unittest.TestCase):
    def test_money(self):
        self.assertEqual(money('1,001.09'), 100109)
        self.assertEqual(money('0.1'), 10)
        for raw in ('', '0.009', 'NaN', '-1.2'):
            self.assertIsNone(money(raw))

    def test_embedded_ticket(self):
        xml = """<ticket xmlns="urn:example">
          <ElectronicInvoiceRailwayETicketNumber>00000000000000000001</ElectronicInvoiceRailwayETicketNumber>
          <NameOfPurchaser>示例大学</NameOfPurchaser>
          <Fare>39.80</Fare>
        </ticket>"""
        bill, = recognize(example(ticket(), xml=xml))['invoices']
        self.assertEqual((bill['source'], bill['buyer'], bill['cents']), ('XBRL', '示例大学', 3980))

    def test_multiple_tickets_and_pages(self):
        second = ticket('00000000000000000002', '21.05')
        for blob in (example(ticket() + second), example(ticket(), second)):
            rows = recognize(blob)['invoices']
            self.assertEqual([r['cents'] for r in rows], [3980, 2105])
            self.assertEqual(rows[0]['buyerTax'], '123456789012345678')
            self.assertEqual(rows[1]['number'], '00000000000000000002')

    def test_repeated_invoice_and_conflict(self):
        row, = recognize(example(ticket(), ticket()))['invoices']
        self.assertEqual(row['pages'], [1, 2])
        self.assertEqual(row['cents'], 3980)
        row, = recognize(example(ticket(), ticket(total='23.00'), ticket()))['invoices']
        self.assertIsNone(row['cents'])
        self.assertTrue(row['uncertain'])

    def test_partial_pdf(self):
        result = recognize(example(ticket(), ['此页仅供说明']))
        self.assertEqual(result['missed'], [2])
        self.assertEqual(len(result['invoices']), 1)

    def test_raster_fallback(self):
        with fitz.open(stream=example(ticket()), filetype='pdf') as document:
            image = document[0].get_pixmap().tobytes('png')
        with patch('recognition.read_image', return_value=ticket()) as ocr:
            bill, = recognize(image)['invoices']
            ocr.assert_called_once()
            self.assertTrue(bill['uncertain'])
            self.assertEqual((bill['source'], bill['cents']), ('OCR', 3980))

    def test_uppercase_and_arithmetic(self):
        self.assertEqual(chinese_cents('壹万零贰拾元零伍分'), 1002005)
        self.assertEqual(chinese_cents('负叁拾玖圆捌角整'), -3980)
        lines = ticket()[:-1] + ['不含税金额：￥38.00', '税额：￥1.80',
                                '价税合计（大写）叁拾玖元捌角', '（小写）￥39.80']
        bill, = recognize(example(lines))['invoices']
        self.assertEqual((bill['netCents'], bill['taxCents'], bill['cents']), (3800, 180, 3980))
        self.assertEqual(bill['evidence']['cents']['status'], '已交叉验证')
        lines[-1] = '（小写）￥38.00'
        bill, = recognize(example(lines))['invoices']
        self.assertIsNone(bill['cents'])
        self.assertEqual(bill['evidence']['cents']['status'], '需复核')
        self.assertTrue(bill['uncertain'])

    def test_qr_and_not_an_invoice(self):
        self.assertEqual(qr_fields('https://example.org/order'), {})
        self.assertEqual(qr_fields('01,01,1234567890,12345678,9.00,20260401')['netCents'], 900)
        code = '01,32,,00000000000000000001,40.80,20260205'
        with patch('recognition.pdf_codes', return_value=[(.1, .1, code)]):
            bill, = recognize(example(ticket()))['invoices']
            self.assertIsNone(bill['cents'])
            self.assertEqual(bill['evidence']['number']['status'], '已交叉验证')
            self.assertEqual({e['value'] for e in bill['evidence']['cents']['candidates']}, {3980, 4080})
        result = recognize(example(['订单详情', '订单号：12345678901234567890', '申请发票'],
                                   ticket(), ['付款成功', '领取电子发票'], ['未知']))
        self.assertEqual((result['ignored'], result['missed'], len(result['invoices'])), ([1, 3], [4], 1))

    def test_side_by_side(self):
        with fitz.open() as document:
            page = document.new_page(width=1200, height=450)
            for start, lines in [(16, ticket()), (616, ticket('00000000000000000002', '65.01'))]:
                for i, line in enumerate(lines):
                    page.insert_text((start, 50+i*42), line, fontname='china-s', fontsize=18)
            result = recognize(document.tobytes())
        self.assertEqual([b['cents'] for b in result['invoices']], [3980, 6501])

    def test_tax_cells_keep_entire_printed_numbers_on_their_own_side(self):
        buyer, seller = '12345678901234567', '91330000333333333X'
        label = '统一社会信用代码/纳税人识别号:'
        left = Word(label, .05, .315, .26, .02)
        right = Word(label, .53, .315, .74, .02)
        values = [Word(buyer, .25, .313, .46, .04), Word(seller, .73, .313, .95, .04)]
        self.assertEqual(parties([values, [left, right]]), {'buyerTax': buyer, 'sellerTax': seller})
        self.assertEqual(parties([[left, right, values[1]]]), {'sellerTax': seller})
        suffix = Word('A', .462, .313, .478, .04)
        self.assertEqual(parties([[left, values[0], suffix, right, values[1]]])['buyerTax'], buyer + 'A')
        combined = Word(f'购方税号:{buyer}销方税号:{seller}', .05, .313, .95, .04)
        self.assertEqual(parties([[combined]]), {'buyerTax': buyer, 'sellerTax': seller})
        self.assertEqual(parties([[combined._replace(text=label+buyer+label+seller)]]),
                         {'buyerTax': buyer, 'sellerTax': seller})
        for length in (15, 17, 18, 20):
            self.assertEqual(tax_id('1' * length), '1' * length)
        self.assertEqual(tax_id('1' * 21), '')

    def test_privacy_rail_refund_and_conflict(self):
        xml = '''<ticket><ElectronicInvoiceRailwayETicketNumber>00000000000000000001</ElectronicInvoiceRailwayETicketNumber>
          <TravelDate>2026-02-07</TravelDate><TypeOfBusiness>退</TypeOfBusiness>
          <TrainNumber>G111</TrainNumber><Name>测试甲</Name><IdNumber>{}</IdNumber><Fare>45.00</Fare></ticket>'''
        for identity, last in [('110101200001011234', None), ('110101****123X', '****123X')]:
            lines = ticket()[:-1] + ['铁路电子客票', '退票费：￥39.80', '证件号码：'+identity]
            blob = example(lines, xml=xml.format(identity))
            bill, = recognize(blob)['invoices']
            self.assertNotIn(identity, json.dumps(bill, ensure_ascii=False))
            self.assertEqual(bill.get('maskedId'), last)
            preview = recognize(blob, preview=True)
            self.assertEqual(preview['invoices'][0]['printedId'], identity)
            self.assertIn('证件号码:' + identity, preview['pages'][0]['rows'])
            self.assertIsNone(bill['cents'])
            self.assertEqual((bill['operation'], bill['passenger'], bill['travelDate']), ('退票', '测试甲', '2026-02-07'))
            self.assertEqual(bill['suggestedCategory'], '铁路交通费')

    def test_airline_itinerary(self):
        lines = ['航空运输电子客票行程单', '发票号码：00000000000000000001', '开票日期：2026年01月19日',
                 '旅客姓名：测试乙', '出发机场：甲机场', '到达机场：乙机场', '航班号：CA1234', '乘机日期：2026-02-05',
                 '票价：￥100.00', '民航发展基金：￥50.00', '燃油附加费：￥30.00', '合计：￥180.00']
        bill, = recognize(example(lines))['invoices']
        self.assertEqual((bill['fareCents'], bill['fuelCents'], bill['fundCents'], bill['cents']),
                         (10000, 3000, 5000, 18000))
        self.assertEqual((bill['departure'], bill['destination'], bill['service'], bill['passenger']),
                         ('甲机场', '乙机场', 'CA1234', '测试乙'))
        self.assertEqual((bill['date'], bill['travelDate']), ('2026-01-19', '2026-02-05'))
        self.assertEqual(bill['suggestedCategory'], '飞机票')

    def test_hotel_red_and_trip_table(self):
        identity = '110101200001011234'
        lines = ticket(total='-39.80')[:-1] + ['*住宿服务*住宿费', '入住日期：2026/02/02', '退房日期：2026/02/04',
                   '原发票号码：99999999999999999999', '证件号码：' + identity, '价税合计（小写）￥-39.80']
        bill, = recognize(example(lines))['invoices']
        self.assertEqual((bill['checkIn'], bill['checkOut'], bill['suggestedCategory']), ('2026-02-02','2026-02-04','住宿费'))
        self.assertEqual((bill['cents'], bill['operation'], bill['originalNumber']), (-3980,'红字','9'*20))
        self.assertNotIn(identity, json.dumps(bill, ensure_ascii=False))
        self.assertTrue(bill['uncertain'])

    def test_ocr_fills_partial_text_layer(self):
        with patch('recognition.read_image', return_value=ticket()) as ocr:
            bill, = recognize(example(ticket()[:-1]))['invoices']
            ocr.assert_called_once()
        self.assertEqual(bill['cents'], 3980)
        self.assertEqual(bill['evidence']['cents']['candidates'][0]['source'], 'OCR')

    def test_preview_includes_other_visible_fields_by_page_without_storing_raw_text(self):
        lines = ticket()[:-1] + ['*会展服务*报名费', '价税合计（小写）￥39.80', '备注：校赛报名', '开票人：测试']
        blob = example(lines, ['行程清单', '证件号码：110101200001011234', '手机号：测试号码'])
        self.assertNotIn('pages', recognize(blob))
        result = recognize(blob, preview=True)
        first, second = result['pages']
        self.assertEqual((first['page'], second['page']), (1, 2))
        self.assertIn('开票人:测试', first['rows'])
        self.assertIn('备注:校赛报名', first['rows'])
        self.assertIn('统一社会信用代码:123456789012345678', first['rows'])
        self.assertIn('行程清单', second['rows'])
        self.assertNotIn('110101200001011234', json.dumps(result))
        with fitz.open(stream=blob, filetype='pdf') as doc:
            image = doc[0].get_pixmap().tobytes('png')
        with patch('recognition.read_image', return_value=lines+['证件号码：110101 200001011234']):
            preview = recognize(image, preview=True)
            page, = preview['pages']
        self.assertEqual(page['source'], 'OCR')
        self.assertIn('开票人:测试', page['rows'])
        self.assertEqual(preview['invoices'][0]['printedId'], '110101200001011234')

    def test_printed_ids_follow_each_ticket_and_prefer_paper_over_metadata(self):
        xml = '''<ticket><ElectronicInvoiceRailwayETicketNumber>00000000000000000001</ElectronicInvoiceRailwayETicketNumber>
          <IdNumber>110101200001011234</IdNumber><Fare>39.80</Fare></ticket>'''
        first = ticket() + ['铁路电子客票', '1101012000****1234 测试甲']
        second = ticket('00000000000000000002') + ['护照号码：E12***56']
        blob = example(first, second, xml=xml)
        preview = recognize(blob, preview=True)
        self.assertEqual([b['printedId'] for b in preview['invoices']], ['1101012000****1234', 'E12***56'])
        self.assertNotIn('110101200001011234', json.dumps(preview))
        self.assertNotIn('printedId', json.dumps(recognize(blob)))

    def test_printed_id_stops_before_the_next_column(self):
        for prefix in ('证件号码:', ''):
            row = [Word(prefix+'110101****1234', .05, .35, .35, .04), Word('LEE', .42, .35, .52, .04)]
            self.assertEqual(printed_document_number(row, '铁路电子客票'), '110101****1234')

    def test_preview_railway_additional_details(self):
        xml = '''<ticket><ElectronicInvoiceRailwayETicketNumber>00000000000000000001</ElectronicInvoiceRailwayETicketNumber>
          <TypeOfBusiness>售</TypeOfBusiness><TypeOfRailwayTicket>学</TypeOfRailwayTicket>
          <AirConditioningCharacteristics>新空调</AirConditioningCharacteristics>
          <PhonicsOfDepartureStation>Jia</PhonicsOfDepartureStation>
          <PhonicsOfDestinationStation>Yi</PhonicsOfDestinationStation>
          <measure>iso4217:CNY</measure><Fare>39.80</Fare></ticket>'''
        bill, = recognize(example(ticket(), xml=xml), preview=True)['invoices']
        self.assertEqual((bill['railBusiness'], bill['railTicketType'], bill['airConditioning']),
                         ('售票', '学生票', '新空调'))
        self.assertEqual((bill['departurePinyin'], bill['destinationPinyin'], bill['currency']), ('Jia', 'Yi', 'CNY'))


if __name__ == '__main__':
    unittest.main()
