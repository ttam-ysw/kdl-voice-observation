import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, createHash } from 'node:crypto';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const childPath = resolve('tests/fixtures/asr-durable-child.mjs');
const audio = Buffer.concat([Buffer.from([0x1a, 0x45, 0xdf, 0xa3, 0, 255, 128, 127]), Buffer.alloc(24, 7)]);
async function until(check) { for (let i = 0; i < 800; i++) { const value = await check(); if (value) return value; await new Promise(done => setTimeout(done, 10)); } assert.fail('Fictional durable ASR process did not settle'); }
function metadata(instanceId) { return { version: 'kdl.asr.v1', instanceId, sessionId: 'fictional-session', draftId: randomUUID(), sourceAttemptId: randomUUID(),
  asrJobId: randomUUID(), retryNumber: 0, expectedAsrGeneration: 0, sourceSha256: digest(audio), mimeType: 'audio/webm;codecs=opus', durationMs: 1200,
  byteLength: audio.length, captureState: 'saved-valid', stopReason: 'user-release' }; }
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'kdl-asr-durable-process-')), directory = join(root, 'private'), providerEvents = join(root, 'fictional-provider-events.jsonl');
  await mkdir(directory); await writeFile(providerEvents, ''); const children = [];
  t.after(async () => { for (const item of children) if (item.child.exitCode === null && item.child.signalCode === null) { item.child.kill(); await once(item.child, 'exit'); } });
  const f = { root, directory,
    async calls() { return (await readFile(providerEvents, 'utf8')).trim().split('\n').filter(Boolean).length; },
    async start(mode = 'succeed') {
      const settings = join(root, 'settings-' + randomUUID() + '.json'); await writeFile(settings, JSON.stringify({ directory, providerEvents, mode }));
      const child = fork(childPath, [settings], { windowsHide: true, env: Object.fromEntries(Object.entries(process.env).filter(([name]) => !name.startsWith('KDL_'))), stdio: ['ignore', 'pipe', 'pipe', 'ipc'] });
      const events = [], diagnostics = []; let sequence = 0;
      child.on('message', value => events.push(value)); child.on('exit', (code, signal) => events.push({ type: 'exit', code, signal }));
      for (const stream of [child.stdout, child.stderr]) stream.on('data', bytes => diagnostics.push(bytes.toString()));
      const item = { child, events, diagnostics,
        async event(type) { return until(() => { const row = events.find(value => value.type === type); if (!row && events.some(value => value.type === 'exit')) assert.fail(JSON.stringify({ events, diagnostics })); return row; }); },
        async rpc(action, fields = {}, allowError = false) {
          const id = ++sequence; child.send({ action, id, ...fields }); const reply = await until(() => {
            const found = events.find(value => value.type === 'reply' && value.id === id);
            if (!found && events.some(value => value.type === 'exit')) assert.fail(JSON.stringify({ action, events, diagnostics })); return found;
          });
          if (reply.error && !allowError) assert.fail(JSON.stringify(reply)); return allowError ? reply : reply.value;
        },
        async kill() { if (child.exitCode !== null || child.signalCode !== null) return; child.kill(); await once(child, 'exit'); },
        async stop() { const value = await item.rpc('stop'); await item.event('exit'); return value; },
      };
      children.push(item); return item;
    },
  };
  t.diagnostic('Preserved fictional process state: ' + root); return f;
}
async function startJob(child) {
  const ready = await child.event('ready'); assert.equal(ready.durable, true);
  const input = metadata(ready.instanceId), reserved = await child.rpc('reserve', { metadata: input });
  await child.rpc('submit', { ticket: reserved.ticket, audioBase64: audio.toString('base64') });
  return { input, ticket: reserved.ticket, ready };
}
async function snapshot(child, ticket, state) { return until(async () => { const job = await child.rpc('query', { ticket }); return job.state === state ? job : false; }); }
async function health(port) { return new Promise((done, reject) => { const req = http.get({ hostname: '127.0.0.1', port, path: '/', agent: false }, res => {
  const parts = []; res.on('data', chunk => parts.push(chunk)); res.on('end', () => done({ status: res.statusCode, value: JSON.parse(Buffer.concat(parts).toString()) })); }); req.on('error', reject); }); }

