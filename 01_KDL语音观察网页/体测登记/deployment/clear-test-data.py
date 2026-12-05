#!/usr/bin/python3
"""One-time user-authorized fitness reset; roster and access settings stay intact."""
import datetime,fcntl,hashlib,json,os,pathlib,shutil,subprocess,uuid
lock=open('/run/lock/kdl-observe-configuration.lock','a');fcntl.flock(lock,fcntl.LOCK_EX)
state=pathlib.Path('/var/lib/kdl-fitness');assert state.resolve()==state and state.is_dir()
assert pathlib.Path('/etc/kdl-observe/release-path').read_text().strip()=='/opt/kdl-observe/releases/fitness-20261001-v8'
dbfile=state/'results.json';audio=state/'audio';assert dbfile.is_file() and audio.is_dir() and not audio.is_symlink()
digest=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
preserved={str(p):digest(p) for p in [state/'roster.json',state/'access.json']}
assert len(json.loads((state/'roster.json').read_text())['people'])==31
backup=pathlib.Path('/var/backups/kdl-fitness')/('test-reset-'+datetime.datetime.now(datetime.timezone.utc).strftime('%Y%m%dT%H%M%SZ'))
backup.mkdir(parents=True,mode=0o700);os.chmod(backup,0o700)
run=lambda *a:subprocess.run(a,check=True,capture_output=True,text=True)
run('systemctl','stop','kdl-fitness');stat=dbfile.stat();astat=audio.stat();moved=False
try:
    old=json.loads(dbfile.read_text());assert not old.get('generation'),'ALREADY_RESET'
    counts={'events':len(old['events']),'captures':len(old['captures']),'audioFiles':len(list(audio.iterdir()))}
    shutil.copy2(dbfile,backup/'results.json');os.chmod(backup/'results.json',0o600)
    os.rename(audio,backup/'audio');moved=True;audio.mkdir(mode=astat.st_mode&0o777);os.chown(audio,astat.st_uid,astat.st_gid)
    fresh={'schema':'kdl-fitness-results/v1','generation':str(uuid.uuid4()),'resetAt':datetime.datetime.now(datetime.timezone.utc).isoformat(),'events':[],'captures':[]}
    tmp=state/'results.reset-next.json';fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,'w') as f:json.dump(fresh,f);f.flush();os.fsync(f.fileno())
    os.chown(tmp,stat.st_uid,stat.st_gid);os.replace(tmp,dbfile)
    assert all(digest(pathlib.Path(p))==h for p,h in preserved.items())
    run('systemctl','start','kdl-fitness')
    report={'status':'FITNESS_TEST_DATA_CLEARED','before':counts,'after':{'events':0,'captures':0,'audioFiles':0},'rosterCount':31,'rosterAndAccessUnchanged':True,'rollbackBackup':str(backup),'generation':fresh['generation']}
    pathlib.Path('/tmp/kdl-fitness-reset-result.json').write_text(json.dumps(report));print(json.dumps(report))
except Exception:
    run('systemctl','stop','kdl-fitness')
    if moved:
        assert not list(audio.iterdir());audio.rmdir();os.rename(backup/'audio',audio);shutil.copy2(backup/'results.json',dbfile);os.chown(dbfile,stat.st_uid,stat.st_gid)
    run('systemctl','start','kdl-fitness');raise
