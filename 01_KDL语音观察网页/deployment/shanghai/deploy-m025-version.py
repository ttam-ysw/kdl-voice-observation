#!/usr/bin/python3
"""Publish the M025 version label while preserving team access and ASR state."""
import hashlib
import json
import os
import pathlib
import subprocess
import tarfile
import time
import urllib.request

old = '/opt/kdl-observe/releases/m025-renewal-20260928'
new = pathlib.Path('/opt/kdl-observe/releases/m025-v1.0.0-20260928')
expected_old = '9e95e0a701532b2d2fde84a8cf37ef27c327e6a124aa198103272922625b5420'
expected_new = 'fa95672b4a919f72c52acf48a2b3a2f22faa6a13573365ffa215939a63a56db7'
expected_frontend = 'b1db0e021ae6d304279835323db5d8b5cb29f357ec15349950b0b123d9b60fd5'
unit = pathlib.Path('/etc/systemd/system/kdl-observe.service')
env = pathlib.Path('/etc/kdl-observe/service.env')
pointer = pathlib.Path('/etc/kdl-observe/release-path')
state = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent == pathlib.Path('/var/lib/kdl/state')
assert pointer.read_text().strip() == old and not new.exists()
policy = json.loads((state / 'authorization.json').read_text())
assert policy['scope'] == 'kdl-team-classroom-trial' and policy['unlimited'] is True
assert policy['expiresAt'] == '2026-10-05T13:18:41.264291+00:00'

def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def evidence():
    paths = [state / 'authorization.json', state / 'pairing-secret.json',
             state / 'team-members.json', pathlib.Path('/etc/kdl-observe/team-entries.json'),
             *sorted((state / 'dispatch').glob('*.json'))]
    return {str(path): digest(path) for path in paths}

def atomic(path, contents):
    st = path.stat()
    temp = path.with_name(path.name + '.version-next')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, st.st_mode & 0o777)
    with os.fdopen(fd, 'wb') as output:
        output.write(contents)
        output.flush()
        os.fsync(output.fileno())
    os.chown(temp, st.st_uid, st.st_gid)
    os.replace(temp, path)

def fetch(path):
    with urllib.request.urlopen('https://kdl-observe.cn' + path, timeout=5) as response:
        return response.status, response.read(), response.headers

run('python3', '/opt/kdl-observe/bin/verify-release.py', old, expected_old)
with tarfile.open('/tmp/kdl-m025-v1.0.0-20260928.tgz', 'r:gz') as archive:
    members = archive.getmembers()
    assert members and len({member.name for member in members}) == len(members)
    assert all((member.isfile() or member.isdir())
               and not pathlib.PurePosixPath(member.name).is_absolute()
               and '..' not in pathlib.PurePosixPath(member.name).parts for member in members)
    new.mkdir(mode=0o755)
    archive.extractall(new, filter='data')
for path in new.rglob('*'):
    os.chown(path, 0, 0)
    os.chmod(path, 0o755 if path.is_dir() else 0o644)
verified = json.loads(run('python3', '/opt/kdl-observe/bin/verify-release.py', str(new), expected_new))
assert verified['frontendSha256'] == expected_frontend
old_public = json.loads((pathlib.Path(old) / 'public/build-manifest.json').read_text())
new_public = json.loads((new / 'public/build-manifest.json').read_text())
assert set(old_public['files']) == set(new_public['files'])
assert [name for name in old_public['files'] if old_public['files'][name] != new_public['files'][name]] == ['m025-copy.js']
assert 'KDL 语音观察 v1.0.0（团队版）' in (new / 'public/m025-copy.js').read_text()
original = {path: path.read_bytes() for path in [unit, env, pointer]}
assert old.encode() in original[unit] and old.encode() in original[env]
before = evidence()

def preserved():
    after = evidence()
    return all(after.get(path) == checksum for path, checksum in before.items())

deadline = time.time() + 180
while time.time() - max((path.stat().st_mtime for path in (state / 'dispatch').glob('*.json')), default=0) < 75:
    if time.time() > deadline: raise SystemExit('BUSY_NOT_DEPLOYED')
    time.sleep(2)
try:
    run('systemctl', 'stop', 'kdl-observe')
    assert preserved()
    atomic(unit, original[unit].replace(old.encode(), str(new).encode()))
    atomic(env, original[env].replace(old.encode(), str(new).encode()))
    atomic(pointer, (str(new) + '\n').encode())
    run('systemctl', 'daemon-reload')
    run('systemctl', 'start', 'kdl-observe')
    for _ in range(30):
        try:
            if fetch('/readyz')[0] == 200: break
        except Exception: pass
        time.sleep(.5)
    assert fetch('/healthz')[0] == 200 and fetch('/readyz')[0] == 200
    status, body, headers = fetch('/m025-copy.js')
    assert status == 200 and b'v1.0.0' in body
    assert headers.get('X-KDL-Build-Sha256') == expected_frontend
    assert run('systemctl', 'show', '-p', 'WorkingDirectory', '--value', 'kdl-observe') == str(new)
    assert preserved()
    print(json.dumps({'status': 'M025_VERSION_DEPLOYED', 'version': 'v1.0.0',
        'release': str(new), 'frontendSha256': expected_frontend,
        'healthz': 200, 'readyz': 200, 'versionAsset': 200,
        'priorStatePreserved': True, 'dispatchCount': len(list((state / 'dispatch').glob('*.json')))}))
except Exception:
    run('systemctl', 'stop', 'kdl-observe')
    for path, contents in original.items(): atomic(path, contents)
    run('systemctl', 'daemon-reload')
    run('systemctl', 'start', 'kdl-observe')
    print(json.dumps({'status': 'M025_VERSION_FAILED_PREVIOUS_RELEASE_RESTORED',
        'priorStatePreserved': preserved()}))
    raise
