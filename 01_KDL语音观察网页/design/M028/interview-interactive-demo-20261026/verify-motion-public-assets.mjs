import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';
const root=dirname(fileURLToPath(import.meta.url));
const {request}=createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const base='https://preview.kdl-observe.cn/design/interview-demo-20261026-b4c8e1/';
const manifest=JSON.parse(readFileSync(join(root,'motion-publication-build.json'),'utf8'));
const api=await request.newContext(),results=[];
const check=(name,pass)=>results.push({name,pass});
try{
  for(const [name,sha] of Object.entries(manifest.files)){
    const r=await api.get(base+name);check(name+' public SHA-256',r.ok()&&createHash('sha256').update(await r.body()).digest('hex')===sha);
    if(name==='index.html'){
      const h=r.headers();
      check('Device permissions disabled',h['permissions-policy']==='microphone=(), camera=(), geolocation=()');
      check('CSP limits connections to demo path',h['content-security-policy'].includes('connect-src '+base+';'));
      check('CSP disables embedding',h['content-security-policy'].includes("frame-ancestors 'none'"));
    }
  }
  const range=await api.get(base+'sample.wav',{headers:{Range:'bytes=44-1043'}});
  check('Sample audio byte ranges work',range.status()===206&&(await range.body()).length===1000);
  for(const [label,url] of [['Original application','https://preview.kdl-observe.cn/app/'],['Previous design gallery','https://preview.kdl-observe.cn/design/interview-20261026-6f7c92a1/']]){
    check(label+' remains available',(await api.get(url)).ok());
  }
  check('Publisher is not publicly accessible',(await api.get(base+'publish-demo.py')).status()===404);
  writeFileSync(join(root,'motion-public-assets-verification.json'),JSON.stringify({base,results,physicalPhoneTest:false},null,2));
  console.log(JSON.stringify(results));if(results.some(x=>!x.pass))process.exitCode=1;
}finally{await api.dispose();}
