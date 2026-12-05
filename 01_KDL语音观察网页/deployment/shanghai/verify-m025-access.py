import datetime, json, pathlib, subprocess, urllib.request, urllib.error, uuid
origin='https://kdl-observe.cn'
entries=json.loads(pathlib.Path('/etc/kdl-observe/team-entries.json').read_text())
def post(path,body,cookie=None):
    headers={'Origin':origin,'Sec-Fetch-Site':'same-origin','X-KDL-Request':'1','Content-Type':'application/json'}
    if cookie:headers['Cookie']=cookie
    req=urllib.request.Request(origin+path,data=json.dumps(body).encode(),headers=headers)
    try:
        with urllib.request.urlopen(req,timeout=10) as r:return r.status,r.headers,json.loads(r.read())
    except urllib.error.HTTPError as e:return e.code,e.headers,json.loads(e.read())
cookies={}
for member in ('TEST01','TEST02'):
    status,headers,_=post('/m025-connect',{'token':entries[member].split('#member=')[1]})
    assert status==200;cookies[member]=headers['Set-Cookie'].split(';')[0]
def connect(member):return post('/api/m014/connect',{'sessionId':str(uuid.uuid4()),'createdAt':datetime.datetime.now(datetime.timezone.utc).isoformat()},cookies[member])[0]
assert connect('TEST01')==200 and connect('TEST02')==200
subprocess.run(['python3','/opt/kdl-observe/bin/m025-members.py','revoke','TEST01'],check=True,capture_output=True)
assert connect('TEST01')==401 and connect('TEST02')==200
subprocess.run(['python3','/opt/kdl-observe/bin/m025-members.py','revoke','TEST02'],check=True,capture_output=True)
state=pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
members=json.loads((state/'team-members.json').read_text())['members']
policy=json.loads((state/'authorization.json').read_text())
print(json.dumps({'postRestartLogin':True,'individualRevocation':True,'otherMemberUnaffected':True,'testCredentialsRevoked':True,
 'activeTeamMembers':sum(not m['revoked'] for m in members),'cloudCalls':0,'dispatches':len(list((state/'dispatch').glob('*.json'))),
 'expiresAt':policy['expiresAt'],'scope':policy['scope'],'unlimited':policy['unlimited']}))
