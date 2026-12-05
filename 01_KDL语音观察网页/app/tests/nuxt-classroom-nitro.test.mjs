import test, { before } from 'node:test';
import assert from 'node:assert/strict';
import https from 'node:https';
import { createServer } from 'node:https';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomUUID, createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { createTeamServer } from '../backend/m025-server.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';
import { appRoot } from '../scripts/files.mjs';

let artifact, certificate;
before(async () => {
  artifact = await loadClassroomNitro();
  if (process.env.KDL_M023_CERT_CONFIG) certificate = await rehearsalCertificate();
  else {
    assert.equal(process.platform, 'win32', 'Supply an isolated KDL_M023_CERT_CONFIG outside Windows.');
    const result = execFileSync(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe',
      ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
      { encoding: 'utf8', windowsHide: true, timeout: 30000 });
    certificate = await rehearsalCertificate(JSON.parse(result.trim()).configPath);
  }
});

function request(runtime, target, { method = 'GET', body, raw, cookie, csrf, headers = {}, rawHeaders } = {}) {
  const bytes = raw ?? (body === undefined ? undefined : Buffer.from(JSON.stringify(body)));
  return new Promise((done, reject) => {
    const call = https.request(runtime.origin + target, { method, ca: certificate.ca, servername: 'localhost', agent: false,
      headers: rawHeaders ?? { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1',
        ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}), ...headers } }, response => {
      const chunks = []; response.on('data', chunk => chunks.push(chunk)); response.on('error', reject);
      response.on('end', () => {
        const bytes = Buffer.concat(chunks); let value;
        try { value = JSON.parse(bytes.toString('utf8')); } catch {}
        done({ status: response.statusCode, headers: response.headers, bytes, value });
      });
    });
    call.on('error', reject); call.setTimeout(5000, () => call.destroy(Error('FICTIONAL_NITRO_TIMEOUT'))); call.end(bytes);
  });
}

async function fixture(t, { label = 'A', nitro = true, hooks = false, teamOptions = {}, nitroCapabilities = artifact.capabilities } = {}) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-nitro-classroom-'));
  const credentials = Object.fromEntries(['admin', 'alice', 'bob'].map(id => [id, changeMember(directory, 'create', id)]));
  const members = openMembers(directory), clock = { value: Date.parse('2026-10-17T01:00:00Z') };
  let store = openOnlineClassroomStore({ directory, members, now: () => clock.value }); store.initializeAdmin('admin');
  let runtime;
  const calls = [], stacks = [], hookCalls = [], providerCalls = [];
  const proxy = new Proxy({}, { get(_target, property) {
    const value = store[property];
    if (typeof value !== 'function') return value;
    return (...args) => { stacks.push({ property, stack: new Error().stack }); return value.apply(store, args); };
  } });
  const runtimeNitro = nitro ? { ...artifact, capabilities: nitroCapabilities,
    listener(req, res) { calls.push(req.url); return artifact.listener(req, res); } } : undefined;
  const start = port => createTeamServer({ certificate, port, now: () => clock.value,
    assets: new Map([['/local-transcription.html', { bytes: Buffer.from('fictional legacy ' + label), type: 'text/html; charset=utf-8' }]]),
    manifest: { sha256: 'fictional-' + label }, configuration: asrConfiguration({}),
    authorization: { enabled: false, expiresAt: new Date(clock.value - 60000).toISOString(), remaining: () => 0,
      allow() { providerCalls.push('allow'); throw Error('FICTIONAL_SUPPLIER_FORBIDDEN'); } },
    members, onlineClassrooms: proxy, ...(runtimeNitro ? { classroomNitro: runtimeNitro } : {}),
    ...(hooks ? {
      onlineInterviews: { refreshContext(classId) { hookCalls.push(['interviews', classId]); throw Error('FICTIONAL_HOOK_UNAVAILABLE'); } },
      onlineGuidance: { schedule(actor, classId) { hookCalls.push(['guidance', actor, classId]); throw Error('FICTIONAL_HOOK_UNAVAILABLE'); } },
    } : {}),
    dependencies: { transcribe() { providerCalls.push('transcribe'); throw Error('FICTIONAL_SUPPLIER_FORBIDDEN'); } },
    ...teamOptions,
  });
  runtime = await start(0);
  t.after(async () => { try { await runtime.stop(); } finally { store.close(); } });
  const f = { directory, credentials, members, clock, calls, stacks, hookCalls, providerCalls,
    get runtime() { return runtime; }, get store() { return store; },
    async pair(actor) {
      const response = await request(runtime, '/m025-connect', { method: 'POST', body: { token: credentials[actor].token } });
      assert.equal(response.status, 200);
      const cookie = response.headers['set-cookie'][0].split(';')[0];
      const session = await request(runtime, '/api/online/session', { cookie });
      assert.equal(session.status, 200); return { cookie, csrf: session.value.csrfToken };
    },
    command(actor, command, payload, extra = {}) {
      return { operationId: randomUUID(), expectedRevision: store.workspace(actor).revision, command, payload, ...extra };
    },
    async submit(auth, input) { return request(runtime, '/api/online/commands', { method: 'POST', ...auth, body: input }); },
    async restart() {
      const port = runtime.server.address().port; await runtime.stop(); store.close();
      store = openOnlineClassroomStore({ directory, members, now: () => clock.value }); runtime = await start(port);
    },
  };
  return f;
}

