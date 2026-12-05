import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { request as httpsRequest } from 'node:https';
import { createAudioDiagnostics } from '../../backend/asr/audio-diagnostics.mjs';
import { decoderMessageCodes, validateAudio } from '../../backend/asr/audio.mjs';
import { sha256 } from '../../backend/asr/contract.mjs';
import { asrConfiguration } from '../../config/asr.mjs';
import { diagnosticAssets } from '../../scripts/start-m014-audio-check.mjs';
import { loadM014LanCertificate,createM014IphoneServer } from '../../backend/m014-iphone.mjs';
import { config,fixture,metadata,KEY,TOKEN } from '../m013/helpers.mjs';

const info=JSON.parse(await readFile(new URL('../../evidence/m012-iphone-lan/certificate-info.json',import.meta.url),'utf8'));
const certificate=await loadM014LanCertificate(info.configPath),assets=await diagnosticAssets();
const headersFor=b=>({'content-type':'audio/webm; codecs=opus','x-kdl-audio-duration':'1200','x-kdl-audio-sha256':sha256(b)});
function request(r,path,{method='GET',body,headers={}}={}){
  const bytes=body===undefined?undefined:Buffer.isBuffer(body)?body:Buffer.from(JSON.stringify(body));
  return new Promise((done,reject)=>{const req=httpsRequest(r.origin+path,{method,agent:false,ca:certificate.ca,servername:'',headers:{...(bytes?{'content-length':bytes.length,'content-type':'application/json'}:{}),...headers}},res=>{const chunks=[];res.on('data',b=>chunks.push(b));res.on('end',()=>{const text=Buffer.concat(chunks).toString();let data;try{data=JSON.parse(text);}catch{}done({status:res.statusCode,data,text,headers:res.headers});});});req.on('error',reject);req.setTimeout(12000,()=>req.destroy(Error('timeout')));req.end(bytes);});
}
test('decoder diagnostics keep strict production verdict and report only fixed categories',async()=>{
  const reports=[],diag=createAudioDiagnostics({...config(),onReport:r=>reports.push(r)}),bytes=fixture(),before=sha256(bytes);
  const good=await diag(bytes,headersFor(bytes));assert.equal(good.code,'OK');assert.equal(good.cloudCalls,0);assert.equal(good.sourceUnchanged,true);assert.deepEqual(good.stages.map(s=>s.phase),['probe','decode']);assert.equal(sha256(bytes),before);
  const bad=bytes.subarray(0,40);let oldCode;try{await validateAudio(bad,metadata('fixture',bad),config());}catch(e){oldCode=e.code;}
  const rejected=await diag(bad,headersFor(bad));assert.equal(rejected.code,oldCode);assert.equal(reports.length,2);assert.equal(rejected.stages[0].code,'AUDIO_INVALID');
  assert.deepEqual(decoderMessageCodes(`secret ${KEY} ${TOKEN} EBML header parsing failed at arbitrary/path/class-name`),['EBML_INVALID','HEADER_INVALID']);
  const output=JSON.stringify(reports);assert.ok(!output.includes(KEY)&&!output.includes(TOKEN)&&!output.includes('class-name'));
});
test('offline diagnostics reject metadata tampering before decoding and have a hard six-check cap',async()=>{
  const diag=createAudioDiagnostics(config()),bytes=fixture(),h=headersFor(bytes);
  for(const patch of [{'x-kdl-audio-sha256':'0'.repeat(64)},{'x-kdl-audio-duration':'25001'},{'content-type':'video/webm'},{'x-kdl-audio-duration':'1e3'}])await assert.rejects(diag(bytes,{...h,...patch}));
  for(let i=0;i<6;i++)assert.equal((await diag(bytes,h)).code,'OK');await assert.rejects(diag(bytes,h),{code:'BUSY'});
});
test('diagnostic runtime cannot coexist with live credentials or paid authorization',async()=>{
  for(const options of [{configuration:config()},{configuration:asrConfiguration({KDL_ASR_API_KEY:KEY})},{authorization:{enabled:true}}])await assert.rejects(createM014IphoneServer({certificate,...assets,diagnostics:()=>{},...options}),/DIAGNOSTICS_REQUIRE_DISABLED_ASR/);
});
test('TLS diagnostic requires pairing and same origin, disables all ASR routes and preserves product assets',async()=>{
  const reports=[],r=await createM014IphoneServer({certificate,...assets,configuration:asrConfiguration({}),diagnostics:createAudioDiagnostics({...config(),onReport:report=>reports.push(report)})});
  try{
    const origin={origin:r.origin,'sec-fetch-site':'same-origin','x-kdl-request':'1'},bytes=fixture(),audioHeaders={...origin,...headersFor(bytes)};
    assert.equal((await request(r,'/m014-audio-check',{method:'POST',body:bytes,headers:audioHeaders})).status,401);
    const paired=await request(r,'/m014-phone-connect',{method:'POST',body:{token:new URLSearchParams(new URL(r.pairingUrl).hash.slice(1)).get('pair')},headers:origin});
    const cookie=paired.headers['set-cookie'][0].split(';')[0],headers={...audioHeaders,cookie};
    for(const patch of [{origin:'https://other.invalid'},{'sec-fetch-site':'cross-site'},{'x-kdl-request':'0'}])assert.equal((await request(r,'/m014-audio-check',{method:'POST',body:bytes,headers:{...headers,...patch}})).status,403);
    assert.equal(reports.length,0);
    const result=await request(r,'/m014-audio-check',{method:'POST',body:bytes,headers});assert.equal(result.data.code,'OK');assert.equal(reports.length,1);
    for(const path of ['/api/m014/connect','/api/m014/recover','/api/v1/asr/jobs'])assert.equal((await request(r,path,{method:'POST',body:{},headers:{...origin,cookie}})).data.error.code,'ASR_DISABLED');
    assert.equal((await request(r,'/m014-audio-check.html')).status,200);const product=await request(r,'/local-transcription.html');assert.equal(product.status,200);assert.equal(product.text,assets.assets.get('/local-transcription.html').bytes.toString());
    assert.ok(!JSON.stringify(result).includes(KEY)&&!JSON.stringify(result).includes(TOKEN));
  }finally{await r.stop();}
});
