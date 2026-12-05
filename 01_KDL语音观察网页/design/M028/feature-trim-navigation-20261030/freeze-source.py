"""Record the demo sources and their local import closure, excluding generated directories."""
from pathlib import Path
import argparse
import hashlib
import json
import re
import sys

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
SOURCE = ROOT / '01_KDL语音观察网页/app/frontend-pilot/demos/feature-trim-navigation-20261030'
EXCLUDED = {'.demo-build', '.output', '.nuxt', 'node_modules', 'dist'}
parser = argparse.ArgumentParser()
parser.add_argument('--record', default='frozen-source.json')
parser.add_argument('--verify', action='store_true')
args = parser.parse_args()
assert Path(args.record).name == args.record and args.record.endswith('.json'), 'Use a JSON filename inside evidence.'
TARGET = HERE / 'evidence' / args.record
def sha(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()
def relative(path):
    return path.relative_to(ROOT).as_posix()
def resolve(base, name):
    path = base / name.split('?')[0]
    for candidate in [path, *(Path(str(path)+ext) for ext in ['.ts','.js','.mjs','.json','.vue','.css']), path/'index.ts', path/'index.js']:
        if candidate.is_file():
            candidate = candidate.resolve()
            if candidate.is_relative_to(ROOT):
                return candidate
    return None

if args.verify:
    before = json.loads(TARGET.read_text(encoding='utf-8'))
    changed = [name for name, digest in before['files'].items() if not (ROOT/name).is_file() or sha(ROOT/name) != digest]
    result = {'checked':len(before['files']), 'changed':changed, 'passed':not changed}
    TARGET.with_name(TARGET.stem+'-check.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
    print(json.dumps(result,ensure_ascii=True))
    raise SystemExit(bool(changed))

assert not TARGET.exists(), 'Do not replace a frozen source record; verify or save a new version.'
queue = [p.resolve() for p in SOURCE.rglob('*') if not any(part in EXCLUDED for part in p.relative_to(SOURCE).parts) and p.is_file()]
queue += [ROOT/'01_KDL语音观察网页/app/package.json',ROOT/'01_KDL语音观察网页/app/package-lock.json']
seen = set()
while queue:
    path = queue.pop()
    if path in seen:
        continue
    seen.add(path)
    if path.suffix not in {'.vue','.ts','.js','.mjs','.css'}:
        continue
    content = path.read_text(encoding='utf-8')
    names = re.findall(r'''(?:from\s*|import\s*(?:\(\s*)?|@import\s*)['"](\.[^'"]+)['"]''', content)
    names += re.findall(r'''(?:src\s*=\s*|url\(\s*)['"](\.[^'"]+)['"]''', content)
    for name in names:
        dependency = resolve(path.parent,name)
        if dependency and dependency not in seen:
            queue.append(dependency)
record = {'kind':'DEMO_AND_LOCAL_IMPORT_SOURCE_CLOSURE','files':{relative(path):sha(path) for path in sorted(seen)},'excluded':sorted(EXCLUDED),'meaning':'Actual selected source bytes and local imports; package lock pins external dependencies. Not user acceptance.'}
TARGET.write_text(json.dumps(record,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'files':len(seen),'ref':relative(TARGET)},ensure_ascii=True))