async function classroom(f, auth, title = '虚构课堂') {
  const roster = await f.submit(auth, f.command('admin', 'saveRoster', {
    schoolName: '虚构学校', className: title, students: [{ name: '虚构学生甲', number: '01' }, { name: '虚构学生乙', number: '2' }],
  }));
  assert.equal(roster.status, 200);
  const created = await f.submit(auth, f.command('admin', 'createClass', { title, rosterId: roster.value.result.id,
    studentIds: roster.value.result.students.map(item => item.id), indicatorIds: ['U001'], visibility: 'public',
    plannedStartAt: '2026-10-17T02:00:00Z', plannedEndAt: '2026-10-17T02:40:00Z' }));
  assert.equal(created.status, 200); return created.value.result;
}

for (const nitro of [false, true]) test(`command reconciliation through ${nitro ? 'Nitro' : 'legacy'} HTTPS preserves authentication, fences late state and runs no hooks`, async t => {
  const f = await fixture(t, { nitro, hooks: true }), admin = await f.pair('admin'), alice = await f.pair('alice'), bob = await f.pair('bob');
  const c = await classroom(f, admin); assert.equal((await f.submit(alice, f.command('alice', 'joinClass', { classId: c.id }))).status, 200);
  const path = '/api/online/commands/reconcile', old = f.command('alice', 'reportPresence', { classId: c.id, deviceId: 'fictional-device', stage: 'P1' });
  const query = (auth, body = old) => request(f.runtime, path, { method: 'POST', ...auth, body });
  const hooksBefore = f.hookCalls.length, initialStage = f.store.classDetails('alice', c.id).classroom.members.find(row => row.memberId === 'alice').stage;
  assert.equal((await query({ cookie: alice.cookie })).status, 403);
  assert.equal((await query(bob)).status, 403); assert.equal((await request(f.runtime, path, alice)).status, 404);
  const retired = await query(alice); assert.equal(retired.status, 200); assert.equal(retired.value.outcome, 'retired');
  assert.equal(retired.value.actor, 'alice'); assert.equal(f.hookCalls.length, hooksBefore);
  assert.equal(f.store.classDetails('alice', c.id).classroom.members.find(row => row.memberId === 'alice').stage, initialStage);
  assert.equal((await f.submit(alice, old)).status, 409); assert.equal(f.hookCalls.length, hooksBefore);
  const next = f.command('alice', 'reportPresence', { ...old.payload, stage: 'P3' }); const accepted = await f.submit(alice, next); assert.equal(accepted.status, 200);
  const nextHooks = f.hookCalls.length, confirmed = await query(alice, next); assert.equal(confirmed.value.outcome, 'confirmed'); assert.deepEqual(confirmed.value.response, accepted.value);
  assert.equal(f.hookCalls.length, nextHooks); await f.restart(); const refreshedAlice = await f.pair('alice');
  assert.equal((await f.submit(refreshedAlice, old)).status, 409);
  assert.equal((await query(refreshedAlice)).value.outcome, 'retired'); assert.deepEqual(f.providerCalls, []);
});

