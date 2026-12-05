#!/usr/bin/python3
"""Explicit user-authorized removal of this batch's count cap. No expiry extension."""
import hashlib, json, os, pathlib, subprocess, time, urllib.request

release = '/opt/kdl-observe/releases/m024-20260917-145414-unlimited'
node = '/opt/kdl-observe/tools/node-v24.21.0-linux-x64/bin/node'
state = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent == pathlib.Path('/var/lib/kdl/state')
policy_path = state / 'authorization.json'
unit_path = pathlib.Path('/etc/systemd/system/kdl-observe.service')
env_path = pathlib.Path('/etc/kdl-observe/service.env')
release_path = pathlib.Path('/etc/kdl-observe/release-path')
old_release = release_path.read_text().strip()
assert old_release == '/opt/kdl-observe/releases/m024-20260917-140801'
old_policy_bytes = policy_path.read_bytes()
policy = json.loads(old_policy_bytes)
assert policy['maxCalls'] == 200 and not policy.get('unlimited')
old_unit, old_env = unit_path.read_bytes(), env_path.read_bytes()

def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()

def atomic(path, contents):
    stat = path.stat()
    temp = path.with_name(path.name + '.unlimited-next')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, stat.st_mode & 0o777)
    with os.fdopen(fd, 'wb') as f: f.write(contents); f.flush(); os.fsync(f.fileno())
    os.chown(temp, stat.st_uid, stat.st_gid)
    os.replace(temp, path)

def dispatches():
    return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (state / 'dispatch').glob('*.json')}

def ready():
    for _ in range(30):
        try:
            with urllib.request.urlopen('https://kdl-observe.cn/readyz', timeout=3) as response:
                if response.status == 200: return True
        except Exception: pass
        time.sleep(.5)
    return False

run('python3', '/opt/kdl-observe/bin/verify-release.py', release, 'ef79accd248b8dac623e535e0a0ca8ca759cf96632a9c2eda47d6614d9148446')
# Wait for an idle window before replacing the process. Never reset reservations.
deadline = time.time() + 180
while True:
    files = list((state / 'dispatch').glob('*.json'))
    newest = max((p.stat().st_mtime for p in files), default=0)
    if time.time() - newest >= 75: break
    if time.time() > deadline: raise SystemExit('BUSY_NO_CONFIGURATION_CHANGED')
    time.sleep(2)
before = dispatches()
pair_before = hashlib.sha256((state / 'pairing-secret.json').read_bytes()).hexdigest()
policy['maxCalls'] = None
policy['unlimited'] = True
try:
    run('systemctl', 'stop', 'kdl-observe')
    atomic(policy_path, (json.dumps(policy) + '\n').encode())
    atomic(unit_path, old_unit.replace(old_release.encode(), release.encode()))
    atomic(env_path, old_env.replace(old_release.encode(), release.encode()))
    atomic(release_path, (release + '\n').encode())
    run('systemctl', 'daemon-reload'); run('systemctl', 'start', 'kdl-observe')
    assert ready()
    assert run('systemctl', 'show', '-p', 'WorkingDirectory', '--value', 'kdl-observe') == release
    after = dispatches()
    assert all(after.get(name) == checksum for name, checksum in before.items())
    assert hashlib.sha256((state / 'pairing-secret.json').read_bytes()).hexdigest() == pair_before
    probe = "import {openM024Authorization} from '" + release + "/backend/m024-authorization.mjs'; const a=openM024Authorization(process.argv[1]); console.log(JSON.stringify({unlimited:a.unlimited,uncapped:a.remaining()===Infinity,expiresAt:a.expiresAt}));"
    verified = json.loads(run('runuser', '-u', 'kdl', '--', node, '--input-type=module', '-e', probe, str(state)))
    assert verified['unlimited'] and verified['uncapped'] and verified['expiresAt'] == policy['expiresAt']
    print(json.dumps({'status': 'UNLIMITED_ACTIVE', 'release': release, 'maxCalls': None, 'unlimited': True,
        'usedCalls': len(after), 'expiresAt': policy['expiresAt'], 'priorDispatchesPreserved': len(before),
        'pairingUnchanged': True, 'scope': policy['scope'], 'cloudCallsByThisScript': 0}))
except Exception:
    run('systemctl', 'stop', 'kdl-observe')
    atomic(policy_path, old_policy_bytes); atomic(unit_path, old_unit); atomic(env_path, old_env)
    atomic(release_path, (old_release + '\n').encode())
    run('systemctl', 'daemon-reload'); run('systemctl', 'start', 'kdl-observe')
    print('UNLIMITED_CHANGE_FAILED_ORIGINAL_CONFIGURATION_RESTORED')
    raise SystemExit(1)
