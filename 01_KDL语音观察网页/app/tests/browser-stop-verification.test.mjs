import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, connect as connectTcp } from 'node:net';
import { connect as connectTls } from 'node:tls';
import { once } from 'node:events';
import https from 'node:https';
import { mkdtemp, mkdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { changeMember } from '../backend/m025-members.mjs';
import { openWriterInventory } from '../backend/core/writer-inventory.mjs';
import { startBrowserStopControl, assertBrowserStopProofCurrent, browserStopProofSignal, withBrowserStopProofRead } from '../backend/core/browser-stop-verification.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
let certificatePromise;
async function certificate() {
  certificatePromise ??= (async () => {
    const path = process.env.KDL_M023_CERT_CONFIG ?? JSON.parse(execFileSync('pwsh.exe', ['-NoProfile','-File',resolve('scripts/prepare-m023-certificate.ps1')], { encoding:'utf8', windowsHide:true })).configPath;
    return rehearsalCertificate(path);
  })(); return certificatePromise;
}
async function port() {
  const server = createServer(); await new Promise(done => server.listen(0,'127.0.0.1',done));
  const value = server.address().port; await new Promise(done => server.close(done)); return value;
}
async function setup(t, { other = false, unbound = false } = {}) {
  const home = await mkdtemp(join(tmpdir(),'kdl-6f-browser-stop-fictional-')), stateDirectory = join(home,'state'); await mkdir(stateDirectory);
  const { token } = changeMember(stateDirectory,'create','observer');
  const origin = 'https://127.0.0.1:9443', controlOrigin = 'https://127.0.0.1:' + await port();
  const registry = openWriterInventory({ directory:join(home,'registry'), stateDirectory, dataNamespace:'fictional-browser-6f', origin });
  registry.register({ operationId:'register-profile', participant:{ id:'original-browser', kind:'managed-browser', protocol:'nuxt-fence-v1', origin, profileId:'profile-original' } });
  if (other) registry.register({ operationId:'register-offline', participant:{ id:'offline-browser', kind:'offline-device', protocol:'nuxt-fence-v1', origin, profileId:'profile-offline' } });
  const review = registry.beginReview({ operationId:'original-stop-operation' }), keys = generateKeyPairSync('ec',{ namedCurve:'prime256v1' });
  const cert = await certificate();
  const binding = { participantId:'original-browser', profileId:'profile-original', memberId:'observer', publicKey:keys.publicKey.export({format:'jwk'}), publicKeySha256:hash(keys.publicKey.export({format:'der',type:'spki'})) };
  const controller = await startBrowserStopControl({ review, controlOrigin, memberDirectory:stateDirectory, controlDirectory:join(home,'browser-control'), tls:cert, bindings:unbound?[]:[binding] });
  const connections = [];
  t.after(async () => { for (const req of connections) req.destroy(); await controller.close(); registry.close(); });
  const request = (path, body, { overrideHeaders = {}, streaming = false } = {}) => new Promise((resolve, reject) => {
    const raw = Buffer.from(JSON.stringify(body));
    const req = https.request(controlOrigin + path, { method:'POST',ca:cert.ca,headers:{ origin,'x-kdl-maintenance':'1',cookie:'kdl_team='+token,'content-type':'application/json','content-length':raw.length,...overrideHeaders } },res=> {
      const chunks=[]; let first=false;
      res.on('data',chunk=> { chunks.push(chunk); if (streaming && !first) { first=true; resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks)),req,res}); } });
      res.on('end',()=> { if (!first) resolve({status:res.statusCode,body:JSON.parse(Buffer.concat(chunks)),req,res}); });
      res.on('error',()=>{});
    }); connections.push(req); req.on('error',reject); req.end(raw);
  });
  async function challenge() { const result=await request('/maintenance/challenge',{participantId:'original-browser'}); assert.equal(result.status,200); return result.body; }
  function signed(challenge, { privateKey = keys.privateKey, snapshotSha256 = 'b'.repeat(64), localEpoch = 'original-local-epoch' } = {}) {
    const signature = sign('sha256',Buffer.from(JSON.stringify({challenge,localEpoch,snapshotSha256,durableHold:true})),{key:privateKey,dsaEncoding:'ieee-p1363'}).toString('base64url');
    return {participantId:'original-browser',challenge,localEpoch,snapshotSha256,signature};
  }
  async function hold() { const body=signed(await challenge()); const response=await request('/maintenance/hold',body,{streaming:true}); assert.equal(response.status,200); return {body,...response}; }
  return { home,stateDirectory,registry,review,controller,request,challenge,signed,hold,keys,binding,controlOrigin,cert };
}

