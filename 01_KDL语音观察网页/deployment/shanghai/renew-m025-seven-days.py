#!/usr/bin/python3
"""Renew the existing unlimited team ASR grant for seven days without touching prior dispatches."""
import datetime as dt
import hashlib
import json
import os
import pathlib
import subprocess
import tarfile
import time
import urllib.request
import uuid

old = '/opt/kdl-observe/releases/filing-20260927-r3'
new = pathlib.Path('/opt/kdl-observe/releases/m025-renewal-20260928')
archive_path = '/tmp/kdl-m025-renewal-20260928.tgz'
expected = '9e95e0a701532b2d2fde84a8cf37ef27c327e6a124aa198103272922625b5420'
unit = pathlib.Path('/etc/systemd/system/kdl-observe.service')
env = pathlib.Path('/etc/kdl-observe/service.env')
pointer = pathlib.Path('/etc/kdl-observe/release-path')
state = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent == pathlib.Path('/var/lib/kdl/state')
assert pointer.read_text().strip() == old
policy_path = state / 'authorization.json'
prior = json.loads(policy_path.read_text())
assert prior['version'] == 'kdl.m024.authorization.v1'
assert prior['scope'] == 'kdl-team-classroom-trial'
assert prior['unlimited'] is True and prior['maxCalls'] is None
assert prior['expiresAt'] == '2026-09-24T14:16:31.401737+00:00'
assert not prior.get('previousBatches')
assert len(list((state / 'dispatch').glob('*.json'))) == 327

def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def atomic(path, contents):
    st = path.stat()
    temp = path.with_name(path.name + '.renewal-next')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, st.st_mode & 0o777)
    with os.fdopen(fd, 'wb') as output:
        output.write(contents)
        output.flush()
        os.fsync(output.fileno())
    os.chown(temp, st.st_uid, st.st_gid)
    os.replace(temp, path)

def evidence():
    paths = [state / 'pairing-secret.json', state / 'team-members.json',
             *sorted((state / 'dispatch').glob('*.json'))]
    return {p.name: digest(p) for p in paths}

def status(path):
    try:
        with urllib.request.urlopen('https://kdl-observe.cn' + path, timeout=3) as response:
            return response.status
    except Exception:
        return None

run('python3', '/opt/kdl-observe/bin/verify-release.py', old,
    '89a03379e9bf764b0242a0c159f9a005159ea92d0bdf60523b87b815c629ff95')
if not new.exists():
    with tarfile.open(archive_path, 'r:gz') as archive:
        members = archive.getmembers()
        assert members and len({m.name for m in members}) == len(members)
        assert all((m.isfile() or m.isdir()) and not pathlib.PurePosixPath(m.name).is_absolute()
                   and '..' not in pathlib.PurePosixPath(m.name).parts for m in members)
        new.mkdir(mode=0o755)
        archive.extractall(new, filter='data')
    for path in new.rglob('*'):
        os.chown(path, 0, 0)
        os.chmod(path, 0o755 if path.is_dir() else 0o644)
run('python3', '/opt/kdl-observe/bin/verify-release.py', str(new), expected)
assert status('/healthz') == 200 and status('/readyz') is None
original = {path: path.read_bytes() for path in [unit, env, pointer, policy_path]}
before = evidence()
assert old.encode() in original[unit] and old.encode() in original[env]
issued = dt.datetime.now(dt.timezone.utc)
renewed = dict(prior, batchId=str(uuid.uuid4()), issuedAt=issued.isoformat(),
               expiresAt=(issued + dt.timedelta(days=7)).isoformat(),
               previousBatches=[{key: prior[key] for key in ['batchId', 'issuedAt', 'expiresAt']}])
try:
    run('systemctl', 'stop', 'kdl-observe')
    assert evidence() == before
    atomic(policy_path, (json.dumps(renewed, ensure_ascii=False) + '\n').encode())
    probe = "import {openM024Authorization} from '" + str(new) + "/backend/m024-authorization.mjs'; const a=openM024Authorization(process.argv[1],{allowTeam:true}); if(a.remaining()!==Infinity) throw Error('NOT_UNLIMITED');"
    run('/opt/kdl-observe/tools/node-v24.21.0-linux-x64/bin/node', '--input-type=module', '-e', probe, str(state))
    atomic(unit, original[unit].replace(old.encode(), str(new).encode()))
    atomic(env, original[env].replace(old.encode(), str(new).encode()))
    atomic(pointer, (str(new) + '\n').encode())
    run('systemctl', 'daemon-reload')
    run('systemctl', 'start', 'kdl-observe')
    for _ in range(30):
        if status('/readyz') == 200: break
        time.sleep(.5)
    assert status('/healthz') == 200 and status('/readyz') == 200
    assert run('systemctl', 'show', '-p', 'WorkingDirectory', '--value', 'kdl-observe') == str(new)
    assert evidence() == before
    assert json.loads(policy_path.read_text()) == renewed
    print(json.dumps({'status': 'M025_ASR_RENEWED', 'release': str(new),
        'issuedAt': renewed['issuedAt'], 'expiresAt': renewed['expiresAt'],
        'unlimited': True, 'preservedDispatches': 327, 'cloudCallsThisChange': 0,
        'healthz': 200, 'readyz': 200, 'frontendSha256': 'fcc36218b62ef57634f5917c5ba1f3ce4c4c5291ca886bc36b9b999de5abaa84'}))
except Exception:
    run('systemctl', 'stop', 'kdl-observe')
    for path, contents in original.items(): atomic(path, contents)
    run('systemctl', 'daemon-reload')
    run('systemctl', 'start', 'kdl-observe')
    print(json.dumps({'status': 'M025_RENEWAL_FAILED_PREVIOUS_GRANT_RESTORED',
                      'healthz': status('/healthz'), 'oldDispatchesPreserved': evidence() == before}))
    raise
