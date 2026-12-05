import json, os, pathlib, re, subprocess, sys, time, urllib.request
def run(*args):return subprocess.run(args,check=True,capture_output=True,text=True).stdout.strip()
action=sys.argv[1]
if action=='setup':
    existing={m['id'] for m in json.loads(run('python3','/opt/kdl-observe/bin/m025-members.py','list'))}
    for i in range(20):
        key=f'BENCHR{i+1:03}'
        if key not in existing:run('python3','/opt/kdl-observe/bin/m025-members.py','create',key)
    print('{"ready":true,"members":20}')
elif action=='entries':
    all_entries=json.loads(pathlib.Path('/etc/kdl-observe/team-entries.json').read_text())
    print(json.dumps([all_entries[f'BENCHR{i+1:03}'] for i in range(20)]))
elif action=='metrics':
    pid=run('systemctl','show','kdl-observe','-p','MainPID','--value')
    events=[]
    for line in run('journalctl','_PID='+pid,'--no-pager','-o','cat').splitlines():
        try:
            value=json.loads(line)
            if value.get('metric')=='M025':events.append(value)
        except Exception:pass
    print(json.dumps(events))
elif action in ('mode','finish'):
    count=sys.argv[2];assert count in ('2','4')
    path=pathlib.Path('/etc/kdl-observe/service.env');before=path.read_text()
    state=pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
    policy=(state/'authorization.json').read_bytes()
    for name,value in [('KDL_DECODE_CONCURRENCY',count),('KDL_TEAM_METRICS','0' if action=='finish' else '1')]:
        before=re.sub(r'^'+name+r'=.*\n?', '', before, flags=re.M)
        before+='\n'+name+'='+value+'\n'
    temporary=path.with_name(path.name+'.bench-next')
    fd=os.open(temporary,os.O_WRONLY|os.O_CREAT|os.O_EXCL,0o600)
    with os.fdopen(fd,'w') as f:f.write(before)
    os.replace(temporary,path)
    if action=='finish':
        for i in range(20):run('python3','/opt/kdl-observe/bin/m025-members.py','revoke',f'BENCHR{i+1:03}')
    run('systemctl','restart','kdl-observe')
    healthy=False
    for _ in range(40):
        try:
            with urllib.request.urlopen('https://kdl-observe.cn/readyz',timeout=3) as r:
                if r.status==200:healthy=True;break
        except Exception:pass
        time.sleep(.25)
    assert healthy and (state/'authorization.json').read_bytes()==policy
    print(json.dumps({'ready':True,'decodeConcurrency':int(count),'cloudPipelines':20,'requestSpacingMs':60,'finished':action=='finish'}))
else:raise SystemExit('INVALID_ACTION')
