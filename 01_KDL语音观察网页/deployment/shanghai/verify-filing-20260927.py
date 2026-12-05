#!/usr/bin/python3
"""Read-only public asset and metadata checks; never call an ASR endpoint."""
import hashlib, http.client, json, pathlib, ssl, subprocess, time, urllib.error, urllib.request

root = pathlib.Path('/opt/kdl-observe/releases/filing-20260927-r3')
origin = 'https://kdl-observe.cn'
manifest = json.loads((root/'public/build-manifest.json').read_text())
def get(path):
    try:
        with urllib.request.urlopen(origin+path, timeout=10) as response:
            return response.status, dict(response.headers), response.read()
    except urllib.error.HTTPError as error:
        return error.code, dict(error.headers), error.read()

for name, expected in manifest['files'].items():
    status, headers, body = get('/'+name)
    assert status == 200 and hashlib.sha256(body).hexdigest() == expected, name
    assert headers.get('X-KDL-Build-Sha256') == manifest['sha256'], name
status, headers, body = get('/')
assert status == 200
assert all(s in body.decode() for s in ['苏ICP备2026067891号-1','苏公网安备32041202004240号',
    'https://beian.miit.gov.cn/','https://beian.mps.gov.cn/#/query/webSearch?code=32041202004240'])
private = {p:get(p)[0] for p in ['/.env','/.git/config','/config/site-registration.mjs',
    '/backend/m025-server.mjs','/release-manifest.json','/team-members.json','/authorization.json']}
assert all(status == 404 for status in private.values())
health, ready = get('/healthz')[0], get('/readyz')[0]
assert health == 200 and ready == 503
plain = http.client.HTTPConnection('kdl-observe.cn', timeout=10)
plain.request('GET', '/')
response = plain.getresponse()
redirect = {'status':response.status,'location':response.getheader('location')}
response.read(); plain.close()
assert redirect == {'status':308,'location':origin+'/'}
context = ssl.create_default_context()
with context.wrap_socket(__import__('socket').create_connection(('kdl-observe.cn',443),timeout=10), server_hostname='kdl-observe.cn') as channel:
    certificate = channel.getpeercert()
    tls_version = channel.version()
logs = {}
for name in ['tls-connections.log','http-connections.log']:
    p = pathlib.Path('/var/log/kdl-security')/name
    for _ in range(20):
        lines = p.read_text().splitlines()
        if lines: break
        time.sleep(.1)
    assert lines, name
    entries = [json.loads(line) for line in lines[-10:]]
    fields = sorted(entries[-1])
    assert not any(k in fields for k in ['body','cookie','authorization','uri','url','args','request','text','audio'])
    logs[name] = {'nonempty':True,'validJson':True,'fields':fields,'mode':oct(p.stat().st_mode & 0o777)}
status = json.loads(subprocess.run(['python3','/opt/kdl-observe/bin/status.py'],check=True,capture_output=True,text=True).stdout)
assert status['usedCalls'] == 327 and status['expiresAt'] == '2026-09-24T14:16:31.401737+00:00'
print(json.dumps({'checkedAt':time.strftime('%Y-%m-%dT%H:%M:%SZ',time.gmtime()),'status':'PUBLIC_FILING_VERIFIED',
    'publicAssetsMatched':len(manifest['files']),'frontendSha256':manifest['sha256'],'entryFilingLinks':True,
    'privatePaths':private,'healthz':health,'readyz':ready,'redirect':redirect,
    'certificateExpires':certificate['notAfter'],'tls':tls_version,'logs':logs,
    'securityHeaders':{key:headers.get(key) for key in ['Content-Security-Policy','Strict-Transport-Security','X-Frame-Options','Referrer-Policy']},
    'cloudCallsThisChange':0,'authorization':status}))
