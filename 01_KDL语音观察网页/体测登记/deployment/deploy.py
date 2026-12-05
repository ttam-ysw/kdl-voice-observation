#!/usr/bin/python3
"""Atomic additive deployment over the verified M025 release; no secrets printed."""
import hashlib, json, os, pathlib, subprocess, tarfile, time, urllib.request
BASE='/opt/kdl-observe/releases/m025-v1.0.0-20260928'
TARGET=pathlib.Path('/opt/kdl-observe/releases/fitness-20261001-v1')
STATE=pathlib.Path('/var/lib/kdl-fitness')
def run(*args): return subprocess.run(args,check=True,capture_output=True,text=True).stdout.strip()
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
def atomic(path,contents):
    st=path.stat();tmp=path.with_name(path.name+'.fitness-next')
    fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,st.st_mode&0o777)
    with os.fdopen(fd,'wb') as f: f.write(contents);f.flush();os.fsync(f.fileno())
    os.chown(tmp,st.st_uid,st.st_gid);os.replace(tmp,path)
def fetch(path):
    with urllib.request.urlopen('https://kdl-observe.cn'+path,timeout=10) as r:return r.status,r.read()
pointer=pathlib.Path('/etc/kdl-observe/release-path')
assert pointer.read_text().strip()==BASE
prepared=TARGET.exists() and STATE.exists()
assert prepared or (not TARGET.exists() and not STATE.exists())
state=pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent==pathlib.Path('/var/lib/kdl/state')
files=[state/'authorization.json',state/'pairing-secret.json',pathlib.Path('/etc/kdl-observe/team-entries.json'),*sorted((state/'dispatch').glob('*.json'))]
before={str(p):digest(p) for p in files}
members_before=json.loads((state/'team-members.json').read_text())
run('python3','/opt/kdl-observe/bin/verify-release.py',BASE,'fa95672b4a919f72c52acf48a2b3a2f22faa6a13573365ffa215939a63a56db7')
if not prepared:
    with tarfile.open('/tmp/kdl-fitness-20261001.tgz','r:gz') as archive:
        members=archive.getmembers()
        assert len({m.name for m in members})==len(members)
        assert all((m.isfile() or m.isdir()) and not pathlib.PurePosixPath(m.name).is_absolute() and '..' not in pathlib.PurePosixPath(m.name).parts for m in members)
        TARGET.mkdir(mode=0o755);archive.extractall(TARGET,filter='data')
for p in TARGET.rglob('*'): os.chown(p,0,0);os.chmod(p,0o755 if p.is_dir() else 0o644)
manifest=json.loads((TARGET/'release-manifest.json').read_text())
assert manifest['baseSha256']=='fa95672b4a919f72c52acf48a2b3a2f22faa6a13573365ffa215939a63a56db7'
run('python3','/opt/kdl-observe/bin/verify-release.py',str(TARGET),manifest['sha256'])
old_manifest=json.loads((pathlib.Path(BASE)/'release-manifest.json').read_text())
changed=[name for name in old_manifest['files'] if old_manifest['files'][name]!=manifest['files'][name]]
assert set(changed)=={'backend/m025-server.mjs','scripts/start-m024-production.mjs'}
assert all(old_manifest['files'][n]==manifest['files'][n] for n in old_manifest['files'] if n.startswith('public/'))
node=run('systemctl','show','-p','ExecStart','--value','kdl-observe').split('path=',1)[1].split(' ',1)[0]
for file in ['backend/m025-server.mjs','scripts/start-m024-production.mjs','fitness-module/server/server.mjs']:run(node,'--check',str(TARGET/file))
uid=int(run('id','-u','kdl'));gid=int(run('id','-g','kdl'))
if not prepared: STATE.mkdir(mode=0o700)
os.chown(STATE,uid,gid)
roster=json.loads(pathlib.Path('/tmp/kdl-fitness-roster.json').read_text())
assert len(roster['people'])==31
assert [p['name'] for p in roster['people'] if p.get('sourceName')=='张智轩']==['张智轩1','张智轩2']
for p in roster['people']: assert not any(k in p for k in ['phone','ip','parent'])
import secrets
access={'origin':'https://kdl-observe.cn','token':secrets.token_urlsafe(32),'asrPort':8443}
# Dedicated ASR member; all pre-existing members and billing records remain.
member_js="import { changeMember } from '"+BASE+"/backend/m025-members.mjs';process.stdout.write(JSON.stringify(changeMember(process.argv[1],'create','FITNESS001')));"
if prepared:
    assert json.loads((STATE/'roster.json').read_text())==roster
    access=json.loads((STATE/'access.json').read_text())
    assert len(access['token'])==43 and len(access['asrToken'])==43
