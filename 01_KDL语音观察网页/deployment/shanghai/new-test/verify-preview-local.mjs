// Fictional local HTTPS verification only. No server connection or provider exists here.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createServer } from 'node:net';
import https from 'node:https';
import { randomUUID, randomBytes } from 'node:crypto';
import { mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startPreview } from './start-preview.mjs';
import { DatabaseSync } from 'node:sqlite';

const app = fileURLToPath(new URL('../../../app/', import.meta.url));
const bundle = resolve(process.argv.find(arg => arg.startsWith('--bundle='))?.slice(9) ?? '');
assert.ok(process.argv.some(arg => arg.startsWith('--bundle=')), 'explicit frozen bundle required');
const application = JSON.parse(await readFile(resolve(bundle, 'application-release.json'), 'utf8'));
const iflytekFixture = process.argv.includes('--iflytek-fixture');
let cloudCalls = 0;
if (iflytekFixture) {
  globalThis.fetch = async () => { cloudCalls++; throw Error('FIXTURE_NETWORK_FORBIDDEN'); };
  globalThis.WebSocket = class { constructor() { cloudCalls++; throw Error('FIXTURE_NETWORK_FORBIDDEN'); } };
}
const privateRoot = await mkdtemp(resolve(tmpdir(), 'kdl-preview-private-'));
const stateDirectory = resolve(tmpdir(), 'kdl-shanghai-preview-' + randomUUID());
const certResult = JSON.parse(execFileSync('pwsh.exe', ['-NoProfile','-File', resolve(app,'scripts/prepare-m023-certificate.ps1')], {encoding:'utf8',windowsHide:true,timeout:30000}).trim());
const certificateDirectory = dirname(certResult.configPath);
const socket = createServer(); await new Promise((done,reject)=>{socket.once('error',reject);socket.listen(0,'127.0.0.1',done);});
const port = socket.address().port; await new Promise(done=>socket.close(done));
const origin = 'https://127.0.0.1:' + port;
const secrets = { schema:'kdl.shanghai-preview.seed.v1', passwords: Object.fromEntries(['admin','android','iphone'].map(name=>[name,randomBytes(18).toString('base64url')])) };
const seedPath = resolve(privateRoot,'seed.private.json'), configPath=resolve(privateRoot,'config.private.json');
await writeFile(seedPath,JSON.stringify(secrets),{mode:0o600});
const config={schema:'kdl.shanghai-preview.config.v1', apiRoot:resolve(bundle,application.components.api.home,'releases',application.components.api.releaseId),
  frontendStage:resolve(bundle,application.components.frontend.home,application.components.frontend.directory), stateDirectory,
  certificatePath:resolve(certificateDirectory,'server.crt'),keyPath:resolve(certificateDirectory,'server.key'),seedPath,origin,port,localTest:true};
