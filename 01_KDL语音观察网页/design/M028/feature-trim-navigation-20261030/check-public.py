from pathlib import Path
from urllib.request import Request,urlopen
from urllib.error import HTTPError
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime,timezone
import hashlib,json

here=Path(__file__).resolve().parent
build=json.loads((here/'publication-build.json').read_text(encoding='utf-8'))
assert build['slug']=='feature-trim-navigation-20261030-e7b3', 'Package c4a2 before checking its public release.'
checks=[]
def check(name,ok,detail=None):
    checks.append(dict(name=name,pass_=bool(ok),detail=detail))
def fetch(url,method='GET'):
    try:
        with urlopen(Request(url,method=method,headers={'User-Agent':'KDL-Demo-Verification/1'}),timeout=25) as r:return r.status,dict(r.headers.items()),r.read()
    except HTTPError as e:return e.code,dict(e.headers.items()),e.read()
    except OSError as e:return 0,{},str(e).encode('utf-8')
def asset(item):
    name,expected=item;status,headers,body=fetch(build['url']+name)
    return name,expected,status,{k.lower():v for k,v in headers.items()},body
with ThreadPoolExecutor(max_workers=5) as pool:
    for name,expected,status,headers,body in pool.map(asset,build['files'].items()):
        check('static sha256 '+name,status==200 and hashlib.sha256(body).hexdigest()==expected)
        check('static security '+name,headers.get('content-security-policy')==build['contentSecurityPolicy'] and 'microphone=()' in headers.get('permissions-policy','') and headers.get('x-content-type-options')=='nosniff')
for query in ['?role=observer','?role=admin']:
    status,headers,body=fetch(build['url']+query)
    check('role entry '+query,status==200 and hashlib.sha256(body).hexdigest()==build['files']['index.html'])
status,_,body=fetch(build['url'],'HEAD');check('HEAD entry',status==200 and not body)
for path in ['missing.html','publish-demo.py','demo-state.ts','tgmd-demo-state.ts','../feature-trim-demo-20261029-a7f2c9/']:
    status,_,_=fetch(build['url']+path)
    check('old demo reachable' if path.startswith('../') else 'source not public '+path,status==(200 if path.startswith('../') else 404))
status,_,_=fetch(build['url'],'POST');check('POST denied',status==403)
for path in ['/app/','/design/interview-demo-20261026-b4c8e1/']:
    status,_,_=fetch('https://preview.kdl-observe.cn'+path);check('preserved entry '+path,status==200)
for previous in ['feature-trim-demo-20261029','feature-trim-complete-20261030','feature-trim-refined-20261030','feature-trim-motion-20261030']:
    old=json.loads((here.parent/previous/'publication-build.json').read_text(encoding='utf-8'))
    status,_,body=fetch(old['url']);check('previous demo index unchanged '+previous,status==200 and hashlib.sha256(body).hexdigest()==old['files']['index.html'])
old=json.loads((here.parent/'feature-trim-refined-20261030/evidence/releases/a7c9/publication-build.json').read_text(encoding='utf-8'))
status,_,body=fetch(old['url']);check('previous demo index unchanged feature-trim-refined-20261030-a7c9',status==200 and hashlib.sha256(body).hexdigest()==old['files']['index.html'])
receipts=sorted((here/'evidence').glob('publication-server-*.json'))
old=json.loads((here/'evidence/releases/e7b1/publication-build.json').read_text(encoding='utf-8'))
status,_,body=fetch(old['url']);check('intermediate e7b1 index preserved',status==200 and hashlib.sha256(body).hexdigest()==old['files']['index.html'])
old=json.loads((here/'evidence/releases/e7b2/publication-build.json').read_text(encoding='utf-8'))
status,_,body=fetch(old['url']);check('intermediate e7b2 index preserved',status==200 and hashlib.sha256(body).hexdigest()==old['files']['index.html'])
receipt=json.loads(receipts[-1].read_text(encoding='utf-8-sig')) if receipts else {}
check('publication receipt identity',receipt.get('status')=='FICTIONAL_FEATURE_TRIM_DEMO_ONLY_PUBLISHED' and receipt.get('url')==build['url'] and receipt.get('archiveSha256')==build['archiveSha256'])
check('publication receipt exact files',receipt.get('files')==build['files'])
for key in ['applicationServiceUnchanged','applicationConfigUnchanged','otherNginxConfigsUnchanged','oldPreviewRoutesUnchanged']:
    check(key,receipt.get(key) is True)
result={'base':build['url'],'archiveSha256':build['archiveSha256'],'createdAt':datetime.now(timezone.utc).isoformat(),'receipt':receipts[-1].name if receipts else None,'checks':checks,'passed':sum(c['pass_'] for c in checks),'failed':sum(not c['pass_'] for c in checks),'scope':'Static bytes, headers, preserved routes and publication receipt. Does not verify rendered browser interactions.'}
(here/'evidence/public-checks.json').write_text(json.dumps(result,ensure_ascii=False,indent=2),encoding='utf-8')
print(json.dumps({'passed':result['passed'],'failed':result['failed']}))
raise SystemExit(1 if result['failed'] else 0)
