#!/usr/bin/python3
import hashlib, json, pathlib, sys
root = pathlib.Path(sys.argv[1]).resolve(strict=True)
expected = sys.argv[2]
manifest = json.loads((root / 'release-manifest.json').read_text())
files = manifest['files']
summary = hashlib.sha256(json.dumps(files, ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
if summary != expected or manifest['sha256'] != expected: raise SystemExit('RELEASE_MANIFEST_MISMATCH')
actual = set()
for path in root.rglob('*'):
    if path.is_symlink(): raise SystemExit('RELEASE_LINK_REJECTED')
    if path.is_file(): actual.add(path.relative_to(root).as_posix())
if actual != set(files) | {'release-manifest.json'}: raise SystemExit('RELEASE_FILE_SET_MISMATCH')
for name, checksum in files.items():
    path = root / name
    if not path.resolve().is_relative_to(root): raise SystemExit('RELEASE_PATH_INVALID')
    if hashlib.sha256(path.read_bytes()).hexdigest() != checksum: raise SystemExit('RELEASE_FILE_MISMATCH')
print(json.dumps({'status':'RELEASE_VERIFIED','files':len(files),'sha256':expected,'frontendSha256':manifest['frontendSha256']}))