if (iflytekFixture) {
  const keyFile=resolve(privateRoot,'fictional-keys.json'), iflytekConfigPath=resolve(privateRoot,'iflytek.private.json');
  await writeFile(keyFile,JSON.stringify({appId:'fictional-app',apiKey:'fictional-key',apiSecret:'fictional-secret'}),{mode:0o600});
  await writeFile(iflytekConfigPath,JSON.stringify({schema:'kdl.iflytek.configuration.v1',keyFile,
    authorization:{id:'fictional-preview-trial',approvalRef:'isolated-no-network-fixture',expiresAt:new Date(Date.now()+86400000).toISOString(),maxAudioMs:18000000,maxVoiceprintRequests:10000},
    voiceprints:{enabled:true,matchThreshold:0.85,matchMargin:0.1,allowStitchedSamples:false}}),{mode:0o600});
  config.iflytekConfigPath=iflytekConfigPath;
}
await writeFile(configPath,JSON.stringify(config),{mode:0o600});
const request=(path,{method='GET',body,cookie,csrf}={})=>new Promise((done,reject)=>{
  const bytes=body===undefined?undefined:Buffer.from(JSON.stringify(body));
  const req=https.request(origin+path,{method,agent:false,rejectUnauthorized:false,headers:{origin,'sec-fetch-site':'same-origin','x-kdl-request':'1',...(cookie?{cookie}:{}),...(csrf?{'x-csrf-token':csrf}:{}),...(bytes?{'content-type':'application/json','content-length':bytes.length}:{})}},res=>{
    const chunks=[];res.on('data',chunk=>chunks.push(chunk));res.on('error',reject);res.on('end',()=>{const text=Buffer.concat(chunks).toString();let value;try{value=JSON.parse(text);}catch{}done({status:res.statusCode,headers:res.headers,text,value});});
  });req.on('error',reject);req.end(bytes);
});
let runtime,checks=0;
const check=(action)=>{action();checks++;};
try{
  runtime=await startPreview(configPath);
  check(()=>assert.equal(runtime.status().paidServicesEnabled,iflytekFixture));
  check(()=>assert.equal(runtime.status().worker.executionRole,'enqueue-only'));
  check(()=>assert.equal((runtime.status()).configuredRealProviders,iflytekFixture?1:0));
  check(()=>assert.equal((runtime.status()).providerGuardInvocations,0));
  check(()=>assert.equal(runtime.online.workspace('shanghai-preview-admin').classes.length,1));
  const identities={},cookies={};
  for(const role of ['admin','android','iphone']){
    const logged=await request('/api/auth/login',{method:'POST',body:{username:'preview-'+role,password:secrets.passwords[role]}});
    check(()=>assert.equal(logged.status,200));cookies[role]=logged.headers['set-cookie'][0].split(';')[0];
    check(()=>assert.match(logged.headers['set-cookie'][0],/HttpOnly; Secure; SameSite=Strict/));
    const session=await request('/api/online/session',{cookie:cookies[role]});
    check(()=>assert.equal(session.status,200));identities[role]=session.value.member.id;
    check(()=>assert.equal(session.value.member.role,role==='admin'?'admin':'observer'));
    const tgmd=await request('/api/tgmd/workspace',{cookie:cookies[role]});check(()=>assert.equal(tgmd.status,200));
    check(()=>assert.equal(tgmd.value.protocol,'kdl.tgmd.v1'));
    const collaboration=await request('/api/tgmd/collaboration',{cookie:cookies[role]});check(()=>assert.equal(collaboration.value.memberId,identities[role]));
  }
  const page=await request('/app/');check(()=>assert.equal(page.status,200));check(()=>assert.match(page.text,/nuxt|__NUXT/i));
  check(()=>assert.equal((runtime.online.accounts.list(identities.admin)).accounts.length,3));
  const permission=await request('/api/online/accounts',{cookie:cookies.android});check(()=>assert.equal(permission.status,403));
  const disabledConfig=await request('/api/fusion/config',{cookie:cookies.android});check(()=>assert.equal(disabledConfig.status,200));check(()=>assert.equal(disabledConfig.value.modelRoute,'disabled'));
  const deniedAsr=await request('/api/m014/connect',{cookie:cookies.android,method:'POST',body:{}});check(()=>assert.ok(deniedAsr.status>=400));
  check(()=>assert.equal(runtime.status().providerGuardInvocations,0));
  const oldClassId=runtime.online.workspace(identities.admin).classes[0].id;
  const interviewList=await request('/api/online/interviews?classId='+encodeURIComponent(oldClassId),{cookie:cookies.admin});
  check(()=>assert.equal(interviewList.status,200));
  check(()=>assert.equal(interviewList.value.capabilities.cloudTranscription,iflytekFixture));
  check(()=>assert.equal(interviewList.value.capabilities.voiceprintRegistration,iflytekFixture));
  if(iflytekFixture){
    const db=new DatabaseSync(resolve(stateDirectory,'online-interviews.sqlite'));
    try { db.prepare('INSERT INTO interview_speech_usage(id,data) VALUES(1,?)').run(JSON.stringify({audioMs:12000,voiceprintRequests:3,authorizations:{}})); }
    finally { db.close(); }
  }
  const roster=runtime.online.execute(identities.admin,{operationId:randomUUID(),expectedRevision:runtime.online.workspace(identities.admin).revision,command:'saveRoster',payload:{schoolName:'虚构学校',className:'保留检查班',students:[{name:'测试学生11',number:'011'}]}}).result;
  const changedPassword='Local-Verification-Reset-'+randomBytes(12).toString('hex');
  await runtime.online.accounts.execute(identities.admin,{operationId:randomUUID(),command:'setCredentials',payload:{memberId:identities.iphone,username:'preview-iphone',password:changedPassword}});
  check(()=>assert.ok(roster.id));
  const firstStatus=runtime.status();await runtime.stop();runtime=undefined;
  // Seed is deliberately unavailable after the successful first bootstrap.
  await writeFile(seedPath,'{"removedAfterInitialization":true}',{mode:0o600});
  runtime=await startPreview(configPath);
  check(()=>assert.equal(runtime.online.workspace(identities.admin).classes.length,1));check(()=>assert.equal(runtime.online.workspace(identities.admin).classes[0].id,oldClassId));
  check(()=>assert.ok(runtime.online.workspace(identities.admin).rosters.some(item=>item.id===roster.id)));
  const again=await request('/api/auth/login',{method:'POST',body:{username:'preview-iphone',password:changedPassword}});check(()=>assert.equal(again.status,200));
  const oldLogin=await request('/api/auth/login',{method:'POST',body:{username:'preview-iphone',password:secrets.passwords.iphone}});check(()=>assert.equal(oldLogin.status,401));
  check(()=>assert.equal(runtime.online.accounts.list(identities.admin).accounts.length,3));
  check(()=>assert.equal(runtime.status().providerGuardInvocations,0));
  if(iflytekFixture){
    const db=new DatabaseSync(resolve(stateDirectory,'online-interviews.sqlite'),{readOnly:true});
    try { check(()=>assert.deepEqual(JSON.parse(db.prepare('SELECT data FROM interview_speech_usage WHERE id=1').get().data),{audioMs:12000,voiceprintRequests:3,authorizations:{}})); }
    finally { db.close(); }
    check(()=>assert.equal(runtime.status().iflytek.available,true));
    check(()=>assert.equal(runtime.status().analysis.enabled,false));
    check(()=>assert.equal(runtime.status().asr.enabled,false));
    check(()=>assert.equal(cloudCalls,0));
  }
  const invalidConfigPath=resolve(privateRoot,'invalid.private.json');await writeFile(invalidConfigPath,JSON.stringify({...config,stateDirectory:resolve(app,'state')}),{mode:0o600});
  await assert.rejects(startPreview(invalidConfigPath),/PREVIEW_LOCAL_TEST_ROOT_REQUIRED/);checks++;
  if(iflytekFixture){
    await runtime.stop();runtime=undefined;
    const expired=JSON.parse(await readFile(config.iflytekConfigPath,'utf8'));expired.authorization.expiresAt=new Date(Date.now()-60000).toISOString();
    await writeFile(config.iflytekConfigPath,JSON.stringify(expired),{mode:0o600});runtime=await startPreview(configPath);
    check(()=>assert.equal(runtime.status().paidServicesEnabled,false));
    check(()=>assert.equal(runtime.status().iflytek.authorizationExpired,true));
    check(()=>assert.ok(runtime.online.workspace(identities.admin).rosters.some(item=>item.id===roster.id)));
    check(()=>assert.equal((runtime.online.accounts.list(identities.admin)).accounts.length,3));
    check(()=>assert.equal(cloudCalls,0));
  }
  const report={schema:'kdl.shanghai-preview.local-verification.v1',checks,passed:true,realProviderCalls:cloudCalls,iflytekFixture,providerGuardInvocations:0,
    frontendStageId:firstStatus.frontendStageId,nitroSha256:firstStatus.nitroSha256,restartPreservedAccounts:true,restartPreservedPasswordReset:true,restartPreservedRoster:true,oldProductionDirectoryRejected:true};
  await writeFile(new URL('./local-verification.json',import.meta.url),JSON.stringify(report,null,2)+'\n');
  console.log(JSON.stringify(report));
}finally{await runtime?.stop();}
