#!/usr/bin/python3
"""Exercise a release-directory switch and rollback without changing data or quota."""
import hashlib, json, pathlib, shutil, subprocess, time, urllib.request

ROOT = pathlib.Path('/opt/kdl-observe/releases')
original = ROOT / 'm024-20260917-140801'
candidate = ROOT / 'm024-20260917-140801-rehearsal'
unit = pathlib.Path('/etc/systemd/system/kdl-observe.service')
state = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent == pathlib.Path('/var/lib/kdl/state')
assert original.resolve().parent == ROOT and candidate.resolve().parent == ROOT
original_unit = unit.read_bytes()
assert str(original).encode() in original_unit and b'rehearsal' not in original_unit
report = {'checks': [], 'cloudCalls': 0, 'limitations': ['Release path switch and rollback use identical verified application bytes; no older incompatible schema was introduced.']}

def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()

def check(name, condition):
    report['checks'].append({'name': name, 'pass': bool(condition)})
    if not condition: raise RuntimeError('CHECK_FAILED')

def fingerprint():
    paths = [state / 'authorization.json', state / 'pairing-secret.json', *sorted((state / 'dispatch').glob('*.json'))]
    return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in paths}

def healthy():
    for attempt in range(40):
        try:
            with urllib.request.urlopen('https://kdl-observe.cn/healthz', timeout=3) as response:
                if response.status == 200: return True
        except Exception: pass
        time.sleep(.5)
    return False

try:
    baseline = fingerprint()
    check('service and auto-start are active', run('systemctl', 'is-active', 'kdl-observe') == 'active' and run('systemctl', 'is-enabled', 'kdl-observe') == 'enabled')
    check('private API configuration is root-only', pathlib.Path('/etc/kdl-observe/service.env').stat().st_mode & 0o777 == 0o600 and pathlib.Path('/etc/kdl-observe/service.env').stat().st_uid == 0)
    pid = run('systemctl', 'show', '-p', 'MainPID', '--value', 'kdl-observe')
    run('systemctl', 'restart', 'kdl-observe')
    check('live restart returns public trusted HTTPS health', healthy())
    check('live restart actually replaces the process', run('systemctl', 'show', '-p', 'MainPID', '--value', 'kdl-observe') != pid)
    check('restart preserves pairing, expiry and consumed quota bytes', fingerprint() == baseline)
    if not candidate.exists(): shutil.copytree(original, candidate)
    verified = json.loads(run('python3', '/opt/kdl-observe/bin/verify-release.py', str(candidate), '4b91a524a330894f219ba0dc822822239f0d9a75308da52736394210e96575e3'))
    check('candidate release has exactly the verified files', verified['files'] == 110)
    unit.write_bytes(original_unit.replace(str(original).encode(), str(candidate).encode()))
    run('systemctl', 'daemon-reload'); run('systemctl', 'restart', 'kdl-observe')
    check('candidate release serves the same public origin', healthy() and str(candidate) in run('systemctl', 'show', '-p', 'WorkingDirectory', '--value', 'kdl-observe'))
    check('release switch preserves pairing and quota', fingerprint() == baseline)
finally:
    if unit.read_bytes() != original_unit:
        unit.write_bytes(original_unit)
        run('systemctl', 'daemon-reload'); run('systemctl', 'restart', 'kdl-observe')
    check('rollback restores original release and trusted HTTPS', healthy() and run('systemctl', 'show', '-p', 'WorkingDirectory', '--value', 'kdl-observe') == str(original))
    check('rollback preserves all authorization and dispatch bytes', fingerprint() == baseline)
    report['passed'] = all(c['pass'] for c in report['checks'])
    print(json.dumps(report))
