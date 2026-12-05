#!/usr/bin/python3
"""Add the user-provided person without guessing demographic information."""
import datetime,fcntl,hashlib,json,os,pathlib,shutil,subprocess
lock=open('/run/lock/kdl-observe-configuration.lock','a');fcntl.flock(lock,fcntl.LOCK_EX)
state=pathlib.Path('/var/lib/kdl-fitness');assert state.resolve()==state
file=state/'roster.json';original=file.read_bytes();roster=json.loads(original);people=roster['people']
existing=[p for p in people if p['name']=='张浩宇']
if existing:
    assert len(existing)==1;print(json.dumps({'status':'ALREADY_PRESENT','person':existing[0],'rosterCount':len(people)},ensure_ascii=False));raise SystemExit()
assert len(people)==32 and [int(p['number']) for p in people]==list(range(1,33))
new={'id':'P032','number':'33','name':'张浩宇','gender':'','grade':'','school':'','source':'user-added'}
assert all(p['id']!=new['id'] for p in people)
run=lambda *a:subprocess.run(a,check=True,capture_output=True,text=True)
digest=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
run('systemctl','stop','kdl-fitness');st=file.stat();saved={str(p):digest(p) for p in state.rglob('*') if p.is_file() and p!=file}
backup=pathlib.Path('/var/backups/kdl-fitness')/('before-add-person-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'.json');backup.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(file,backup);os.chmod(backup,0o600)
try:
    people.append(new);assert people[:-1]==json.loads(original)['people']
    temp=state/'roster.add-person-next.json';fd=os.open(temp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,st.st_mode&0o777)
    with os.fdopen(fd,'w') as f:json.dump(roster,f,ensure_ascii=False);f.flush();os.fsync(f.fileno())
    os.chown(temp,st.st_uid,st.st_gid);os.replace(temp,file)
    assert all(digest(pathlib.Path(p))==h for p,h in saved.items())
    run('systemctl','start','kdl-fitness');print(json.dumps({'status':'PERSON_ADDED','person':new,'rosterCount':33,'existingPeopleUnchanged':True,'scoresAudioAndAccessUnchanged':True},ensure_ascii=False))
except Exception:
    file.write_bytes(original);os.chown(file,st.st_uid,st.st_gid);os.chmod(file,st.st_mode&0o777);run('systemctl','start','kdl-fitness');raise
