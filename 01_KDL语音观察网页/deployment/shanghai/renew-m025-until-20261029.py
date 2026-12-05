#!/usr/bin/python3
"""Scoped legacy Shanghai renewal. Prepare first; activation retains rollback inputs."""
import datetime as dt
import hashlib
import json
import os
import pathlib
import shutil
import subprocess
import sys
import time
import urllib.error
import urllib.request
import uuid

BASE = pathlib.Path('/opt/kdl-observe/releases/fitness-20261001-v18')
BASE_HASH = '43bb26154d1ae0adcb0c705ef621f45586cccbd6636471bd28aed5c4ea1e69b9'
NEW = pathlib.Path('/opt/kdl-observe/releases/m025-renewal-until-20261029')
WORK = pathlib.Path('/opt/kdl-observe/maintenance/m025-renewal-20261018')
EXPIRY = '2026-10-29T15:59:59.000Z'
NODE = '/opt/kdl-observe/tools/node-v24.21.0-linux-x64/bin/node'
POINTER = pathlib.Path('/etc/kdl-observe/release-path')
UNIT = pathlib.Path('/etc/systemd/system/kdl-observe.service')
ENV = pathlib.Path('/etc/kdl-observe/service.env')
STATE = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert STATE.parent == pathlib.Path('/var/lib/kdl/state')
POLICY = STATE / 'authorization.json'

def run(*args):
    result = subprocess.run(args, capture_output=True, text=True)
    if result.returncode:
        # Never echo an environment file, token, or command argument.
        raise RuntimeError('SUBPROCESS_FAILED: ' + args[0] + ': ' + result.stderr[-1200:])
    return result.stdout.strip()

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def verify(root, expected):
    return json.loads(run('python3', '/opt/kdl-observe/bin/verify-release.py', str(root), expected))

def atomic(path, data):
    stat = path.stat()
    temp = path.with_name(path.name + '.renewal-' + uuid.uuid4().hex)
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, stat.st_mode & 0o777)
    with os.fdopen(fd, 'wb') as output:
        output.write(data)
        output.flush()
        os.fsync(output.fileno())
    os.chown(temp, stat.st_uid, stat.st_gid)
    os.replace(temp, path)
    directory_fd = os.open(path.parent, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(directory_fd)
    finally:
        os.close(directory_fd)

def protected():
    paths = [STATE / 'pairing-secret.json', STATE / 'pairing.json',
             STATE / 'team-members.json', pathlib.Path('/etc/kdl-observe/team-entries.json'),
             *sorted((STATE / 'dispatch').glob('*.json'))]
    return {str(path): digest(path) for path in paths if path.exists()}

def status(path):
    try:
        with urllib.request.urlopen('https://kdl-observe.cn' + path, timeout=5) as response:
            return response.status
    except urllib.error.HTTPError as error:
        return error.code

def checks():
    script = WORK / 'authorization-checks.mjs'
    return run(NODE, str(script), str(NEW))

def prepare():
    assert POINTER.read_text().strip() == str(BASE)
    verify(BASE, BASE_HASH)
    assert not NEW.exists() and not WORK.exists(), 'PREPARATION_ALREADY_EXISTS'
    WORK.mkdir(parents=True, mode=0o700)
    shutil.copytree(BASE, NEW)
    path = NEW / 'backend/m024-authorization.mjs'
    source = path.read_text()
    anchor = '  const previous = value?.previousBatches ?? [];'
    assert source.count(anchor) == 1
    assert source.count('7 * 86400000') == 2
    source = source.replace(anchor, anchor + '\n  // Explicit team grants may cover a calendar month; other grants retain seven days.\n  const maxLifetimeMs = (allowTeam && value?.scope === \'kdl-team-classroom-trial\' ? 31 : 7) * 86400000;')
    source = source.replace('end - start <= 7 * 86400000', 'end - start <= maxLifetimeMs')
    source = source.replace('expires - issued > 7 * 86400000', 'expires - issued > maxLifetimeMs')
    path.write_text(source)
    manifest_path = NEW / 'release-manifest.json'
    manifest = json.loads(manifest_path.read_text())
    manifest['files']['backend/m024-authorization.mjs'] = digest(path)
    manifest['createdAt'] = dt.datetime.now(dt.timezone.utc).isoformat()
    manifest['sha256'] = hashlib.sha256(json.dumps(manifest['files'], ensure_ascii=False, separators=(',', ':')).encode()).hexdigest()
    manifest_path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2) + '\n')
    for file in NEW.rglob('*'):
        os.chown(file, 0, 0)
        os.chmod(file, 0o755 if file.is_dir() else 0o644)
    old_manifest = json.loads((BASE / 'release-manifest.json').read_text())
    assert old_manifest['files'].keys() == manifest['files'].keys()
    changed = [key for key in manifest['files'] if manifest['files'][key] != old_manifest['files'][key]]
    assert changed == ['backend/m024-authorization.mjs']
    result = verify(NEW, manifest['sha256'])
    result.update(status='M025_RENEWAL_PREPARED', changedFiles=changed, expiresAt=EXPIRY)
    (WORK / 'prepared.json').write_text(json.dumps(result, indent=2) + '\n')
    print(json.dumps(result))

