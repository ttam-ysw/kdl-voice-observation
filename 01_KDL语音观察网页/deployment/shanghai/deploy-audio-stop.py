#!/usr/bin/python3
"""Switch this authorized repair release; retain pairing, policy, and dispatches."""
import hashlib, json, os, pathlib, subprocess, time, urllib.request
new = '/opt/kdl-observe/releases/m024-20260918-094403-audio-stop'
expected_old = '/opt/kdl-observe/releases/m024-20260917-145414-unlimited'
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
            [state/'authorization.json', state/'pairing-secret.json', *sorted((state/'dispatch').glob('*.json'))]}
def healthy():
    for _ in range(30):
        try:
            with urllib.request.urlopen('https://kdl-observe.cn/readyz', timeout=3) as r:
                if r.status == 200: return True
        except Exception: pass
        time.sleep(.5)
    return False
run('python3', '/opt/kdl-observe/bin/verify-release.py', new, '9dec65af9343bd0341f9e95e3c2eeaab8b3989b645edcb7a55b306a618b8732d')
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
    atomic(env, old_env.replace(expected_old.encode(), new.encode()))
    atomic(pointer, (new+'\n').encode())
    run('systemctl', 'daemon-reload'); run('systemctl', 'start', 'kdl-observe')
    assert healthy() and run('systemctl', 'show', '-p', 'WorkingDirectory', '--value', 'kdl-observe') == new
    after = evidence(); assert all(after.get(key) == value for key,value in before.items())
    with urllib.request.urlopen('https://kdl-observe.cn/local-transcription.html', timeout=10) as r:
        assert r.headers.get('X-KDL-Build-Sha256') == '54369f44fe44fdf0bb22c48cc5a2b8239cf7e982790fabf002e0357cf5435b4c'
    print(json.dumps({'status':'AUDIO_STOP_REPAIR_DEPLOYED','release':new,'cloudCalls':0,
        'preservedDispatches':len(before)-2,'pairingAndAuthorizationUnchanged':True,'publicReady':True,
        'frontendSha256':'54369f44fe44fdf0bb22c48cc5a2b8239cf7e982790fabf002e0357cf5435b4c'}))
except Exception:
    run('systemctl','stop','kdl-observe'); atomic(unit,old_unit); atomic(env,old_env); atomic(pointer,old_pointer)
    run('systemctl','daemon-reload'); run('systemctl','start','kdl-observe')
    print('REPAIR_FAILED_PREVIOUS_RELEASE_RESTORED'); raise SystemExit(1)