test('a committed successful ASR result survives a real hard restart with its original ticket, identity and first text', async t => {
  const f = await fixture(t), first = await f.start(), job = await startJob(first), original = await snapshot(first, job.ticket, 'succeeded');
  assert.equal(await f.calls(), 1); await first.kill();
  const second = await f.start(), ready = await second.event('ready'); assert.notEqual(ready.pid, job.ready.pid); assert.notEqual(ready.instanceId, job.ready.instanceId);
  const recovered = await second.rpc('query', { ticket: job.ticket });
  assert.equal(recovered.ticket, job.ticket); assert.equal(recovered.instanceId, job.input.instanceId); assert.deepEqual(recovered.result, original.result);
  for (const field of ['sessionId', 'draftId', 'sourceAttemptId', 'asrJobId', 'retryNumber', 'expectedAsrGeneration', 'sourceSha256']) assert.equal(recovered[field], job.input[field]);
  assert.equal(recovered.automaticRetry, false); assert.equal(await f.calls(), 1); assert.equal((await second.rpc('stats')).providerCalls, 0); await second.stop();
});
test('hard-killed processing becomes durable unknown and repeated original upload never dispatches the fake provider again', async t => {
  const f = await fixture(t), first = await f.start('hold'), job = await startJob(first); await first.event('provider');
  await snapshot(first, job.ticket, 'processing'); await first.kill(); assert.equal(await f.calls(), 1);
  const second = await f.start(); await second.event('ready'); const recovered = await second.rpc('query', { ticket: job.ticket });
  assert.equal(recovered.state, 'failed'); assert.equal(recovered.outcome, 'unknown'); assert.equal(recovered.automaticRetry, false);
  const duplicate = await second.rpc('submit', { ticket: job.ticket, audioBase64: audio.toString('base64') });
  assert.equal(duplicate.outcome, 'unknown'); assert.equal(duplicate.ticket, job.ticket); assert.equal(await f.calls(), 1);
  assert.equal((await second.rpc('stats')).providerCalls, 0); await second.stop();
});
test('two actual Node hosts cannot own the same durable ASR journal and the losing host creates no manager or provider call', async t => {
  const f = await fixture(t), first = await f.start(), ready = await first.event('ready'), second = await f.start();
  const rejected = await second.event('startup-error'); assert.equal(rejected.code, 'ASR_JOURNAL_OWNER_BUSY'); assert.equal(rejected.providerCalls, 0);
  assert.equal(second.events.some(value => value.type === 'manager-created'), false); assert.equal((await health(ready.port)).status, 200);
  assert.equal(await f.calls(), 0); await first.stop();
  const third = await f.start(); await third.event('ready'); await third.stop();
});
test('drain timeout and unsafe close keep the real owner lock until the original provider settles and queued work is sealed not-sent', async t => {
  const f = await fixture(t), first = await f.start('hold'), job = await startJob(first); await first.event('provider');
  const queuedInput = metadata(job.ready.instanceId), queued = await first.rpc('reserve', { metadata: queuedInput });
  await first.rpc('submit', { ticket: queued.ticket, audioBase64: audio.toString('base64') });
  const result = await first.rpc('drain', { timeoutMs: 30 }, true); assert.equal(result.error.code, 'BUSY'); assert.equal(result.error.outcome, 'unknown');
  assert.equal(result.status.accepting, false); assert.equal(result.status.ownerHeld, true); assert.equal(result.status.active, 1);
  const unsafeClose = await first.rpc('close', {}, true); assert.equal((unsafeClose.value ?? unsafeClose.status).ownerHeld, true);
  const extra = await first.rpc('reserve', { metadata: metadata(job.ready.instanceId) }, true); assert.ok(['ASR_DISABLED', 'BUSY'].includes(extra.error?.code));
  const rival = await f.start(); assert.equal((await rival.event('startup-error')).code, 'ASR_JOURNAL_OWNER_BUSY');
  assert.equal((await health(job.ready.port)).status, 200);
  await first.rpc('release'); await snapshot(first, job.ticket, 'succeeded');
  const sealed = await first.rpc('query', { ticket: queued.ticket }); assert.equal(sealed.state, 'failed'); assert.equal(sealed.outcome, 'not_sent');
  assert.equal(await f.calls(), 1); const stopped = await first.stop(); assert.equal(stopped.ownerHeld, false); assert.equal(stopped.networkCalls, 0);
  const next = await f.start(); await next.event('ready'); assert.equal((await next.rpc('query', { ticket: job.ticket })).state, 'succeeded');
  assert.equal((await next.rpc('query', { ticket: queued.ticket })).outcome, 'not_sent'); assert.equal(await f.calls(), 1); await next.stop();
});
test('a deterministic journal settlement write fault keeps ownership until flush persists the original result without a second provider call', async t => {
  const f = await fixture(t), first = await f.start('hold'), job = await startJob(first); await first.event('provider');
  await first.rpc('write-fault', { enabled: true }); await first.rpc('release');
  await until(async () => (await first.rpc('stats')).pendingPersistence > 0);
  const unsafeClose = await first.rpc('close', {}, true); assert.equal((unsafeClose.value ?? unsafeClose.status).ownerHeld, true);
  const rival = await f.start(); assert.equal((await rival.event('startup-error')).code, 'ASR_JOURNAL_OWNER_BUSY');
  await first.rpc('write-fault', { enabled: false }); await first.rpc('flush'); await snapshot(first, job.ticket, 'succeeded');
  assert.equal((await first.rpc('stats')).pendingPersistence, 0); assert.equal(await f.calls(), 1); await first.stop();
  const next = await f.start(); await next.event('ready'); assert.equal((await next.rpc('query', { ticket: job.ticket })).result.text, '虚构持久首次转写😀');
  assert.equal((await next.rpc('stats')).providerCalls, 0); assert.equal(await f.calls(), 1); await next.stop();
});
