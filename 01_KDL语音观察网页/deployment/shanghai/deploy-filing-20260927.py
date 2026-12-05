#!/usr/bin/python3
"""Install the owner's two filing links without renewing ASR or changing evidence."""
import hashlib, json, os, pathlib, subprocess, tarfile, time, urllib.request

new = pathlib.Path('/opt/kdl-observe/releases/filing-20260927-r3')
old = '/opt/kdl-observe/releases/m025-20260918-split'
release_sha = '89a03379e9bf764b0242a0c159f9a005159ea92d0bdf60523b87b815c629ff95'
frontend_sha = 'fcc36218b62ef57634f5917c5ba1f3ce4c4c5291ca886bc36b9b999de5abaa84'
unit = pathlib.Path('/etc/systemd/system/kdl-observe.service')
env = pathlib.Path('/etc/kdl-observe/service.env')
pointer = pathlib.Path('/etc/kdl-observe/release-path')
state = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent == pathlib.Path('/var/lib/kdl/state') and pointer.read_text().strip() == old
assert not new.exists()
old_unit, old_env, old_pointer = unit.read_bytes(), env.read_bytes(), pointer.read_bytes()
assert old.encode() in old_unit

def run(*args):
    return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()

def atomic(path, contents):
    st = path.stat(); temp = path.with_name(path.name + '.filing-next')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, st.st_mode & 0o777)
    with os.fdopen(fd, 'wb') as f:
        f.write(contents); f.flush(); os.fsync(f.fileno())
    os.chown(temp, st.st_uid, st.st_gid); os.replace(temp, path)

def evidence():
    return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in
            [state/'authorization.json', state/'pairing-secret.json', state/'team-members.json', *sorted((state/'dispatch').glob('*.json'))]}

def healthy():
    for _ in range(20):
        try:
            with urllib.request.urlopen('https://kdl-observe.cn/healthz', timeout=2) as r:
                if r.status == 200: return True
        except Exception: pass
        time.sleep(.3)
    return False

run('python3', '/opt/kdl-observe/bin/verify-release.py', old, 'b5bd2fb57c966aedcba932b49b5cfe1cf0d59852615a2c3048930770b24752dc')
newest = max((p.stat().st_mtime for p in (state/'dispatch').glob('*.json')), default=0)
assert time.time() - newest >= 75, 'BUSY_NOT_DEPLOYED'
with tarfile.open('/tmp/kdl-filing-20260927-r3.tgz', 'r:gz') as archive:
    members = archive.getmembers()
    assert all(m.isfile() and not m.name.startswith('/') and '..' not in pathlib.PurePosixPath(m.name).parts for m in members)
    assert len({m.name for m in members}) == len(members)
    new.mkdir(mode=0o755)
    archive.extractall(new, filter='data')
for p in new.rglob('*'):
    os.chown(p, 0, 0); os.chmod(p, 0o755 if p.is_dir() else 0o644)
run('python3', '/opt/kdl-observe/bin/verify-release.py', str(new), release_sha)
before = evidence()
try:
    run('systemctl', 'stop', 'kdl-observe')
    assert evidence() == before
    atomic(unit, old_unit.replace(old.encode(), str(new).encode()))
    atomic(env, old_env.replace(old.encode(), str(new).encode()))
    atomic(pointer, (str(new)+'\n').encode())
    run('systemctl', 'daemon-reload'); run('systemctl', 'start', 'kdl-observe')
    assert healthy() and run('systemctl', 'show', '-p', 'WorkingDirectory', '--value', 'kdl-observe') == str(new)
    assert evidence() == before
    with urllib.request.urlopen('https://kdl-observe.cn/local-transcription.html', timeout=10) as r:
        assert r.headers.get('X-KDL-Build-Sha256') == frontend_sha
    with urllib.request.urlopen('https://kdl-observe.cn/', timeout=10) as r:
        entry = r.read().decode()
        assert '苏ICP备2026067891号-1' in entry and '苏公网安备32041202004240号' in entry
    print(json.dumps({'status':'FILING_DEPLOYED','release':str(new),'cloudCalls':0,
        'preservedDispatches':len(before)-3,'pairingAndAuthorizationUnchanged':True,
        'healthz':200,'frontendSha256':frontend_sha,'previousReleaseRetained':old}))
except Exception:
    run('systemctl','stop','kdl-observe'); atomic(unit,old_unit); atomic(env,old_env); atomic(pointer,old_pointer)
    run('systemctl','daemon-reload'); run('systemctl','start','kdl-observe')
    print(json.dumps({'status':'FILING_FAILED_PREVIOUS_RELEASE_RESTORED','healthy':healthy()}))
    raise SystemExit(1)