async function selectionStream(runtime, path, cookie) {
  const events = []; let response, pending = [], stopped = false;
  const call = https.request(runtime.origin + path, { ca: certificate.ca, servername: 'localhost', agent: false,
    headers: { origin: runtime.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', cookie, accept: 'text/event-stream' } });
  const ready = new Promise((resolve, reject) => {
    call.once('error', error => { if (!stopped) reject(error); });
    call.once('response', incoming => {
      response = incoming; assert.equal(incoming.statusCode, 200); assert.match(incoming.headers['content-type'], /^text\/event-stream/);
      let buffer = ''; incoming.setEncoding('utf8');
      incoming.on('data', chunk => { buffer += chunk; let at;
        while ((at = buffer.indexOf('\n\n')) >= 0) { const frame = buffer.slice(0, at); buffer = buffer.slice(at + 2);
          const event = /^event: (.*)$/m.exec(frame)?.[1], data = /^data: (.*)$/m.exec(frame)?.[1], id = /^id: (.*)$/m.exec(frame)?.[1];
          if (event && data) { const row = { event, value: JSON.parse(data), id }; events.push(row); for (const wait of [...pending]) if (wait.predicate(row)) wait.done(row); }
        }
      });
      incoming.on('error', error => { if (!stopped) for (const wait of [...pending]) wait.fail(error); }); resolve();
    });
  });
  call.end(); await ready;
  return { events, close() { stopped = true; response?.destroy(); call.destroy(); for (const wait of [...pending]) wait.fail(Error('stream closed')); },
    wait(predicate, timeout = 6000) { const existing = events.find(predicate); if (existing) return Promise.resolve(existing);
      return new Promise((resolve, reject) => { const wait = { predicate, done(value) { clearTimeout(timer); pending = pending.filter(row => row !== wait); resolve(value); }, fail(error) { clearTimeout(timer); pending = pending.filter(row => row !== wait); reject(error); } }; const timer = setTimeout(() => wait.fail(Error('selection event timeout')), timeout); pending.push(wait); }); } };
}

test('selection SSE uses actual Nitro and HTTPS for three observers, durable cross-process replay, revocation and maintenance', async t => {
  let held = false;
  const f = await fixture(t, { teamOptions: { writeAdmission() { if (held) throw Object.assign(Error('fictional maintenance'), { code: 'COLLECTION_MAINTENANCE_BUSY' }); } } });
  f.credentials.cara = changeMember(f.directory, 'create', 'cara');
  const admin = await f.pair('admin'), auth = {};
  const c = await classroom(f, admin, '虚构三人实时课堂');
  for (const actor of ['alice','bob','cara']) { auth[actor] = await f.pair(actor); assert.equal((await f.submit(auth[actor], f.command(actor,'joinClass',{classId:c.id}))).status,200); }
  const snapshots = {}, streams = {};
  for (const actor of ['alice','bob','cara']) {
    const result = await request(f.runtime,`/api/online/classes/${c.id}/selection-sync/snapshot`,auth[actor]); assert.equal(result.status,200); snapshots[actor]=result.value;
    const snap=result.value; streams[actor]=await selectionStream(f.runtime,`/api/online/classes/${c.id}/selection-sync/events?generation=${snap.streamGeneration}&after=${snap.cursor}`,auth[actor].cookie);
    t.after(()=>streams[actor].close()); await streams[actor].wait(row=>row.event==='ready');
  }
  const classReads = f.stacks.filter(item=>item.property==='classDetails').length;
  const claimed = await f.submit(auth.alice,f.command('alice','claimStudents',{classId:c.id,studentIds:[c.students[0].id]})); assert.equal(claimed.status,200);
  for (const actor of ['alice','bob','cara']) {
    const event = await streams[actor].wait(row=>row.event==='selection.patch'&&row.value.changes.assignments?.upsert.some(item=>item.memberId==='alice'));
    assert.equal(event.id,event.value.streamGeneration+':'+event.value.cursor);
  }
  assert.equal(f.stacks.filter(item=>item.property==='classDetails').length,classReads,'patch delivery did not fetch a classroom for each notification');
  const crossProcess = `import {openMembers} from './backend/m025-members.mjs';import {openOnlineClassroomStore} from './backend/core/online-classroom-store.mjs';const s=openOnlineClassroomStore({directory:process.argv[1],members:openMembers(process.argv[1])});s.execute('bob',{operationId:'fictional-cross-process-claim',expectedRevision:s.workspace('bob').revision,command:'claimStudents',payload:{classId:process.argv[2],studentIds:[process.argv[3]]}});s.close();`;
  const child = spawnSync(process.execPath,['--input-type=module','-e',crossProcess,f.directory,c.id,c.students[1].id],{cwd:appRoot,encoding:'utf8',windowsHide:true,timeout:15000}); assert.equal(child.status,0,child.stderr);
  const remote = await streams.cara.wait(row=>row.event==='selection.patch'&&row.value.changes.assignments?.upsert.some(item=>item.memberId==='bob'));
  streams.cara.close();
  const replay = await selectionStream(f.runtime,`/api/online/classes/${c.id}/selection-sync/events?generation=${snapshots.cara.streamGeneration}&after=${snapshots.cara.cursor}`,auth.cara.cookie); t.after(()=>replay.close());
  const replayed = await replay.wait(row=>row.event==='selection.patch'&&row.value.cursor===remote.value.cursor); assert.deepEqual(replayed.value,remote.value);
  changeMember(f.directory,'revoke','bob'); await streams.bob.wait(row=>row.event==='access-lost');
  held=true; await streams.alice.wait(row=>row.event==='reset-required'&&row.value.reason==='maintenance');
  assert.equal((await request(f.runtime,`/api/online/classes/${c.id}/selection-sync/snapshot`,auth.alice)).status,503);
  held=false;for(const stream of Object.values(streams))stream.close();replay.close();
  await f.restart();const restoredAuth=await f.pair('cara');
  const resumed=await selectionStream(f.runtime,`/api/online/classes/${c.id}/selection-sync/events?generation=${snapshots.cara.streamGeneration}&after=${snapshots.cara.cursor}`,restoredAuth.cookie);t.after(()=>resumed.close());
  const restored=await resumed.wait(row=>row.event==='selection.patch'&&row.value.cursor===remote.value.cursor);assert.deepEqual(restored.value,remote.value);
  assert.deepEqual(f.providerCalls,[]);
});

test('default HTTPS entry shares the authenticated snapshot and durable stream core',async t=>{
  const f=await fixture(t,{nitro:false}),admin=await f.pair('admin'),alice=await f.pair('alice'),c=await classroom(f,admin);
  assert.equal((await f.submit(alice,f.command('alice','joinClass',{classId:c.id}))).status,200);
  const path=`/api/online/classes/${c.id}/selection-sync/snapshot`,denied=await request(f.runtime,path);
  assert.equal(denied.status,401);assert.doesNotMatch(denied.bytes.toString(),/虚构学生/);
  const read=await request(f.runtime,path,alice);assert.equal(read.status,200);const snap=read.value;
  const stream=await selectionStream(f.runtime,`/api/online/classes/${c.id}/selection-sync/events?generation=${snap.streamGeneration}&after=${snap.cursor}`,alice.cookie);t.after(()=>stream.close());
  await stream.wait(row=>row.event==='ready');assert.equal((await f.submit(alice,f.command('alice','claimStudents',{classId:c.id,studentIds:c.students.map(student=>student.id)}))).status,200);
  const event=await stream.wait(row=>row.event==='selection.patch');assert.equal(event.value.changes.assignments.upsert.length,2);
  assert.equal(f.calls.length,0);assert.deepEqual(f.providerCalls,[]);
});

test('actual Nitro listener bundles the typed endpoint/service and imports no store owner or full gateway', async () => {
  assert.equal(artifact.manifest.dependencies.nitropack, '2.13.4');
  assert.equal(artifact.manifest.baseURL, '/'); assert.equal(artifact.manifest.preset, 'node-listener');
  assert.deepEqual(artifact.capabilities, ['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd']);
  assert.deepEqual(artifact.manifest.capabilities, ['classroom', 'shared-materials', 'interviews', 'evidence', 'guidance', 'asr', 'tgmd']);
  assert.ok(artifact.manifest.sourceModules.includes('frontend-pilot/server/routes/api/online/[...classroom].ts'));
  assert.ok(artifact.manifest.sourceModules.includes('backend/core/online-classroom-service.mjs'));
  assert.ok(artifact.manifest.sourceModules.includes('backend/core/online-classroom-api.mjs'));
  assert.ok(artifact.manifest.sourceModules.includes('backend/core/shared-material-api.mjs'));
  assert.ok(artifact.manifest.sourceModules.includes('backend/core/shared-material-service.mjs'));
  assert.ok(artifact.manifest.sourceModules.includes('backend/core/interview-api.mjs'));
  assert.ok(artifact.manifest.sourceModules.includes('backend/core/interview-service.mjs'));
  for (const name of ['evidence-api', 'evidence-service', 'guidance-api', 'guidance-service'])
    assert.ok(artifact.manifest.sourceModules.includes('backend/core/' + name + '.mjs'));
  assert.ok(artifact.manifest.sourceModules.includes('backend/nitro/bridge.mjs'));
  assert.ok(artifact.manifest.sourceModules.every(name => !/m025-server|online-classroom-store|m028-online-store|shared-material-store|m028-shared-store|interview-store|m028-interview-store|evidence-store|guidance-store|classroom-guidance|stage-guidance|existing-budget|providers|classification-runtime|authorization/.test(name)));
  const entry = await readFile(resolve(appRoot, 'dist-classroom-nitro', artifact.manifest.entry), 'utf8');
  assert.doesNotMatch(entry, /\.listen\(|createTeamServer|openOnlineClassroomStore/);
  assert.equal(typeof artifact.listener, 'function'); assert.equal(typeof artifact.invokeClassroomNitro, 'function');
  const importProbe = `import net from 'node:net';\nimport { registerHooks } from 'node:module';\n`
    + `net.Server.prototype.listen=function(){throw Error('UNEXPECTED_NITRO_LISTENER_OWNER')};\n`
    + `registerHooks({resolve(specifier,context,next){if(specifier==='node:sqlite')throw Error('UNEXPECTED_NITRO_STORE_OWNER');return next(specifier,context)}});\n`
    + `const events=['unhandledRejection','uncaughtException'];const before=events.map(event=>process.listenerCount(event));\n`
    + `const runtime=await import(${JSON.stringify(pathToFileURL(resolve(appRoot, 'dist-classroom-nitro', artifact.manifest.entry)).href)});\n`
    + `if(JSON.stringify(events.map(event=>process.listenerCount(event)))!==JSON.stringify(before))throw Error('NITRO_CHANGED_HOST_FATAL_POLICY');\n`
    + `if(typeof runtime.listener!=='function'||typeof runtime.invokeClassroomNitro!=='function')throw Error('NITRO_EXPORTS_MISSING');\n`
    + `process.stdout.write('NITRO_IMPORT_WITHOUT_LISTENER_OR_SQLITE_OWNER');`;
  assert.equal(execFileSync(process.execPath, ['--input-type=module', '-e', importProbe],
    { encoding: 'utf8', windowsHide: true, timeout: 10000 }), 'NITRO_IMPORT_WITHOUT_LISTENER_OR_SQLITE_OWNER');
  for (const fatal of ["queueMicrotask(()=>{throw Error('FICTIONAL_FATAL_NITRO_PROBE')})",
    "Promise.reject(Error('FICTIONAL_FATAL_NITRO_PROBE'))"]) {
    const source = `await import(${JSON.stringify(pathToFileURL(resolve(appRoot, 'dist-classroom-nitro', artifact.manifest.entry)).href)});\n${fatal};`;
    const result = spawnSync(process.execPath, ['--input-type=module', '-e', source], { encoding: 'utf8', windowsHide: true, timeout: 10000 });
    assert.equal(result.status, 1, 'The embedded listener must preserve fatal exception/rejection exit behavior.');
    assert.match(result.stderr, /FICTIONAL_FATAL_NITRO_PROBE/);
  }
});

test('one actual Nitro artifact serves two isolated real SQLite HTTPS instances without mixed account state', async t => {
  const [a, b] = await Promise.all([fixture(t, { label: 'A' }), fixture(t, { label: 'B' })]);
  const [aa, ba] = await Promise.all([a.pair('admin'), b.pair('admin')]);
  const [ac, bc] = await Promise.all([classroom(a, aa, '虚构甲课堂'), classroom(b, ba, '虚构乙课堂')]);
  const [aw, bw] = await Promise.all([request(a.runtime, '/api/online/workspace', aa), request(b.runtime, '/api/online/workspace', ba)]);
  assert.equal(aw.status, 200); assert.equal(bw.status, 200);
  assert.match(JSON.stringify(aw.value), /虚构甲课堂/); assert.doesNotMatch(JSON.stringify(aw.value), /虚构乙课堂/);
  assert.match(JSON.stringify(bw.value), /虚构乙课堂/); assert.doesNotMatch(JSON.stringify(bw.value), /虚构甲课堂/);
  assert.equal((await request(a.runtime, '/api/online/classes/' + ac.id, aa)).status, 200);
  assert.equal((await request(a.runtime, '/api/online/classes/' + bc.id, aa)).status, 404);
  assert.equal((await request(b.runtime, '/api/online/classes/' + bc.id, ba)).status, 200);
  assert.ok(a.calls.includes('/api/online/commands') && b.calls.includes('/api/online/commands'));
  for (const f of [a, b]) {
    assert.ok(f.stacks.some(item => /dist-classroom-nitro[\\/]releases.*server[\\/]chunks/.test(item.stack)),
      'The store port must be called by the real generated Nitro service, not an old gateway dispatch closure.');
    assert.deepEqual(f.providerCalls, []);
  }
});

test('accepted command receipt, changed-payload rejection, CAS and receipt recovery survive HTTPS/store restart', async t => {
  const f = await fixture(t), admin = await f.pair('admin'), alice = await f.pair('alice');
  const c = await classroom(f, admin), join = f.command('alice', 'joinClass', { classId: c.id });
  const first = await f.submit(alice, join); assert.equal(first.status, 200);
  const before = f.store.workspace('alice').revision;
  const replay = await f.submit(alice, join); assert.deepEqual(replay.value, first.value);
  assert.equal(f.store.workspace('alice').revision, before);
  assert.equal((await f.submit(alice, { ...join, command: 'observationAction', payload: { classId: c.id, action: 'start' } })).status, 409);
  assert.equal((await f.submit(alice, f.command('alice', 'claimStudents', { classId: c.id, studentIds: [c.students[0].id] },
    { expectedRevision: before - 1 }))).status, 409);
  await f.restart(); const restored = await f.pair('alice');
  assert.deepEqual((await f.submit(restored, join)).value, first.value);
  assert.equal(f.store.workspace('alice').revision, before);
  assert.equal(f.store.auditLog('admin').filter(item => item.command === 'joinClass').length, 1);
  assert.deepEqual(f.providerCalls, []);
});

test('real role demotion and credential revocation block formerly privileged receipts immediately', async t => {
  const f = await fixture(t), admin = await f.pair('admin'), alice = await f.pair('alice');
  assert.equal((await f.submit(admin, f.command('admin', 'setRole', { memberId: 'alice', role: 'admin' }))).status, 200);
  const privileged = f.command('alice', 'saveRoster', { schoolName: '虚构学校', className: '虚构私密班', students: [{ name: '虚构姓名', number: 1 }] });
  assert.equal((await f.submit(alice, privileged)).status, 200);
  assert.equal((await f.submit(admin, f.command('admin', 'setRole', { memberId: 'alice', role: 'observer' }))).status, 200);
  const replay = await f.submit(alice, privileged); assert.equal(replay.status, 403); assert.equal(replay.value.error.code, 'ONLINE_FORBIDDEN');
  assert.doesNotMatch(replay.bytes.toString(), /虚构姓名/);
  const before = f.calls.length; changeMember(f.directory, 'revoke', 'alice');
  const revoked = await request(f.runtime, '/api/online/workspace', alice);
  assert.equal(revoked.status, 401); assert.equal(revoked.value.error.code, 'UNAUTHORIZED');
  assert.equal(f.calls.length, before, 'Revoked identity must fail before dispatching to Nitro.');
});

test('finished capture admission cannot be revived through an accepted operation receipt', async t => {
  const f = await fixture(t), admin = await f.pair('admin'), alice = await f.pair('alice'), c = await classroom(f, admin);
  for (const [command, payload] of [['joinClass', { classId: c.id }], ['claimStudents', { classId: c.id, studentIds: [c.students[0].id] }],
    ['observationAction', { classId: c.id, action: 'start', localSessionId: 'fictional-local-session' }]])
    assert.equal((await f.submit(alice, f.command('alice', command, payload))).status, 200);
  const payload = { classId: c.id, captureId: 'fictional-capture', deviceId: 'fictional-phone', studentIds: [c.students[0].id] };
  const admitted = f.command('alice', 'beginCapture', payload);
  assert.equal((await f.submit(alice, admitted)).status, 200);
  assert.equal((await f.submit(alice, admitted)).status, 200);
  assert.equal((await f.submit(alice, f.command('alice', 'finishCapture', { classId: c.id, captureId: payload.captureId, deviceId: payload.deviceId }))).status, 200);
  const rejected = await f.submit(alice, admitted); assert.equal(rejected.status, 409); assert.equal(rejected.value.error.code, 'ONLINE_CONFLICT');
  assert.equal(f.store.classDetails('alice', c.id).classroom.captureLeases.filter(item => item.active).length, 0);
  assert.deepEqual(f.providerCalls, []);
});

test('post-commit hook failures and receipt replay preserve one mutation and never submit a provider task', async t => {
  const f = await fixture(t, { hooks: true }), admin = await f.pair('admin'), c = await classroom(f, admin);
  const input = f.command('admin', 'joinClass', { classId: c.id });
  const first = await f.submit(admin, input); assert.equal(first.status, 200);
  const revision = f.store.workspace('admin').revision, hooks = f.hookCalls.length;
  const again = await f.submit(admin, input); assert.deepEqual(again.value, first.value);
  assert.equal(f.store.workspace('admin').revision, revision);
  assert.equal(f.store.auditLog('admin').filter(item => item.command === 'joinClass').length, 1);
  assert.equal(f.hookCalls.length, hooks + 2, 'Existing hooks recheck their semantic binding after receipt recovery.');
  const workspace = await request(f.runtime, '/api/online/workspace', admin);
  assert.equal(workspace.value.capabilities.interviews, true); assert.equal(workspace.value.capabilities.guidance, true);
  assert.equal(workspace.value.capabilities.sharedEvidence, false); assert.deepEqual(f.providerCalls, []);
});

test('exact route, original raw-header, method, CSRF and body rejections match the default HTTPS entry', async t => {
  const baseline = await fixture(t, { nitro: false }), migrated = await fixture(t);
  const originalAuth = await baseline.pair('alice'), migratedAuth = await migrated.pair('alice');
  const malformed = [
    ['/api/online/commands', { method: 'GET' }], ['/api/online/workspace', { method: 'HEAD' }],
    ['/api/online/workspace/', {}], ['/api/online/workspace?actor=admin', {}], ['/app/api/online/workspace', {}],
    ['/api/online/classes/%2e', {}], ['/api/online/classes/../secret', {}],
    ['/api/online/workspace', { headers: { origin: 'https://example.invalid' } }],
    ['/api/online/workspace', { headers: { 'x-forwarded-for': 'fictional' } }],
    ['/api/online/workspace', { headers: { 'x-kdl-member': 'admin' } }],
    ['/api/online/workspace', { headers: { authorization: 'fictional' } }],
    ['/api/online/workspace', { headers: { 'content-type': 'application/json', 'content-length': '0' } }],
    ['/api/online/commands', { method: 'POST', csrf: undefined, body: {} }],
    ['/api/online/commands', { method: 'POST', raw: Buffer.from('{"payload":{},"payload":{}}') }],
    ['/api/online/commands', { method: 'POST', raw: Buffer.from([0xff]) }],
    ['/api/online/commands', { method: 'POST', headers: { 'content-type': 'application/json', 'content-length': '1600001' } }],
    ['/api/online/commands', { method: 'POST', body: { operationId: 'fictional-forgery', expectedRevision: 1,
      command: 'saveRoster', payload: { schoolName: '虚构学校', className: '班', students: [{ name: '甲', number: 1 }] }, actor: 'admin' } }],
  ];
  const selectedHeaders = result => Object.fromEntries(['content-type', 'content-length', 'content-security-policy',
    'cache-control', 'strict-transport-security', 'x-kdl-transport', 'referrer-policy'].map(name => [name, result.headers[name]]));
  for (const [path, options] of malformed) {
    const [old, current] = await Promise.all([request(baseline.runtime, path, { ...originalAuth, ...options }), request(migrated.runtime, path, { ...migratedAuth, ...options })]);
    assert.equal(current.status, old.status, path); assert.deepEqual(current.bytes, old.bytes, path);
    assert.deepEqual(selectedHeaders(current), selectedHeaders(old), path); assert.notEqual(current.status, 200, path);
  }
  for (const [f, auth] of [[baseline, originalAuth], [migrated, migratedAuth]]) {
    const response = await request(f.runtime, '/api/online/workspace', { rawHeaders: ['Host', new URL(f.runtime.origin).host,
      'Origin', f.runtime.origin, 'Sec-Fetch-Site', 'same-origin', 'X-KDL-Request', '1', 'Cookie', auth.cookie,
      'X-Fictional-Duplicate', 'first', 'x-fictional-duplicate', 'second'] });
    assert.equal(response.status, 400); assert.equal(response.value.error.code, 'INVALID_HEADERS');
  }
});

test('unbound real Nitro listener fails closed and its private request capability cannot be supplied by headers', async t => {
  const server = createServer({ key: certificate.key, cert: certificate.cert }, (req, res) => artifact.listener(req, res));
  await new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
  t.after(() => new Promise(done => { server.close(done); server.closeAllConnections(); }));
  const runtime = { origin: 'https://127.0.0.1:' + server.address().port };
  const response = await request(runtime, '/api/online/workspace', { headers: {
    'x-kdl-member': 'admin', 'x-kdl-bridge': 'fictional', 'x-kdl-classroom-context': 'fictional' } });
  assert.equal(response.status, 500); assert.equal(response.value.error.code, 'INTERNAL_ERROR');
  assert.equal(response.headers.location, undefined); assert.doesNotMatch(response.bytes.toString(), /stack|SQLite|fictional/);
});

test('classroom-only compatible runtime retains original material and interview 200, 206 and 416 responses', async t => {
  const audio = Buffer.from([0, 255, 48, 49, 50, 0, 250, 10, 13, 128, 129]),
    sha256 = createHash('sha256').update(audio).digest('hex');
  const f = await fixture(t, { nitroCapabilities: ['classroom'], teamOptions: {
    onlineMaterials: { audio: () => ({ bytes: audio, sha256, mimeType: 'audio/webm;codecs=opus' }) },
    onlineInterviews: { audio: () => ({ bytes: audio, sha256, mimeType: 'audio/webm;codecs=opus' }), refreshContext() {} },
  } }), auth = await f.pair('alice'), before = f.calls.length;
  for (const path of ['/api/online/materials/fictional-capture/audio', '/api/online/interviews/audio?classId=fictional-class&interviewId=fictional-interview&chunkId=fictional-chunk']) {
    const full = await request(f.runtime, path, auth); assert.equal(full.status, 200); assert.deepEqual(full.bytes, audio);
    const selected = await request(f.runtime, path, { ...auth, headers: { range: 'bytes=2-5' } });
    assert.equal(selected.status, 206); assert.deepEqual(selected.bytes, audio.subarray(2, 6));
    assert.equal(selected.headers['content-range'], `bytes 2-5/${audio.length}`);
    assert.equal(selected.headers.etag, `"${sha256}"`); assert.equal(selected.headers['content-type'], 'audio/webm;codecs=opus');
    const unavailable = await request(f.runtime, path, { ...auth, headers: { range: 'bytes=999-' } });
    assert.equal(unavailable.status, 416); assert.equal(unavailable.bytes.length, 0);
    assert.equal(unavailable.headers['content-range'], `bytes */${audio.length}`);
  }
  assert.equal(f.calls.length, before, 'A compatible classroom-only runtime retains the original fallback for undeclared material/interview capabilities.');
});
