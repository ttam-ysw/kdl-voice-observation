"""Assemble only this version's complete published-browser evidence."""
from pathlib import Path
import argparse
from datetime import datetime, timezone
import hashlib
import html
import json
import re
import runpy
import zipfile

HERE = Path(__file__).resolve().parent
EVIDENCE = HERE / 'evidence'
REPO = HERE.parents[3]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--source-record', default='frozen-source-b2f6-final.json')
args = parser.parse_args()
assert Path(args.source_record).name == args.source_record and args.source_record.endswith('.json')
load = lambda p: json.loads(p.read_text(encoding='utf-8-sig'))
sha = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
build = load(HERE / 'publication-build.json')
assert build['slug'] == 'feature-trim-refined-20261030-b2f6', 'Only the b2f6 publication can be finalized by these tools.'
assert Path(build['archive']).resolve() == (HERE / (build['slug'] + '.tar.gz')).resolve()
assert sha(Path(build['archive'])) == build['archiveSha256'], 'Local archive changed after preparation.'
assert sha(HERE / build['publisherFile']) == build['publisherSha256'], 'Reviewed publisher changed after preparation.'
classroom = load(EVIDENCE / 'browser-checks.json')
tgmd = load(EVIDENCE / 'tgmd-browser-checks.json')
keyboard = load(EVIDENCE / 'keyboard-public.json')
public = load(EVIDENCE / 'public-checks.json')
for report in [classroom, tgmd, keyboard]:
    assert report['base'] == build['url'], 'Final browser checks must use this exact public URL.'
    assert report['archiveSha256'] == build['archiveSha256'], 'Browser checks refer to another archive.'
    assert report['failed'] == 0 and not report.get('only'), 'A failed or partial journey is not a final result.'
    rows = report.get('results', report.get('checks'))
    assert isinstance(rows, list) and rows and report['passed'] == sum(row['result'] == 'PASSED' for row in rows)
    assert all(row['result'] == 'PASSED' for row in rows), 'Summary count does not cover every browser result.'
assert public['base'] == build['url'] and public['archiveSha256'] == build['archiveSha256'], 'Static checks refer to another publication.'
assert public['failed'] == 0 and public['passed'] == len(public['checks']) and all(row['pass_'] for row in public['checks'])
(EVIDENCE / 'browser-public.json').write_text(json.dumps(classroom, ensure_ascii=False, indent=2), encoding='utf-8')
(EVIDENCE / 'tgmd-browser-public.json').write_text(json.dumps(tgmd, ensure_ascii=False, indent=2), encoding='utf-8')

downloads = []
classroom_folder = Path(classroom['folder'])
for name in ['classroom-export.zip', 'missing-audio-export.zip']:
    file = classroom_folder / name
    with zipfile.ZipFile(file) as archive:
        assert archive.testzip() is None
        assert all(item.flag_bits & 2048 for item in archive.infolist())
        contents = {entry: archive.read(entry).decode('utf-8') for entry in archive.namelist()}
        assert set(contents) == {'课堂文字.txt', '范围与缺失说明.txt', '操作记录.txt'}
        assert 'KDL 虚构演示' in contents['课堂文字.txt']
        assert ('原音全部标记缺失' if name.startswith('missing') else 'closed') in contents['范围与缺失说明.txt']
    downloads.append({'file': name, 'sha256': sha(file), 'crc': 'PASSED', 'utf8Names': True, 'contents': contents})

tgmd_folder = Path(tgmd['folder'])
for name, expected_pages in [('tgmd-report.pdf', 2), ('tgmd-class-report.pdf', 3)]:
    file = tgmd_folder / name
    pdf = file.read_bytes()
    assert pdf.startswith(b'%PDF-')
    pages = len(re.findall(rb'/Type\s*/Page\b', pdf))
    assert pages >= expected_pages, 'The report must include all expected A4 sections.'
    downloads.append({'file': name, 'sha256': sha(file), 'pages': pages, 'bytes': len(pdf)})
for name in ['tgmd-data.xlsx', 'tgmd-page-images.zip']:
    file = tgmd_folder / name
    with zipfile.ZipFile(file) as archive:
        assert archive.testzip() is None
        names = archive.namelist()
        if name.endswith('.xlsx'):
            assert '[Content_Types].xml' in names and 'xl/workbook.xml' in names
        else:
            assert len(names) >= 2
            assert all(entry.endswith('.png') and archive.read(entry).startswith(b'\x89PNG\r\n\x1a\n') for entry in names)
    downloads.append({'file': name, 'sha256': sha(file), 'crc': 'PASSED', 'entries': names})
