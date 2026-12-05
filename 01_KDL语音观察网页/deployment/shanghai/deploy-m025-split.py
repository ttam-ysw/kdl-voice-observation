#!/usr/bin/python3
"""Switch this authorized repair release; retain pairing, policy, and dispatches."""
import hashlib, json, os, pathlib, subprocess, time, urllib.request
new = '/opt/kdl-observe/releases/m025-20260918-split'
expected_old = '/opt/kdl-observe/releases/m025-20260918-team-final'
unit = pathlib.Path('/etc/systemd/system/kdl-observe.service')
env = pathlib.Path('/etc/kdl-observe/service.env')
pointer = pathlib.Path('/etc/kdl-observe/release-path')
state = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent == pathlib.Path('/var/lib/kdl/state') and pointer.read_text().strip() == expected_old
old_unit, old_env, old_pointer = unit.read_bytes(), env.read_bytes(), pointer.read_bytes()
def run(*args): return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()
def atomic(path, contents):
    st = path.stat(); temp = path.with_name(path.name + '.audio-stop-next')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, st.st_mode & 0o777)
    with os.fdopen(fd, 'wb') as f: f.write(contents); f.flush(); os.fsync(f.fileno())
    os.chown(temp, st.st_uid, st.st_gid); os.replace(temp, path)
def evidence():
    return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in
            [state/'authorization.json', state/'pairing-secret.json', state/'team-members.json', *sorted((state/'dispatch').glob('*.json'))]}
def healthy():
    for _ in range(30):
        try:
            with urllib.request.urlopen('https://kdl-observe.cn/readyz', timeout=3) as r:
                if r.status == 200: return True
        except Exception: pass
        time.sleep(.5)
    return False
run('python3', '/opt/kdl-observe/bin/verify-release.py', new, 'b5bd2fb57c966aedcba932b49b5cfe1cf0d59852615a2c3048930770b24752dc')
deadline = time.time() + 180
while True:
    newest = max((p.stat().st_mtime for p in (state/'dispatch').glob('*.json')), default=0)
    if time.time() - newest >= 75: break
    if time.time() >= deadline: raise SystemExit('BUSY_NOT_DEPLOYED')
    time.sleep(2)
before = evidence()
try:
    run('systemctl', 'stop', 'kdl-observe')
    atomic(unit, old_unit.replace(expected_old.encode(), new.encode()))
    atomic(env, old_env.replace(expected_old.encode(), new.encode())+b'\nKDL_DECODE_CONCURRENCY=4\nKDL_TEAM_METRICS=1\n')
    atomic(pointer, (new+'\n').encode())
    run('systemctl', 'daemon-reload'); run('systemctl', 'start', 'kdl-observe')
    assert healthy() and run('systemctl', 'show', '-p', 'WorkingDirectory', '--value', 'kdl-observe') == new
    after = evidence(); assert all(after.get(key) == value for key,value in before.items())
    with urllib.request.urlopen('https://kdl-observe.cn/local-transcription.html', timeout=10) as r:
        assert r.headers.get('X-KDL-Build-Sha256') == 'f10d1d3b0c3712fdee0c2bf26a3b8ef98bf50d76e101b9e3adc83822e4f6e806'
    print(json.dumps({'status':'M025_SPLIT_DEPLOYED','release':new,'cloudCalls':0,
        'preservedDispatches':len(before)-3,'pairingAndAuthorizationUnchanged':True,'publicReady':True,
        'frontendSha256':'f10d1d3b0c3712fdee0c2bf26a3b8ef98bf50d76e101b9e3adc83822e4f6e806'}))
except Exception:
    run('systemctl','stop','kdl-observe'); atomic(unit,old_unit); atomic(env,old_env); atomic(pointer,old_pointer)
    run('systemctl','daemon-reload'); run('systemctl','start','kdl-observe')
    print('REPAIR_FAILED_PREVIOUS_RELEASE_RESTORED'); raise SystemExit(1)
