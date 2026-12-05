"""Read-only local links/anchors and protected-file audit for this maintenance."""
import hashlib
import json
import re
from pathlib import Path
from urllib.parse import unquote

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[4]
FILES = [
    'AGENTS.md', 'README.md', 'KDL语音观察网页-项目目标与实施计划.md',
    '01_KDL语音观察网页/app/README.md',
    '01_KDL语音观察网页/docs/project-history/有效决策索引.md',
    '01_KDL语音观察网页/docs/project-history/长期技术规划与共创技能复核-20261018.md',
    '02_AI共创开发工具/UI资源库/AGENTS.md', '02_AI共创开发工具/UI资源库/页面设计规则.md',
    '02_AI共创开发工具/co-creation-mcp/README.md',
    '02_AI共创开发工具/co-creation-mcp/skills/co-creation-workflow/SKILL.md',
    '02_AI共创开发工具/co-creation-mcp/skills/co-creation-workflow/references/records.md',
    '02_AI共创开发工具/co-creation-mcp/skills/co-creation-workflow/references/ui-design.md',
]
def slug(text):
    return re.sub(r'[^\w\- ]', '', text.lower()).replace(' ', '-')

links, errors = [], []
for name in FILES:
    path = ROOT / name
    body = path.read_text(encoding='utf-8-sig')
    body = re.sub(r'(?m)^(```|~~~).*?\n[\s\S]*?^\1\s*$', '', body)
    for match in re.finditer(r'(?<!!)\[[^\]\n]+\]\(([^)\n]+)\)', body):
        target = match.group(1).strip().strip('<>')
        if re.match(r'^[a-zA-Z][a-zA-Z0-9+.-]*:', target):
            continue
        location, _, anchor = unquote(target).partition('#')
        resolved = (path.parent / location).resolve() if location else path
        item = {'file': name, 'target': target, 'exists': resolved.exists()}
        if not resolved.exists():
            errors.append(item)
        elif anchor and resolved.is_file() and resolved.suffix == '.md':
            text = resolved.read_text(encoding='utf-8-sig')
            headings = [slug(heading.rstrip('#').strip()) for heading in re.findall(r'^#{1,6}\s+(.+)$', text, re.M)]
            item['anchorExists'] = anchor in headings
            if not item['anchorExists']: errors.append(item)
        links.append(item)

protected = json.loads((HERE / 'protected-before.json').read_text(encoding='utf-8-sig'))
for item in protected:
    item['after'] = hashlib.sha256((ROOT / item['path']).read_bytes()).hexdigest().upper()
    item['unchanged'] = item['after'] == item['sha256']
result = {'files': len(FILES), 'localLinks': len(links), 'errors': errors, 'protectedFiles': protected,
          'protectedUnchanged': all(item['unchanged'] for item in protected), 'links': links}
(HERE / 'guidance-audit.json').write_text(json.dumps(result, ensure_ascii=False, indent=2)+'\n', encoding='utf-8')
print(json.dumps({k: result[k] for k in ['files','localLinks','errors','protectedUnchanged']}, ensure_ascii=False))
if errors or not result['protectedUnchanged']: raise SystemExit(1)