(EVIDENCE / 'download-checks.json').write_text(json.dumps({'archiveSha256': build['archiveSha256'], 'downloads': downloads}, ensure_ascii=False, indent=2), encoding='utf-8')

source = load(EVIDENCE / 'product-source-after.json')
assert source['passed'] and not any(source[key] for key in ['changed', 'added', 'removed'])
baseline = load(EVIDENCE / 'product-source-before.json')['files']
current_product = runpy.run_path(str(HERE / 'check-source-preserved.py'))['collect']()
assert current_product == baseline and source['checked'] == len(baseline), 'Formal source no longer matches the original baseline.'
frozen_path = EVIDENCE / args.source_record
frozen = load(frozen_path)
assert frozen['kind'] == 'DEMO_AND_LOCAL_IMPORT_SOURCE_CLOSURE' and frozen['files']
source_changes = []
for name, digest in frozen['files'].items():
    file = (REPO / name).resolve()
    assert file.is_relative_to(REPO.resolve()), 'Source record contains a path outside this repository.'
    if not file.is_file() or sha(file) != digest:
        source_changes.append(name)
assert not source_changes, 'Final demo source changed after freezing: ' + repr(source_changes)
source_check = {'createdAt': datetime.now(timezone.utc).isoformat(), 'archiveSha256': build['archiveSha256'], 'sourceRecord': frozen_path.name, 'sourceRecordSha256': sha(frozen_path), 'checked': len(frozen['files']), 'changed': [], 'passed': True}
(EVIDENCE / 'publication-source-check.json').write_text(json.dumps(source_check, ensure_ascii=False, indent=2), encoding='utf-8')
receipt_path = sorted(EVIDENCE.glob('publication-server-*.json'))[-1]
receipt = load(receipt_path)
assert receipt['url'] == build['url'] and receipt['archiveSha256'] == build['archiveSha256']
assert receipt['status'] == 'FICTIONAL_FEATURE_TRIM_DEMO_ONLY_PUBLISHED' and receipt['files'] == build['files']
assert public['receipt'] == receipt_path.name
assert all(receipt[key] is True for key in ['applicationServiceUnchanged', 'applicationConfigUnchanged', 'otherNginxConfigsUnchanged', 'oldPreviewRoutesUnchanged'])

screens = []
for suite, report in [('classroom', classroom), ('tgmd', tgmd)]:
    for screen in report.get('screens', []):
        file = Path(screen['path'])
        assert file.is_file() and file.resolve().is_relative_to(EVIDENCE.resolve())
        screens.append({**screen, 'suite': suite, 'ref': file.relative_to(HERE).as_posix(), 'sha256': sha(file)})
(EVIDENCE / 'screen-index.json').write_text(json.dumps({'base': build['url'], 'archiveSha256': build['archiveSha256'], 'screens': screens, 'meaning': 'Actual UI screenshots for review; automated layout checks do not establish aesthetic acceptance.'}, ensure_ascii=False, indent=2), encoding='utf-8')
cards = []
for screen in screens:
    viewport = screen['viewport']
    label = f"{screen['name']} · {viewport['width']}×{viewport['height']}"
    cards.append(f'<figure><a href="{html.escape(screen["ref"])}"><img loading="lazy" src="{html.escape(screen["ref"])}" alt="{html.escape(label)}"></a><figcaption>{html.escape(label)}</figcaption></figure>')
gallery = '<!doctype html><meta charset="utf-8"><title>本轮实际界面截图</title><style>body{margin:24px;background:#edf1f6;font:14px sans-serif;color:#24354b}main{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:24px}figure{margin:0}img{max-width:100%;max-height:720px;display:block;object-fit:contain;object-position:top;border:1px solid #ccd5df;background:white}figcaption{padding:12px 0;overflow-wrap:anywhere}</style><h1>本轮实际界面截图</h1><p>逐页核对边距、层级与可达性；截图和技术检查不代表用户验收。</p><main>' + ''.join(cards) + '</main>'
(HERE / 'screen-gallery.html').write_text(gallery, encoding='utf-8')