else:
    member=json.loads(run('runuser','-u','kdl','--',node,'--input-type=module','-e',member_js,str(state)))
    access['asrToken']=member['token']
    for name,value in [('roster.json',roster),('access.json',access),('results.json',{'schema':'kdl-fitness-results/v1','events':[],'captures':[]})]:
        path=STATE/name;path.write_text(json.dumps(value,ensure_ascii=False));os.chmod(path,0o600);os.chown(path,uid,gid)
fitness_unit=pathlib.Path('/etc/systemd/system/kdl-fitness.service')
assert prepared or not fitness_unit.exists()
if not prepared: fitness_unit.write_text(f'''[Unit]
Description=KDL two-project fitness registration
After=network.target
[Service]
User=kdl
Group=kdl
WorkingDirectory={TARGET}/fitness-module
Environment=FITNESS_STATE_DIR={STATE}
Environment=FITNESS_PORT=4261
ExecStart={node} {TARGET}/fitness-module/server/server.mjs
Restart=on-failure
RestartSec=3
UMask=0077
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths={STATE}
PrivateTmp=true
[Install]
WantedBy=multi-user.target
''')
run('systemctl','daemon-reload');run('systemctl','enable','--now','kdl-fitness')
for attempt in range(20):
    try:
        with urllib.request.urlopen('http://127.0.0.1:4261/fitness/health',timeout=5) as r:
            assert r.status==200
        break
    except Exception:
        if attempt==19: raise
        time.sleep(.25)
unit=pathlib.Path('/etc/systemd/system/kdl-observe.service');env=pathlib.Path('/etc/kdl-observe/service.env')
original={p:p.read_bytes() for p in [unit,env,pointer]}
assert BASE.encode() in original[unit] and BASE.encode() in original[env]
deadline=time.time()+120
while time.time()-max((p.stat().st_mtime for p in (state/'dispatch').glob('*.json')),default=0)<60:
    if time.time()>deadline:raise SystemExit('BUSY_NOT_DEPLOYED')
    time.sleep(2)
def preserved():
    after_members=json.loads((state/'team-members.json').read_text())['members']
    return all(digest(pathlib.Path(p))==s for p,s in before.items()) and all(m in after_members for m in members_before['members'])
try:
    run('systemctl','stop','kdl-observe');assert preserved()
    atomic(unit,original[unit].replace(BASE.encode(),str(TARGET).encode()))
    atomic(env,original[env].replace(BASE.encode(),str(TARGET).encode()))
    atomic(pointer,(str(TARGET)+'\n').encode())
    run('systemctl','daemon-reload');run('systemctl','start','kdl-observe')
    for _ in range(25):
        try:
            if fetch('/fitness/health')[0]==200:break
        except Exception:pass
        time.sleep(.5)
    assert fetch('/healthz')[0]==200 and fetch('/readyz')[0]==200 and fetch('/fitness/')[0]==200
    assert fetch('/fitness/app.js')[0]==200 and preserved()
    try: fetch('/fitness/api/state');raise AssertionError('ANONYMOUS_ROSTER_EXPOSED')
    except urllib.error.HTTPError as e:assert e.code==401
    out={'status':'FITNESS_DEPLOYED','release':str(TARGET),'releaseSha256':manifest['sha256'],'rosterCount':31,'originalPublicAssetsUnchanged':True,'originalStatePreserved':True,'originalDispatches':len(list((state/'dispatch').glob('*.json'))),'healthz':200,'readyz':200,'fitnessHealth':200,'anonymousRoster':401}
    pathlib.Path('/tmp/kdl-fitness-deployment.json').write_text(json.dumps(out));print(json.dumps(out))
except Exception:
    run('systemctl','stop','kdl-observe')
    for p,contents in original.items():atomic(p,contents)
    run('systemctl','daemon-reload');run('systemctl','start','kdl-observe');run('systemctl','stop','kdl-fitness')
    print(json.dumps({'status':'FITNESS_FAILED_OLD_RELEASE_RESTORED','originalStatePreserved':preserved()}));raise