def activate():
    assert POINTER.read_text().strip() == str(BASE)
    assert run('systemctl', 'is-active', 'kdl-observe') == 'active'
    verify(BASE, BASE_HASH)
    prepared = json.loads((WORK / 'prepared.json').read_text())
    verify(NEW, prepared['sha256'])
    assert checks() == 'AUTHORIZATION_CHECKS_PASSED=12'
    prior = json.loads(POLICY.read_text())
    assert prior['scope'] == 'kdl-team-classroom-trial' and prior['unlimited'] is True and prior['maxCalls'] is None
    assert prior['expiresAt'] == '2026-10-05T13:18:41.264291+00:00'
    assert status('/healthz') == 200 and status('/readyz') == 503
    original = {path: path.read_bytes() for path in [UNIT, ENV, POINTER, POLICY]}
    assert str(BASE).encode() in original[UNIT] and str(BASE).encode() in original[ENV]
    backup = WORK / 'rollback'
    backup.mkdir(mode=0o700)
    for path, data in original.items():
        target = backup / path.name
        target.write_bytes(data)
        os.chmod(target, 0o600)
    before = protected()
    (WORK / 'protected-before.json').write_text(json.dumps(before, indent=2) + '\n')
    issued = dt.datetime.now(dt.timezone.utc).isoformat()
    history = list(prior.get('previousBatches', [])) + [{key: prior[key] for key in ['batchId', 'issuedAt', 'expiresAt']}]
    renewed = dict(prior, batchId=str(uuid.uuid4()), issuedAt=issued, expiresAt=EXPIRY, previousBatches=history)
    try:
        run('systemctl', 'stop', 'kdl-observe')
        assert run('systemctl', 'show', '-p', 'MainPID', '--value', 'kdl-observe') == '0'
        assert protected() == before
        atomic(POLICY, (json.dumps(renewed, ensure_ascii=False) + '\n').encode())
        probe = "import {openM024Authorization} from '" + str(NEW) + "/backend/m024-authorization.mjs'; const a=openM024Authorization(process.argv[1],{allowTeam:true}); if(a.remaining()!==Infinity || a.expiresAt!==process.argv[2]) throw Error('GRANT_NOT_READY');"
        run(NODE, '--input-type=module', '-e', probe, str(STATE), EXPIRY)
        atomic(UNIT, original[UNIT].replace(str(BASE).encode(), str(NEW).encode()))
        atomic(ENV, original[ENV].replace(str(BASE).encode(), str(NEW).encode()))
        atomic(POINTER, (str(NEW) + '\n').encode())
        run('systemctl', 'daemon-reload')
        run('systemctl', 'start', 'kdl-observe')
        for _ in range(40):
            if status('/readyz') == 200:
                break
            time.sleep(.5)
        assert status('/healthz') == 200 and status('/readyz') == 200
        assert run('systemctl', 'show', '-p', 'WorkingDirectory', '--value', 'kdl-observe') == str(NEW)
        assert protected() == before and json.loads(POLICY.read_text()) == renewed
        verify(NEW, prepared['sha256'])
        result = dict(prepared, status='M025_RENEWED_UNTIL_20261029', issuedAt=issued, unlimited=True,
                      preservedDispatches=len(list((STATE / 'dispatch').glob('*.json'))),
                      priorStatePreserved=True, cloudCallsDuringRenewal=0, healthz=200, readyz=200)
        (WORK / 'activation.json').write_text(json.dumps(result, indent=2) + '\n')
        print(json.dumps(result))
    except Exception:
        run('systemctl', 'stop', 'kdl-observe')
        for path, data in original.items():
            atomic(path, data)
        run('systemctl', 'daemon-reload')
        run('systemctl', 'start', 'kdl-observe')
        print(json.dumps({'status': 'RENEWAL_FAILED_ROLLED_BACK', 'priorStatePreserved': protected() == before}))
        raise

if __name__ == '__main__':
    {'prepare': prepare, 'activate': activate}[sys.argv[1]]()