# Keep each prior run and failure intact. Only the exact final reports contribute to publication totals.
history = []
final_runs = {classroom_folder.resolve(), tgmd_folder.resolve()}
for path in sorted(EVIDENCE.rglob('checks.json')):
    report = load(path)
    history.append({'ref': path.relative_to(HERE).as_posix(), 'sha256': sha(path), 'final': path.parent.resolve() in final_runs, 'base': report.get('base'), 'only': report.get('only'), 'passed': report.get('passed'), 'failed': report.get('failed')})
logs = [{'ref': path.relative_to(HERE).as_posix(), 'sha256': sha(path)} for path in sorted(EVIDENCE.rglob('*.log'))]
script_names = ['check-browser.mjs', 'check-tgmd.mjs', 'check-keyboard.mjs', 'check-public.py', 'check-source-preserved.py', 'freeze-source.py', 'finalize-evidence.py', 'build-publication.py', 'publish-demo.py', 'deploy-prepared.ps1', 'serve-demo.mjs']
scripts = [{'ref': name, 'sha256': sha(HERE / name)} for name in script_names]
history_path = EVIDENCE / 'verification-history.json'
history_path.write_text(json.dumps({'runs': history, 'logs': logs, 'scriptsAtFinalization': scripts, 'meaning': 'Prior failures and partial runs are retained; they are not added to final publication totals.'}, ensure_ascii=False, indent=2), encoding='utf-8')
prior_failed = sum(bool(item.get('failed')) for item in history if not item['final'])

text = f'''# 完整精简演示 · 本轮发布记录

2026-10-30，新独立版本已发布。用户要求和页面职责见 [README](README.md)。

- [观察端]({build['url']}?role=observer)
- [管理端]({build['url']}?role=admin)

移除底部三个全局入口，TGMD 只从工作台进入，访谈放回具体课堂。补齐 TGMD 创建、班级名单、老师分工与交接、评分、完成与重开、归档及个人/班级报告。保留原课堂卡片、选择和翻面动画，修复建课上一步、复核确认及来源返回，并逐页调整边距。

| 本轮同版检查 | 结果 | 证据 |
| --- | --- | --- |
| 课堂与访谈公网旅程 | {classroom['passed']} 通过，0 失败 | `evidence/browser-public.json` |
| TGMD 公网完整旅程 | {tgmd['passed']} 通过，0 失败 | `evidence/tgmd-browser-public.json` |
| 键盘与焦点 | {keyboard['passed']} 通过，0 失败 | `evidence/keyboard-public.json` |
| 静态字节、响应头、旧入口与服务 | {public['passed']} 通过，0 失败 | `evidence/public-checks.json` |
| 实际课堂ZIP、TGMD个人/班级PDF、Excel和图片ZIP | 解包、内容与格式检查通过 | `evidence/download-checks.json` |
| 正式源文件保持 | {source['checked']} 文件前后相同，无新增/删除 | `evidence/product-source-before.json`、`evidence/product-source-after.json` |
| 最终演示源码及本地依赖 | {source_check['checked']} 文件与最终冻结记录一致 | `evidence/{frozen_path.name}`、`evidence/publication-source-check.json` |

实际页面截图见 [逐页图集](screen-gallery.html) 和 `evidence/screen-index.json`。自动断言不能证明美观或用户满意。构建和严格检查另见本轮对应日志，不累计旧版本结果。

保留此前 {prior_failed} 次含失败的检查记录，以及全部已有运行目录和日志；索引见 `evidence/verification-history.json`。上表只计入当前发布包的完整公网检查，旧版本、失败或单组排查结果均不累计。

发布包 `{build['slug']}.tar.gz`，SHA-256 `{build['archiveSha256']}`；{len(build['files'])} 个静态文件，共 {build['bytes']} 字节。新目录 `/var/www/kdl-design/{build['slug']}`，回执 `evidence/{receipt_path.name}`。原应用服务、配置、其他网站与旧演示路由保持。

这是虚构资料的可操作前端演示。浏览器保存与文件下载实际执行；录音、账户和跨老师业务使用演示状态，不连接正式数据库或收费云服务。实体手机、真实录音、真实多人后台协作和用户验收未由本轮浏览器检查完成；正式产品功能没有因本轮被删除。
'''
(HERE / 'PUBLICATION.md').write_text(text, encoding='utf-8')
print(json.dumps({'status': 'FINAL_EVIDENCE_COMPLETE', 'url': build['url'], 'classroom': classroom['passed'], 'tgmd': tgmd['passed'], 'screens': len(screens), 'downloads': len(downloads)}, ensure_ascii=True))
