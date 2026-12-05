#!/usr/bin/python3
import concurrent.futures, hashlib, json, pathlib, urllib.request, urllib.error
origin = 'https://kdl-observe.cn'
release = pathlib.Path(pathlib.Path('/etc/kdl-observe/release-path').read_text().strip())
assert release.resolve().parent == pathlib.Path('/opt/kdl-observe/releases')
manifest = json.loads((release / 'public/build-manifest.json').read_text())
def asset(item):
    name, expected = item
    with urllib.request.urlopen(origin + '/' + name, timeout=20) as r:
        return r.status == 200 and hashlib.sha256(r.read()).hexdigest() == expected
with concurrent.futures.ThreadPoolExecutor(max_workers=4) as pool:
    results = list(pool.map(asset, manifest['files'].items()))
checks = [{'name': 'all public frontend assets match accepted hashes', 'pass': all(results), 'count': len(results)}]
for path in ['/service.env', '/state/pairing.json', '/backend/m024-authorization.mjs', '/.git/config', '/api/v1/asr/jobs/00000000-0000-4000-8000-000000000000']:
    try:
        req = urllib.request.Request(origin + path, headers={'Origin': origin})
        with urllib.request.urlopen(req, timeout=10) as r: status = r.status
    except urllib.error.HTTPError as e: status = e.code
    checks.append({'name': 'unpaired access denied ' + path, 'pass': status in (401, 403, 404), 'status': status})
with urllib.request.urlopen(origin + '/readyz', timeout=10) as r:
    checks.append({'name': 'public readiness exposes only a boolean', 'pass': r.status == 200 and json.loads(r.read()) == {'ok': True}})
print(json.dumps({'checks': checks, 'passed': all(c['pass'] for c in checks), 'cloudCalls': 0}))