test('a JSON death declaration cannot authorize a new browser stop round', async t => {
  const f = await setup(t);
  const reply = await f.request('/maintenance/recovery-challenge', { participantId: 'original-browser' });
  assert.equal(reply.status, 409); assert.equal(reply.body.error.code, 'BROWSER_STOP_RECOVERY_PROOF_REQUIRED');
  await f.controller.close();
  await assert.rejects(startBrowserStopControl({ review: f.review, controlOrigin: f.controlOrigin,
    memberDirectory: f.stateDirectory, controlDirectory: join(f.home, 'next-control'), tls: f.cert, bindings: [f.binding],
    recovery: { supervisorProof: { stopped: true, pid: 0, phase: 'COMMITTED' }, previousControlDirectory: join(f.home, 'browser-control') } }),
  { code: 'SUPERVISOR_LEASE_PROOF_INVALID' });
  assert.equal(f.registry.status().participants.length, 1);
});

test('closing the original control listener also ends idle TLS and incomplete-handshake connections', async t => {
  const f = await setup(t), port = Number(new URL(f.controlOrigin).port);
  const tls = connectTls({ host: '127.0.0.1', port, ca: f.cert.ca }); tls.on('error', () => {});
  const tcp = connectTcp({ host: '127.0.0.1', port }); tcp.on('error', () => {});
  let closing, timer;
  try {
    await Promise.all([once(tls, 'secureConnect'), once(tcp, 'connect')]);
    closing = f.controller.close();
    const result = await Promise.race([closing.then(() => 'closed'), new Promise(done => { timer = setTimeout(() => done('still-waiting'), 2000); })]);
    assert.equal(result, 'closed', 'An unused browser connection must not keep a stopped controller listening');
  } finally {
    clearTimeout(timer); tls.destroy(); tcp.destroy(); await closing;
  }
});

test('actual TLS member/profile challenge grants a capability only inside its live original interval', async t=> {
  const f=await setup(t); const original=await f.hold(); let old;
  assert.equal(original.body.status,'HOLD_CONNECTED');
  await f.controller.withProof(async proof=> {
    old=proof; const rows=assertBrowserStopProofCurrent(proof,f.review);
    assert.equal(rows[0].snapshotSha256,'b'.repeat(64)); assert.equal(rows[0].memberId,'observer');
    assert.equal(rows[0].takeoverSafe,true);
    assert.throws(()=>assertBrowserStopProofCurrent(JSON.parse(JSON.stringify(proof)),f.review),{code:'BROWSER_STOP_PROOF_INVALID'});
    assert.throws(()=>assertBrowserStopProofCurrent(proof,{...f.review}),{code:'WRITER_INVENTORY_PROOF_INVALID'});
    await assert.rejects(f.controller.close(),{code:'BROWSER_STOP_READER_BUSY'});
  });
  assert.throws(()=>assertBrowserStopProofCurrent(old,f.review),{code:'BROWSER_STOP_PROOF_INVALID'});
});
test('connection loss aborts protected work and cannot be treated as retired or stopped',async t=> {
  const f=await setup(t), held=await f.hold();
  await assert.rejects(f.controller.withProof(async proof=> {
    const signal=browserStopProofSignal(proof,f.review);
    const lost=new Promise(done=>signal.addEventListener('abort',done,{once:true})); held.req.destroy(); await lost;
    assert.equal(signal.aborted,true); assertBrowserStopProofCurrent(proof,f.review);
  }),{code:'BROWSER_STOP_CONNECTION_LOST'});
  assert.deepEqual(f.controller.status().connected,[]);
  await assert.rejects(f.controller.withProof(async()=>{}),{code:'BROWSER_STOP_PARTICIPANT_UNRESOLVED'});
});

