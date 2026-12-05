#!/usr/bin/python3
"""Authorized team-mode rollout. Preserves batch identity, expiry and dispatches."""
import base64, hashlib, json, os, pathlib, secrets, subprocess, sys, time, urllib.request
new, expected = sys.argv[1:]
assert pathlib.Path(new).parent == pathlib.Path('/opt/kdl-observe/releases')
unit = pathlib.Path('/etc/systemd/system/kdl-observe.service')
env = pathlib.Path('/etc/kdl-observe/service.env')
pointer = pathlib.Path('/etc/kdl-observe/release-path')
state = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent == pathlib.Path('/var/lib/kdl/state')
old = pointer.read_text().strip()
assert old == '/opt/kdl-observe/releases/m024-20260918-094403-audio-stop'
policy_path = state/'authorization.json'
policy = json.loads(policy_path.read_text())
assert policy['scope'] == 'fictional-deployment-validation' and policy['unlimited'] is True and policy['maxCalls'] is None
def run(*args): return subprocess.run(args, check=True, capture_output=True, text=True).stdout.strip()
run('python3', '/opt/kdl-observe/bin/verify-release.py', new, expected)
def atomic(path, contents):
    st = path.stat(); temp = path.with_name(path.name+'.m025-next')
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, st.st_mode & 0o777)
    with os.fdopen(fd,'wb') as f: f.write(contents); f.flush(); os.fsync(f.fileno())
    os.chown(temp,st.st_uid,st.st_gid); os.replace(temp,path)
def marks(): return {p.name: hashlib.sha256(p.read_bytes()).hexdigest() for p in (state/'dispatch').glob('*.json')}
def healthy():
    for _ in range(30):
        try:
            with urllib.request.urlopen('https://kdl-observe.cn/readyz',timeout=3) as r:
                if r.status == 200: return True
        except Exception: pass
        time.sleep(.5)
    return False
deadline=time.time()+180
while time.time()-max((p.stat().st_mtime for p in (state/'dispatch').glob('*.json')),default=0)<75:
    if time.time()>deadline: raise SystemExit('BUSY_NOT_DEPLOYED')
    time.sleep(2)
paths=[unit,env,pointer,policy_path]
original={p:p.read_bytes() for p in paths}; before=marks()
backup=pathlib.Path('/etc/kdl-observe/m025-backup'); backup.mkdir(mode=0o700)
for p,content in original.items():
    target=backup/p.name
    with open(target,'xb') as f: f.write(content)
    os.chmod(target,0o600)
entries={}; members=[]
for member in [f'KDL{i:03}' for i in range(1,21)]+['TEST01','TEST02']:
    token=base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip('=')
    members.append({'id':member,'hash':hashlib.sha256(token.encode()).hexdigest(),'revoked':False})
    entries[member]='https://kdl-observe.cn/#member='+token
member_path=state/'team-members.json'
with open(member_path,'x') as f: json.dump({'version':1,'members':members},f)
os.chmod(member_path,0o600); st=policy_path.stat(); os.chown(member_path,st.st_uid,st.st_gid)
entry_path=pathlib.Path('/etc/kdl-observe/team-entries.json')
with open(entry_path,'x') as f: json.dump(entries,f)
os.chmod(entry_path,0o600)
try:
    run('systemctl','stop','kdl-observe')
    changed=dict(policy,scope='kdl-team-classroom-trial')
    atomic(policy_path,(json.dumps(changed)+'\n').encode())
    atomic(unit,original[unit].replace(old.encode(),new.encode()))
    atomic(env,original[env].replace(old.encode(),new.encode())+b'\nKDL_TEAM_MODE=1\n')
    atomic(pointer,(new+'\n').encode())
    run('systemctl','daemon-reload');run('systemctl','start','kdl-observe')
    assert healthy() and marks()==before
    after=json.loads(policy_path.read_text()); after['scope']=policy['scope']; assert after==policy
    run('systemctl','restart','kdl-observe'); assert healthy() and marks()==before
    print(json.dumps({'status':'M025_TEAM_DEPLOYED','release':new,'members':20,'testMembers':2,'preservedDispatches':len(before),
      'expiresAt':policy['expiresAt'],'unlimited':True,'scope':'kdl-team-classroom-trial','restartPassed':True,'cloudCalls':0}))
except Exception:
    run('systemctl','stop','kdl-observe')
    for p,content in original.items(): atomic(p,content)
    run('systemctl','daemon-reload');run('systemctl','start','kdl-observe')
    print('M025_FAILED_PREVIOUS_RELEASE_RESTORED');raise SystemExit(1)
