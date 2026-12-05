"""Build a finite image-only publication, excluding all source and real data."""
from pathlib import Path
import hashlib
import json
import tarfile

root = Path(__file__).resolve().parent
screens = [
    ("01", "recording", "录音中"),
    ("02", "paused", "暂停访谈"),
    ("03", "edit", "修改文字与发言人"),
    ("04", "list", "访谈记录"),
    ("05", "ended", "访谈结束"),
    ("06", "archive", "资料与导出"),
    ("07", "offline", "断网时继续录音"),
    ("08", "recovery", "原音保存失败"),
    ("09", "admin", "管理端资料"),
    ("10", "transcript", "转写结果待核对"),
    ("11", "leave", "离开录音页")
]
boards = ["01-main-flow.png", "02-materials-flow.png", "03-exception-states.png"]
files = boards + ["screen-" + n + "-" + slug + ".png" for n, slug, _ in screens]
html = """<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex,nofollow,noarchive"><title>访谈精简效果图</title>
<style>
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:#eef3f0;color:#172b39;font-family:system-ui,-apple-system,"Microsoft YaHei",sans-serif}
header{padding:24px 20px 18px;max-width:600px;margin:auto}h1{font-size:24px;margin:8px 0 12px}p{font-size:14px;line-height:1.8;color:#64776c;margin:8px 0}
small{font-size:12px;color:#248641}nav{display:flex;flex-wrap:wrap;gap:8px;margin:16px 0}nav a,.overview a{display:inline-flex;align-items:center;justify-content:center;min-height:44px;padding:10px 14px;background:#fff;border:1px solid #dce5df;border-radius:10px;color:#155eef;text-decoration:none;font-size:14px}
main{max-width:600px;margin:auto;padding:0 16px 24px}section{margin:16px 0 32px;scroll-margin-top:16px}h2{font-size:18px;margin:0 0 12px;display:flex;justify-content:space-between;align-items:center}h2 a{color:#155eef;font-size:12px;font-weight:400;padding:12px 0 12px 16px}
img{display:block;width:100%;height:auto;border-radius:18px;border:1px solid #d6dfd8;box-shadow:0 7px 22px #253d3010}section>a{display:block}.overview{padding:8px 0 16px;display:flex;gap:8px;flex-wrap:wrap}footer{text-align:center;color:#708277;font-size:12px;padding:12px 16px 30px;line-height:1.8}
@media(min-width:600px){section img{max-width:390px;margin:auto}h2{max-width:390px;margin:0 auto 12px}}
@media(prefers-reduced-motion:reduce){html{scroll-behavior:auto}}
</style>
<header id="top"><small>KDL · 访谈设计稿</small><h1>访谈，做减法。</h1>
<p>同一人连续讲话放在一个对话框，换人才新开。<br>点图片可放大，长按可保存到手机。</p>
<nav><a href="#s01">录音</a><a href="#s03">改字与改人</a><a href="#s06">导出</a><a href="#s07">异常状态</a></nav>
<div class="overview"><a href="01-main-flow.png">主界面合图</a><a href="02-materials-flow.png">资料合图</a><a href="03-exception-states.png">异常合图</a></div></header><main>
"""
for index, (number, slug, title) in enumerate(screens):
    filename = "screen-" + number + "-" + slug + ".png"
    loading = "eager" if index == 0 else "lazy"
    html += ('<section id="s' + number + '"><h2>' + number + ' · ' + title +
             '<a href="#top">顶部</a></h2><a href="' + filename + '"><img src="' +
             filename + '" alt="' + title + '" width="780" height="1688" loading="' +
             loading + '" decoding="async"></a></section>\n')
html += "</main><footer>这是静态设计效果图，示例资料均为虚构。<br>未替换正在使用的访谈程序。</footer></html>"
gallery = root / "images-mobile.html"
gallery.write_text(html, encoding="utf-8")
archive = root / "interview-images-20261026.tar.gz"
with tarfile.open(archive, "w:gz") as tar:
    tar.add(gallery, arcname="index.html")
    for name in files:
        tar.add(root / name, arcname=name)
result = {"archive": str(archive), "sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
          "publicPrefix": "https://preview.kdl-observe.cn/design/interview-20261026-6f7c92a1/",
          "files": ["index.html"] + files}
(root / "image-publication-build.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
print(json.dumps(result, ensure_ascii=False))
