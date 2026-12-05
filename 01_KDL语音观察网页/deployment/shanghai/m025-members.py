#!/usr/bin/python3
"""Root-only member administration. No audio, transcript or API key access."""
import base64, fcntl, hashlib, json, os, pathlib, re, secrets, sys
assert os.geteuid()==0
state=pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent==pathlib.Path('/var/lib/kdl/state')
action=sys.argv[1]; assert action in ('list','create','revoke')
with open('/etc/kdl-observe/team-admin.lock','a') as lock:
    fcntl.flock(lock,fcntl.LOCK_EX)
    path=state/'team-members.json'; entries_path=pathlib.Path('/etc/kdl-observe/team-entries.json')
    assert not path.is_symlink() and not entries_path.is_symlink()
    data=json.loads(path.read_text()); entries=json.loads(entries_path.read_text())
    def write(target,value):
        st=target.stat(); temporary=target.with_name(target.name+'.'+secrets.token_hex(8))
        fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
        with os.fdopen(fd,'w') as f:json.dump(value,f);f.flush();os.fsync(f.fileno())
        os.chown(temporary,st.st_uid,st.st_gid);os.replace(temporary,target)
    if action=='list':
        print(json.dumps([{'id':m['id'],'revoked':m['revoked']} for m in data['members']]))
    else:
        member=sys.argv[2];assert re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{0,63}',member)
        existing=next((m for m in data['members'] if m['id']==member),None)
        if action=='create':
            assert existing is None and len(data['members'])<1000
            token=base64.urlsafe_b64encode(secrets.token_bytes(32)).decode().rstrip('=')
            data['members'].append({'id':member,'hash':hashlib.sha256(token.encode()).hexdigest(),'revoked':False})
            entries[member]='https://kdl-observe.cn/#member='+token
            write(entries_path,entries);write(path,data)
        else:
            assert existing is not None;existing['revoked']=True
            write(path,data);entries.pop(member,None);write(entries_path,entries)
        print(json.dumps({'id':member,'action':action,'ok':True}))
