"""Summarize only the final matching public release; keep all earlier reports."""
from pathlib import Path
import json
from html import escape
from PIL import Image, ImageDraw

p=Path(__file__).resolve().parent
build=json.loads((p/'publication-build.json').read_text(encoding='utf-8'))
families={'导航与状态':'navigation-latest.json','课堂与访谈流程':'browser-checks.json','TGMD完整流程':'tgmd-browser-checks.json','工作台与根页面动画':'motion-latest.json','键盘与弹窗焦点':'keyboard-public.json','公网静态发布':'public-checks.json'}
reports={label:json.loads((p/'evidence'/name).read_text(encoding='utf-8')) for label,name in families.items()}
assert all(j['base']==build['url'] and j['archiveSha256']==build['archiveSha256'] and j['failed']==0 for j in reports.values()),'Wait for the final matching public checks.'
local=p/'evidence/navigation/2026-10-30T14-50-35-113Z/report.json'
assert json.loads(local.read_text(encoding='utf-8'))['passed']==158
tables='\n'.join(f"| {label} | {j['passed']} / 0 | [原始结果](evidence/{families[label]}) |" for label,j in reports.items())
screens=[]
for j in reports.values():
    screens.extend(j.get('screens',[]))
tiles=[]
for item in screens:
    name=item['name']
    if name.endswith('-390') or name in ['manage-restored','score-to-report-moving','report-back-to-original-score-moving','materials-back-to-timeline-moving']:
        tiles.append(item)
gallery=['<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>页面与进退动画检查</title><style>body{font:16px system-ui;background:#eef2ef;color:#18232d;margin:24px}main{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:24px}figure{margin:0;background:white;padding:16px;border-radius:16px}img{display:block;max-width:100%;max-height:844px;margin:12px auto}figcaption{overflow-wrap:anywhere}a{color:#175cff}</style><h1>最终版本页面与动画画面</h1><p>虚构资料；浏览器截图不等于实体手机验收。移动画面由浏览器真实动画暂停取帧，未改变业务状态。</p><main>']
for item in screens:
    src=Path(item['path']).relative_to(p).as_posix();gallery.append(f'<figure><figcaption>{escape(item["name"])}</figcaption><a href="{escape(src)}"><img loading="lazy" src="{escape(src)}"></a></figure>')
gallery.append('</main></html>');(p/'gallery.html').write_text(''.join(gallery),encoding='utf-8')
for group in ['tgmd','browser']:
    chosen=[x for x in screens if f'/evidence/{group}/' in Path(x['path']).as_posix() and (x['name'].endswith('-390') if group=='tgmd' else x['name'] in ['observer-home','admin-home','original-cards','class-management','class-materials','class-record-list','interview-timeline','interview-materials','interview-details','teacher-list','class-rosters','my-contribution'])]
    if not chosen:continue
    thumb=Image.new('RGB',(900,540*((len(chosen)+2)//3)),'#eef2ef');draw=ImageDraw.Draw(thumb)
    for i,item in enumerate(chosen):
        picture=Image.open(item['path']).convert('RGB');picture.thumbnail((284,504));x=(i%3)*300+8;y=(i//3)*540+27;thumb.paste(picture,(x,y));draw.text((x,y-20),item['name'],fill='#18232d')
    thumb.save(p/'evidence'/f'{group}-contact-sheet.png')
text=f'''# 本轮导航与状态检查记录

日期：2026-10-30；M028 iteration89；最终独立演示 e7b3。

发布入口：{build['url']}。发布包 SHA-256：`{build['archiveSha256']}`。

## 本轮结果

| 范围 | 通过 / 失败 | 证据 |
| --- | --- | --- |
| 本机最终导航与状态 | 158 / 0 | [本机结果](evidence/navigation/2026-10-30T14-50-35-113Z/report.json) |
{tables}

以上逐套记录，不将本机和公网或先前版本累加。所有公网结果均核对同一发布包哈希与地址。严格前端检查见 [日志](evidence/frontend-stack.log)，最终演示类型与构建见 [typecheck-05](evidence/typecheck-05.log)、[generate-04](evidence/generate-04.log)。演示源码及实际本地导入共91文件前后稳定；804份正式源文件未增删改；c4a2的89份冻结输入仍保持。相关哈希见 evidence 下的 frozen-source-e7b3-final 和 product-source-after 记录。

## 行为与视觉核对

具体路径与返回规则见 [README](README.md)。进入/返回复用原480/300ms动效；本轮补齐创建、名单、评分报告、A4与访谈的层级，并按真实来源返回。保存并恢复的展示状态包含筛选、展开、焦点与滚动；评分、备注与草稿仍由原演示资料存储管理。报告切换学生不会更改原评分来源；已提交创建不会退回成未提交表单。

实际浏览器检查包括320×568、390×844、430×932手机视口，课堂另含1280×900；评分触控区域、侧边留白、底部按钮与页面溢出均核对。逐帧检查覆盖动画中间画面、下拉选择一致性、减少动态效果以及窗口变化时的中断清理。实际页面截图与中间帧见 [画廊](gallery.html)。

## 修正过程与证据边界

初次流程检查保留在14-29时间戳目录：旧断言把新增动画期间的计时当成固定5秒、把已恢复的展开区再次收起，且选择器匹配到了动画镜像。这些断言已按实际可操作页面和状态修正。e7b1、e7b2为中间版本，各自发布包和共创源码快照已保留；e7b2另修正访谈工具直达详情的返回文字，e7b3修正动画镜像的下拉选择。最终结果仅引用本表。

本轮采用真实桌面Chrome及浏览器手机视口模拟，业务资料为虚构演示；没有业务API或额外外部请求。浏览器存储的实际保存/回读已测，不等于后端同步。未测试实体iOS/Android、真实录音、真实供应商或用户验收。页面内返回已覆盖，不扩展为浏览器地址栏后退、跨设备恢复或关浏览器后全部界面状态保证。

仅新增静态演示路径。发布回执确认应用服务、应用配置、其他Nginx配置与旧preview路由保持；各旧演示入口另作哈希检查。没有重启正式采集服务、删除资料或切换正式应用。
'''
(p/'VERIFICATION.md').write_text(text,encoding='utf-8')
print(json.dumps({'public':{k:v['passed'] for k,v in reports.items()},'screens':len(screens),'sha256':build['archiveSha256']},ensure_ascii=False))
