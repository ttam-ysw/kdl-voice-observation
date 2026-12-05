import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdtemp } from 'node:fs/promises';
import { request as requestHttps } from 'node:https';
import { join,resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { loadM014LanCertificate, createM014IphoneServer, checkPhoneBoundary } from '../../backend/m014-iphone.mjs';
import { localAssets } from '../../scripts/m014-local.mjs';
import { preparePilot } from '../../scripts/start-m014-pilot.mjs';
import { openM014Authorization } from '../../backend/m014-authorization.mjs';
import { config, metadata, KEY, TOKEN } from '../m013/helpers.mjs';

const info=JSON.parse(await readFile(new URL('../../evidence/m012-iphone-lan/certificate-info.json',import.meta.url),'utf8'));
const certificate=await loadM014LanCertificate(info.configPath),assets=await localAssets();
function request(r,path,{method='GET',body,headers={}}={}){
  const url=new URL(r.origin+path),bytes=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
  return new Promise((done,reject)=>{
    const req=requestHttps({hostname:url.hostname,port:url.port,path:url.pathname+url.search,method,agent:false,ca:certificate.ca,rejectUnauthorized:true,servername:'',headers:{
      ...(bytes?{'content-length':bytes.length,'content-type':Buffer.isBuffer(body)?'audio/webm':'application/json'}:{}),...headers}},res=>{const chunks=[];res.on('data',b=>chunks.push(b));res.on('end',()=>{const text=Buffer.concat(chunks).toString('utf8');let data;try{data=JSON.parse(text);}catch{}done({status:res.statusCode,headers:res.headers,text,data,authorized:res.socket?.authorized});});});
    req.on('error',reject);req.setTimeout(5000,()=>req.destroy(Error('test timeout')));req.end(bytes);
  });
}
async function setup(enabled=true){
  let now=Date.now(),calls=0;
  const directory=await mkdtemp(join(tmpdir(),'m014-iphone-test-only-'));
  const authorization=enabled?openM014Authorization(preparePilot({confirmed:true,configuration:{ready:true},directory,now}),{now:()=>now}):openM014Authorization();
  const r=await createM014IphoneServer({certificate,...assets,configuration:enabled?config():undefined,authorization,now:()=>now,
    dependencies:{validateAudio:async bytes=>({bytes:Buffer.from(bytes),evidence:{}}),transcribe:async()=>{calls++;return{text:'虚构手机测试原句'};}}});
  const originHeaders={origin:r.origin,'sec-fetch-site':'same-origin','x-kdl-request':'1'};
  const pair=await request(r,'/m014-phone-connect',{method:'POST',body:{token:new URLSearchParams(new URL(r.pairingUrl).hash.slice(1)).get('pair')},headers:originHeaders});
  const pairCookie=pair.headers['set-cookie']?.[0].split(';')[0];
  const connected=await request(r,'/api/m014/connect',{method:'POST',body:{sessionId:'fictional-session',createdAt:new Date().toISOString()},headers:{...originHeaders,cookie:pairCookie}});
  const headers={...originHeaders,cookie:[pairCookie,connected.headers['set-cookie']?.[0].split(';')[0]].filter(Boolean).join('; '),'x-kdl-page':connected.data?.pageNonce??''};
  return Object.assign(r,{pair,connected,headers,originHeaders,pairCookie,authorization,advance:ms=>{now+=ms;},getCalls:()=>calls});
}
test('LAN certificate, interface and TLS root verification are valid',()=>{
  assert.equal(certificate.boundary.address,info.address);assert.ok(certificate.leaf.checkIP(info.address));assert.equal(certificate.certificateFingerprint.replaceAll(':',''),info.fingerprintSha256);
});
test('default phone preview pairs but cannot create a paid recognition job',async()=>{
  const r=await setup(false);try{assert.equal(r.pair.status,200);assert.equal(r.connected.data.ready,false);assert.equal(r.getCalls(),0);assert.equal((await request(r,'/local-transcription.html')).status,200);}finally{await r.stop();}
});
test('an unpaired browser or a wrong pairing link cannot obtain a gateway grant',async()=>{
  const r=await setup();try{
    const body={sessionId:'another',createdAt:new Date().toISOString()};
    assert.equal((await request(r,'/api/m014/connect',{method:'POST',body,headers:r.originHeaders})).status,401);
    assert.equal((await request(r,'/m014-phone-connect',{method:'POST',body:{token:'wrong'},headers:r.originHeaders})).status,401);
    for(const extra of [{origin:'https://attacker.invalid'},{'sec-fetch-site':'cross-site'},{'x-kdl-request':'0'},{host:'attacker.invalid'}])assert.equal((await request(r,'/api/m014/connect',{method:'POST',body,headers:{...r.headers,...extra}})).status,403);
    assert.equal(r.getCalls(),0);
  }finally{await r.stop();}
});
test('TLS uses secure scoped cookies and the loopback gateway identity without exposing service secrets',async()=>{
  const r=await setup();try{
    assert.equal(r.connected.data.ready,true);for(const result of [r.pair,r.connected]){assert.match(result.headers['set-cookie'][0],/Secure/);assert.match(result.headers['set-cookie'][0],/HttpOnly/);assert.match(result.headers['set-cookie'][0],/SameSite=Strict/);assert.ok(!result.text.includes(KEY)&&!result.text.includes(TOKEN));}
    assert.match(r.pair.headers['set-cookie'][0],new RegExp('kdl_phone_'+r.server.address().port));assert.match(r.connected.headers['set-cookie'][0],new RegExp('kdl_m014_'+r.server.address().port));
  }finally{await r.stop();}
});
test('three paired submissions traverse TLS once each and cannot exceed the separate phone allowance',async()=>{
  const r=await setup(),bytes=Buffer.alloc(128);try{
    for(let i=0;i<3;i++){
      const m=metadata(r.inner.manager.instanceId,bytes),reserved=await request(r,'/api/v1/asr/jobs',{method:'POST',body:m,headers:r.headers});assert.equal(reserved.status,201);
      const path='/api/v1/asr/jobs/'+reserved.data.job.ticket;
      for(let j=0;j<2;j++)assert.equal((await request(r,path+'/audio',{method:'PUT',body:bytes,headers:{...r.headers,'content-type':m.mimeType}})).status,202);
      const query=await request(r,path,{headers:r.headers});assert.equal(query.data.job.result.text,'虚构手机测试原句');assert.ok(!query.text.includes(KEY)&&!query.text.includes(TOKEN));
    }
    assert.equal(r.getCalls(),3);assert.equal(r.authorization.remaining(),0);
    assert.equal((await request(r,'/api/v1/asr/jobs',{method:'POST',body:metadata(r.inner.manager.instanceId,bytes),headers:r.headers})).status,503);
  }finally{await r.stop();}
});
test('phone pairing expiry blocks new API use while local saved-data files remain available',async()=>{
  const r=await setup();try{r.advance(3600001);assert.equal((await request(r,'/api/m014/connect',{method:'POST',body:{sessionId:'fictional-session',createdAt:new Date().toISOString()},headers:r.headers})).status,401);
    assert.equal((await request(r,'/local-transcription.html')).status,200);assert.equal(r.getCalls(),0);
  }finally{await r.stop();}
});

test('paired phone can start a second classroom while the first keeps separate query authority',async()=>{
  const r=await setup(),bytes=Buffer.alloc(128);
  try{
    const first=metadata(r.inner.manager.instanceId,bytes);
    const reserved=await request(r,'/api/v1/asr/jobs',{method:'POST',body:first,headers:r.headers});
    assert.equal(reserved.status,201);
    const second=await request(r,'/api/m014/connect',{method:'POST',body:{sessionId:'second-phone-class',createdAt:new Date().toISOString()},headers:r.headers});
    assert.equal(second.status,200);assert.equal(second.data.ready,true);
    assert.notEqual(second.data.pageNonce,r.connected.data.pageNonce);
    assert.equal(second.headers['set-cookie'],undefined);
    const nextHeaders={...r.headers,'x-kdl-page':second.data.pageNonce};
    const path='/api/v1/asr/jobs/'+reserved.data.job.ticket;
    assert.equal((await request(r,path,{headers:nextHeaders})).status,401);
    assert.equal((await request(r,path+'/audio',{method:'PUT',body:bytes,headers:{...r.headers,'content-type':first.mimeType}})).status,202);
    assert.equal((await request(r,path,{headers:r.headers})).data.job.result.text,'虚构手机测试原句');
    const next=metadata(r.inner.manager.instanceId,bytes,{sessionId:'second-phone-class'});
    const nextJob=await request(r,'/api/v1/asr/jobs',{method:'POST',body:next,headers:nextHeaders});
    assert.equal(nextJob.status,201);
    assert.equal((await request(r,'/api/v1/asr/jobs/'+nextJob.data.job.ticket+'/audio',{method:'PUT',body:bytes,headers:{...nextHeaders,'content-type':next.mimeType}})).status,202);
    assert.equal(r.getCalls(),2);assert.equal(r.authorization.remaining(),1);
  }finally{await r.stop();}
});
test('private paths and request URL secrets are never served by the phone edge',async()=>{
  const r=await setup();try{for(const path of ['/server.key','/.env','/backend/m014-server.mjs','/api/not-allowed'])assert.notEqual((await request(r,path,{headers:r.headers})).status,200);
    assert.notEqual((await request(r,'/?token=anything')).status,200);assert.equal((await request(r,'/local-transcription.html',{method:'POST',body:{}})).status,405);
    assert.ok((await request(r,'/m014-phone-connect.js')).text.includes('history.replaceState'));
  }finally{await r.stop();}
});
test('out-of-subnet peers, insecure sockets and duplicate critical headers fail closed',()=>{
  const origin=`https://${info.address}:4194`,req={socket:{encrypted:true,remoteAddress:info.address},headers:{host:new URL(origin).host},rawHeaders:['host',new URL(origin).host],url:'/'};
  for(const extra of [{socket:{encrypted:true,remoteAddress:'192.168.2.55'}},{socket:{encrypted:false,remoteAddress:info.address}},{rawHeaders:[...req.rawHeaders,'Host',new URL(origin).host]}])assert.throws(()=>checkPhoneBoundary({...req,...extra},origin,certificate.boundary));
});