test('an asynchronous reader retains its original connection and blocks close after the outer callback returns', async t => {
  const f = await setup(t); await f.hold(); let proof, reader, finish, entered;
  const waiting = new Promise(done => { finish = done; }), ready = new Promise(done => { entered = done; });
  let settled = false;
  const outer = f.controller.withProof(async token => {
    proof = token;
    reader = withBrowserStopProofRead(token, f.review, async () => { entered(); await waiting; assertBrowserStopProofCurrent(token, f.review); });
  }).then(() => { settled = true; });
  await ready; await new Promise(done => setImmediate(done));
  assert.equal(settled, false);
  await assert.rejects(f.controller.close(), { code: 'BROWSER_STOP_READER_BUSY' });
  await assert.rejects(withBrowserStopProofRead(proof, f.review, async () => {}), { code: 'BROWSER_STOP_PROOF_CLOSING' });
  finish(); await reader; await outer;
  assert.equal(settled, true);
  assert.throws(() => assertBrowserStopProofCurrent(proof, f.review), { code: 'BROWSER_STOP_PROOF_INVALID' });
  assert.throws(() => f.controller.complete({ status: 'COMMITTED' }), { code: 'COLLECTION_HANDOFF_COMPLETION_INVALID' });
});
test('unbound and offline participants cannot disappear from full finite-roster verification',async t=> {
  const f=await setup(t,{other:true}); await f.hold();
  await assert.rejects(f.controller.withProof(async()=>{}),{code:'BROWSER_STOP_PARTICIPANT_UNRESOLVED'});
  assert.equal(f.registry.status().participants.length,2);
});
test('wrong cookie, origin, unknown profile, extra fields and business routes fail before a hold',async t=> {
  const f=await setup(t);
  for(const [path,body,opts] of [
    ['/maintenance/challenge',{participantId:'original-browser'},{overrideHeaders:{cookie:'kdl_team='+'x'.repeat(43)}}],
    ['/maintenance/challenge',{participantId:'original-browser'},{overrideHeaders:{origin:'https://other.invalid'}}],
    ['/maintenance/challenge',{participantId:'unknown'},{}],
    ['/maintenance/challenge',{participantId:'original-browser',stopped:true},{}],
    ['/api/asr/submit',{participantId:'original-browser'},{}],
  ]) assert.equal((await f.request(path,body,opts)).status,409);
  assert.deepEqual(f.controller.status().connected,[]);
});
test('nonce, original operation, snapshot hash, local epoch and key are signature-bound',async t=> {
  const f=await setup(t), challenge=await f.challenge(), wrong=generateKeyPairSync('ec',{namedCurve:'prime256v1'});
  for (const body of [
    f.signed(challenge,{privateKey:wrong.privateKey}),
    {...f.signed(challenge),snapshotSha256:'c'.repeat(64)},
    {...f.signed(challenge),localEpoch:'different-local-epoch'},
    f.signed({...challenge,operationId:'different-operation'}),
  ]) assert.equal((await f.request('/maintenance/hold',body)).status,409);
  const body=f.signed(challenge), first=await f.request('/maintenance/hold',body,{streaming:true}); assert.equal(first.status,200);
  assert.equal((await f.request('/maintenance/hold',body)).status,409);
});
test('member revocation invalidates a live proof without resetting original browser identity',async t=> {
  const f=await setup(t); await f.hold();
  await assert.rejects(f.controller.withProof(async proof=> { changeMember(f.stateDirectory,'revoke','observer'); assertBrowserStopProofCurrent(proof,f.review); }),{code:'UNAUTHORIZED'});
  assert.equal(f.registry.status().participants[0].profileId,'profile-original');
});
test('fresh roster revision invalidates old controller and authenticated receipt',async t=> {
  const f=await setup(t); await f.hold();
  f.registry.register({operationId:'new-unresolved-process',participant:{id:'unknown-process',kind:'external-process',protocol:'unmanaged'}});
  await assert.rejects(f.controller.withProof(async()=>{}),{code:'WRITER_INVENTORY_REVIEW_STALE'});
});
