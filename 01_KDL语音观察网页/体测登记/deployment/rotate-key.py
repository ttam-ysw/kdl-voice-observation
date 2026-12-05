#!/usr/bin/python3
import fcntl,json,os,pathlib,subprocess,sys,time,urllib.request
env=pathlib.Path('/etc/kdl-observe/service.env')
if len(sys.argv)>1 and sys.argv[1]=='--status':
    values=dict(line.split('=',1) for line in env.read_text().splitlines() if '=' in line and not line.startswith('#'))
    print(json.dumps({'doubaoKeyPresent':bool(values.get('KDL_DOUBAO_API_KEY','')),'asrEnabled':values.get('KDL_ASR_ENABLE')=='1'}));sys.exit(0)
lock=open('/run/lock/kdl-observe-configuration.lock','a');fcntl.flock(lock,fcntl.LOCK_EX)
value=json.load(sys.stdin)
assert set(value)=={'apiKey'} and isinstance(value['apiKey'],str)
import re
assert re.fullmatch(r'[A-Za-z0-9._~+/-]+=*',value['apiKey']) and 20<=len(value['apiKey'])<=256
state=pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip());policy=(state/'authorization.json').read_bytes()
original=env.read_bytes();lines=original.decode().splitlines();field='KDL_DOUBAO_API_KEY='
replaced=False
for i,line in enumerate(lines):
    if line.startswith(field):lines[i]=field+value['apiKey'];replaced=True
if not replaced:lines.append(field+value['apiKey'])
st=env.stat();tmp=env.with_name('service.env.key-next');fd=os.open(tmp,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
with os.fdopen(fd,'w') as f:f.write('\n'.join(lines)+'\n');f.flush();os.fsync(f.fileno())
os.chown(tmp,st.st_uid,st.st_gid);os.replace(tmp,env)
value=None;lines=None
def run(*args):subprocess.run(args,check=True,capture_output=True)
try:
    run('systemctl','restart','kdl-observe')
    for _ in range(25):
        try:
            with urllib.request.urlopen('https://kdl-observe.cn/readyz',timeout=5) as response:
                if response.status==200:break
        except Exception:time.sleep(.3)
    else:raise RuntimeError('NOT_READY')
    assert (state/'authorization.json').read_bytes()==policy
    print(json.dumps({'status':'KEY_CONFIGURED','readyz':200,'authorizationPreserved':True}))
except Exception:
    env.write_bytes(original);os.chmod(env,0o600);run('systemctl','restart','kdl-observe');print(json.dumps({'status':'KEY_UPDATE_FAILED_PREVIOUS_CONFIG_RESTORED'}));sys.exit(1)
