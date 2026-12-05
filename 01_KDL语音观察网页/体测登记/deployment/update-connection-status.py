#!/usr/bin/python3
"""Upgrade the isolated fitness module while preserving service state and credentials."""
import fcntl,hashlib,json,os,pathlib,subprocess,tarfile,time,urllib.request,urllib.error,shutil,datetime
lock=open('/run/lock/kdl-observe-configuration.lock','a');fcntl.flock(lock,fcntl.LOCK_EX)
OLD='/opt/kdl-observe/releases/fitness-20261001-v17'
TARGET=pathlib.Path('/opt/kdl-observe/releases/fitness-20261001-v18')
BASE=pathlib.Path('/opt/kdl-observe/releases/m025-v1.0.0-20260928')
STATE=pathlib.Path('/var/lib/kdl-fitness')
pointer=pathlib.Path('/etc/kdl-observe/release-path')
assert pointer.read_text().strip()==OLD
assert STATE.is_dir() and not TARGET.exists()
def run(*args):return subprocess.run(args,check=True,capture_output=True,text=True).stdout.strip()
def digest(p):return hashlib.sha256(p.read_bytes()).hexdigest()
def atomic(p,data):
    st=p.stat();temp=p.with_name(p.name+'.fitness-v18-next')
    fd=os.open(temp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,st.st_mode&0o777)
    with os.fdopen(fd,'wb') as f:f.write(data);f.flush();os.fsync(f.fileno())
    os.chown(temp,st.st_uid,st.st_gid);os.replace(temp,p)
def fetch(path):
    with urllib.request.urlopen('https://kdl-observe.cn'+path,timeout=8) as r:return r.status,r.read()
with tarfile.open('/tmp/kdl-fitness-v18.tgz','r:gz') as archive:
    entries=archive.getmembers()
    assert len({e.name for e in entries})==len(entries)
    assert all((e.isfile() or e.isdir()) and not pathlib.PurePosixPath(e.name).is_absolute() and '..' not in pathlib.PurePosixPath(e.name).parts for e in entries)
    shutil.copytree(pathlib.Path(OLD),TARGET);archive.extractall(TARGET,filter='data')
for p in TARGET.rglob('*'):os.chown(p,0,0);os.chmod(p,0o755 if p.is_dir() else 0o644)
manifest=json.loads((TARGET/'release-manifest.json').read_text())
run('python3','/opt/kdl-observe/bin/verify-release.py',str(TARGET),manifest['sha256'])
old_manifest=json.loads((BASE/'release-manifest.json').read_text())
assert all(manifest['files'][n]==v for n,v in old_manifest['files'].items() if n.startswith('public/'))
node='/opt/kdl-observe/tools/node-v24.21.0-linux-x64/bin/node'
for name in ['backend/m025-server.mjs','backend/fitness-proxy.mjs','fitness-module/server/server.mjs']:run(node,'--check',str(TARGET/name))
state=pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
deadline=time.time()+120
while time.time()-max((p.stat().st_mtime for p in (state/'dispatch').glob('*.json')),default=0)<60:
    if time.time()>deadline:raise SystemExit('BUSY_NOT_DEPLOYED')
    time.sleep(2)
unit=pathlib.Path('/etc/systemd/system/kdl-observe.service');fitness_unit=pathlib.Path('/etc/systemd/system/kdl-fitness.service');env=pathlib.Path('/etc/kdl-observe/service.env')
original={p:p.read_bytes() for p in [pointer,unit,fitness_unit,env]}
assert OLD.encode() in original[unit] and OLD.encode() in original[fitness_unit] and OLD.encode() in original[env]
def snapshot():
    files=[state/'authorization.json',state/'pairing-secret.json',state/'team-members.json',pathlib.Path('/etc/kdl-observe/team-entries.json'),*sorted((state/'dispatch').glob('*.json')),*sorted(STATE.rglob('*'))]
    return {str(p):digest(p) for p in files if p.is_file()}
try:
    run('systemctl','stop','kdl-observe','kdl-fitness');saved=snapshot()
    backup=pathlib.Path('/var/backups/kdl-fitness')/('before-v18-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'));backup.mkdir(mode=0o700,parents=True);shutil.copytree(STATE,backup/'state');os.chmod(backup/'state',0o700)
    for p in [unit,fitness_unit,env]:atomic(p,original[p].replace(OLD.encode(),str(TARGET).encode()))
    atomic(pointer,(str(TARGET)+'\n').encode());run('systemctl','daemon-reload');run('systemctl','start','kdl-fitness','kdl-observe')
    for attempt in range(25):
        try:
            if fetch('/fitness/health')[0]==200:break
        except Exception:pass
        time.sleep(.4)
    assert fetch('/healthz')[0]==200 and fetch('/readyz')[0]==200
    for name in ['app.js','connection-state.js','deletion-ui.js','wheel-picker.js','fixed-screen.css','fixed-screen.js','sw.js','index.html','microphone.js','recorder-bridge.js','library-ui.css','ui-vendor/mobile-v1/_source/m021-recorder.js','ui-vendor/mobile-v1/_source/brand-asset.js']:
        assert hashlib.sha256(fetch('/fitness/'+name)[1]).hexdigest()==manifest['files']['fitness-module/public/'+name]
    try:fetch('/fitness/api/state');raise AssertionError('ANONYMOUS_ROSTER_EXPOSED')
    except urllib.error.HTTPError as e:assert e.code==401
    assert snapshot()==saved
    result={'status':'FITNESS_V18_DEPLOYED','release':str(TARGET),'releaseSha256':manifest['sha256'],'rosterCount':len(json.loads((STATE/'roster.json').read_text())['people']),'originalPublicAssetsUnchanged':True,'originalAndFitnessStatePreserved':True,'healthz':200,'readyz':200,'anonymousRoster':401,'servedAssetHashesVerified':True,'privateBackupCreated':True}
    pathlib.Path('/tmp/kdl-fitness-v18-deployment.json').write_text(json.dumps(result));print(json.dumps(result))
except Exception:
    run('systemctl','stop','kdl-observe','kdl-fitness')
    for p,data in original.items():atomic(p,data)
    run('systemctl','daemon-reload');run('systemctl','start','kdl-fitness','kdl-observe')
    print(json.dumps({'status':'FITNESS_V18_FAILED_V17_RESTORED'}));raise
