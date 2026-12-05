import json
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

out = Path(__file__).resolve().parent.parent / 'evidence/cards-attendance'
checks = []
ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}


def check(name, passed):
    assert passed, name
    checks.append({'name': name, 'pass': True})


def parse(name):
    with zipfile.ZipFile(out / name) as archive:
        check(name + ' ZIP integrity', archive.testzip() is None)
        workbook = ET.fromstring(archive.read('xl/workbook.xml'))
        sheet = ET.fromstring(archive.read('xl/worksheets/sheet1.xml'))
        rows = [[''.join(cell.itertext()) for cell in row]
                for row in sheet.findall('s:sheetData/s:row', ns)]
        return workbook, sheet, rows


w1, s1, r1 = parse('attendance-first.xlsx')
w2, s2, r2 = parse('attendance-second.xlsx')
ws, ss, scores = parse('scores.xlsx')
check('attendance sheet names explicit', all(w.find('s:sheets/s:sheet', ns).attrib['name'] == '课堂签到表' for w in [w1, w2]))
check('first class summary 34 people 9 signed 25 absent', r1[1] == ['名单人数', '34', '已签到', '9', '未签到', '25'])
check('first class all rows correctly attributed', len(r1) == 38 and all(r[0] == '虚构第一课' for r in r1[4:]))
check('first class status counts', sum(r[-1] == '已签到' for r in r1[4:]) == 9 and sum(r[-1] == '未签到' for r in r1[4:]) == 25)
check('second class independent empty summary', r2[1] == ['名单人数', '36', '已签到', '0', '未签到', '36'])
check('second class has only second class attribution', len(r2) == 40 and all(r[0] == '虚构第二课' and r[-1] == '未签到' for r in r2[4:]))
check('attendance header freeze A5', s1.find('s:sheetViews/s:sheetView/s:pane', ns).attrib['topLeftCell'] == 'A5')
check('attendance filter excludes summary', s1.find('s:autoFilter', ns).attrib['ref'] == 'A4:H38')
check('unified score columns no dataset', scores[0][0] == '课堂' and not any('前测' in str(x) or '后测' in str(x) for r in scores for x in r))
check('score export has seven projects and nine signed', len(scores) == 10 and len(scores[0]) == 14)
check('unified saved values and reverted history reflected', scores[1][6] == '4:30' and scores[1][10:] == ['3:15', '9.5', '245', '已同步'])
(out / 'export-verification.json').write_text(json.dumps({'passed': len(checks), 'checks': checks}, ensure_ascii=False, indent=2), encoding='utf-8')
print(json.dumps({'passed': len(checks)}))
