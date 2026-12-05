import { readFile, writeFile } from 'node:fs/promises';
import { request } from 'node:https';
import { resolve } from 'node:path';
import { appRoot, frontendRoot, hash } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';
import { loadM014LanCertificate } from '../backend/m014-iphone.mjs';
const {manifest,assets}=await m021LocalAssets();
const info=JSON.parse(await readFile(resolve(appRoot,'evidence/m012-iphone-lan/certificate-info.json'),'utf8'));
const certificate=await loadM014LanCertificate(info.configPath);
const desktop='http://127.0.0.1:4210',phone=`https://${certificate.boundary.address}:4211`;
function secure(path){return new Promise((done,reject)=>{const req=request(phone+path,{ca:certificate.ca},res=>{const chunks=[];res.on('data',c=>chunks.push(c));res.on('end',()=>done({status:res.statusCode,bytes:Buffer.concat(chunks)}));res.on('error',reject);});req.on('error',reject);req.setTimeout(10000,()=>req.destroy(Error('entry timeout')));req.end();});}
const checked=[];
for(const [path,asset] of assets){
 const [local,tls]=await Promise.all([fetch(desktop+path).then(async r=>({status:r.status,bytes:Buffer.from(await r.arrayBuffer())})),secure(path)]);
 if(local.status!==200||tls.status!==200||!local.bytes.equals(asset.bytes)||!tls.bytes.equals(asset.bytes))throw Error('LIVE_BUILD_MISMATCH '+path);
 const name=path.slice(1),sourceName=['index.html','local-transcription.html'].includes(name)?'m021-local.html':name;
 let source;try{source=await readFile(resolve(frontendRoot,sourceName));}catch{source=await readFile(resolve(appRoot,sourceName));}
 if(hash(source)!==manifest.files[name])throw Error('SOURCE_BUILD_MISMATCH '+name);
 checked.push(name);
}
const root=await fetch(desktop+'/');if(!(await root.text()).includes('m021-local-main.js'))throw Error('WRONG_ENTRY');
const phoneRoot=await secure('/');if(!phoneRoot.bytes.toString().includes('m021-local-main.js'))throw Error('WRONG_PHONE_ENTRY');
const setup=await fetch(`http://${certificate.boundary.address}:4212/`);if(setup.status!==200||!(await setup.text()).includes('进入M021手机测试'))throw Error('WRONG_SETUP_ENTRY');
const preserved=JSON.parse(await readFile(resolve(appRoot,'dist-m021/build-manifest.json'),'utf8'));
if(preserved.sha256!=='fa9de9ee8813eba8b3cd07d25ccf7d9448221f53819e7930429ebda47af0f63b')throw Error('ACCEPTED_DEMO_CHANGED');
const report={passed:true,checkedAt:new Date().toISOString(),sha256:manifest.sha256,desktop,phone,setup:`http://${certificate.boundary.address}:4212/`,resourceCount:checked.length,checked,
 certificateExpiresAt:certificate.expiresAt,acceptedDemoSha256:preserved.sha256,asrEnabled:false,realPhoneEvidence:false};
await writeFile(resolve(appRoot,'evidence/m021-real/entry-verification.json'),JSON.stringify(report,null,2));console.log(JSON.stringify({...report,checked:undefined}));
