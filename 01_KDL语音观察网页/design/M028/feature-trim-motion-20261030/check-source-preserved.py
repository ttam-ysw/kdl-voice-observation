"""Hash the formal source tree before demo work and verify it afterwards."""
from __future__ import annotations

import argparse
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
APP = REPO / '01_KDL语音观察网页/app'
EVIDENCE = HERE / 'evidence'
BASELINE = EVIDENCE / 'product-source-before.json'
ROOTS = ['frontend-pilot/src', 'frontend-pilot/app', 'frontend', 'backend', 'contracts']
ROOT_FILES = ['package.json', 'package-lock.json', 'frontend-pilot/nuxt.config.ts',
              'frontend-pilot/tsconfig.json', 'frontend-pilot/vite.config.ts']
EXCLUDED_PARTS = {'.git', 'node_modules', 'demos', 'dist', 'generated', '.generated',
                  '.output', '.nuxt', '.demo-build', 'build', 'coverage', 'data', 'state'}
EXTENSIONS = {'.vue', '.ts', '.mts', '.cts', '.js', '.mjs', '.cjs', '.css', '.json', '.html'}


def collect() -> dict[str, str]:
    files: set[Path] = set()
    for root_name in ROOTS:
        root = APP / root_name
        if not root.is_dir():
            raise RuntimeError(f'Missing formal source root: {root_name}')
        for file in root.rglob('*'):
            relative = file.relative_to(APP)
            if any(part in EXCLUDED_PARTS or part.startswith('.env') for part in relative.parts):
                continue
            if file.suffix.lower() in EXTENSIONS and file.is_file():
                if file.is_symlink() or not file.resolve().is_relative_to(APP.resolve()):
                    raise RuntimeError('Formal source contains an unexpected link: ' + str(relative))
                files.add(file)
    files.update(APP / name for name in ROOT_FILES if (APP / name).is_file())
    return {file.relative_to(REPO).as_posix(): hashlib.sha256(file.read_bytes()).hexdigest()
            for file in sorted(files)}


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('mode', choices=['baseline', 'verify'])
    args = parser.parse_args()
    EVIDENCE.mkdir(exist_ok=True)
    current = collect()
    if args.mode == 'baseline':
        with BASELINE.open('x', encoding='utf-8') as out:
            json.dump({'createdAt': datetime.now(timezone.utc).isoformat(), 'roots': ROOTS,
                       'rootFiles': ROOT_FILES, 'excludedParts': sorted(EXCLUDED_PARTS),
                       'files': current}, out, ensure_ascii=False, indent=2)
        print(json.dumps({'status': 'BASELINE_CAPTURED', 'files': len(current)}))
        return
    before = json.loads(BASELINE.read_text(encoding='utf-8'))['files']
    result = {'checked': len(before), 'changed': [p for p in before if p in current and before[p] != current[p]],
              'added': sorted(set(current) - set(before)), 'removed': sorted(set(before) - set(current)),
              'createdAt': datetime.now(timezone.utc).isoformat()}
    result['passed'] = not any(result[k] for k in ['changed', 'added', 'removed'])
    (EVIDENCE / 'product-source-after.json').write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding='utf-8')
    print(json.dumps(result, ensure_ascii=True))
    raise SystemExit(0 if result['passed'] else 1)


if __name__ == '__main__':
    main()
