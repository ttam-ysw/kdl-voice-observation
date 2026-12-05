#!/usr/bin/python3
"""User-authorized display-number change; stable student IDs and scores stay intact."""
import fcntl,hashlib,json,os,pathlib,shutil,subprocess,datetime
lock=open('/run/lock/kdl-observe-configuration.lock','a');fcntl.flock(lock,fcntl.LOCK_EX)
state=pathlib.Path('/var/lib/kdl-fitness');assert state.resolve()==state
file=state/'roster.json';original=file.read_bytes();roster=json.loads(original);people=roster['people'];assert len(people)==31
assert len({p['id'] for p in people})==31
numbers=[int(p['number']) for p in people];assert numbers in [list(range(2,33)),list(range(1,32))]
digest=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
run=lambda *a:subprocess.run(a,check=True,capture_output=True,text=True)
if numbers==list(range(1,32)):
    print(json.dumps({'status':'ALREADY_NUMBERED_1_TO_31','rosterCount':31}));raise SystemExit()
run('systemctl','stop','kdl-fitness');saved={str(p):digest(p) for p in state.rglob('*') if p.is_file() and p!=file};st=file.stat()
backup=pathlib.Path('/var/backups/kdl-fitness')/('roster-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ')+'.json');backup.parent.mkdir(parents=True,exist_ok=True);shutil.copy2(file,backup);os.chmod(backup,0o600)
try:
    for index,p in enumerate(people,1):p.setdefault('sourceNumber',p['number']);p['number']=str(index) if isinstance(p['number'],str) else index
    temp=state/'roster.renumber-next.json';fd=os.open(temp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,st.st_mode&0o777)
    with os.fdopen(fd,'w') as f:json.dump(roster,f,ensure_ascii=False);f.flush();os.fsync(f.fileno())
    os.chown(temp,st.st_uid,st.st_gid);os.replace(temp,file)
    for before,after in zip(json.loads(original)['people'],people):assert all(after[k]==v for k,v in before.items() if k!='number')
    assert all(digest(pathlib.Path(p))==h for p,h in saved.items())
    run('systemctl','start','kdl-fitness')
    print(json.dumps({'status':'ROSTER_RENUMBERED','firstNumber':1,'lastNumber':31,'rosterCount':31,'identitiesAndOrderUnchanged':True,'scoresAudioAccessUnchanged':True}))
except Exception:
    file.write_bytes(original);os.chown(file,st.st_uid,st.st_gid);os.chmod(file,st.st_mode&0o777);run('systemctl','start','kdl-fitness');raise
