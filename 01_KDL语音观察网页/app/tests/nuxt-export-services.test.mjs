import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { createLedgerExportService } from '../frontend-pilot/src/services/ledger-export.ts';
import { createAudioExportService } from '../frontend-pilot/src/services/audio-export.ts';
import { createExportConfirmationService } from '../frontend-pilot/src/services/export-confirmation.ts';
import { createAudioCleanupService } from '../frontend-pilot/src/services/audio-cleanup.ts';
import { createM021ExportController } from '../frontend-pilot/src/services/export-controller.ts';
import { memoryStore, seed } from './helpers/m017-memory.mjs';
import { checkCleanupCommit } from '../data/audio-cleanup-contract.mjs';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import { createLedgerExportService as oldLedger } from '../data/ledger-export.mjs';
import { createAudioExportService as oldAudio } from '../data/audio-export.mjs';
import { createExportConfirmationService as oldConfirmation } from '../data/export-confirmation.mjs';
import { createAudioCleanupService as oldCleanup } from '../data/audio-cleanup.mjs';

// The established byte-, identity- and recovery-level cases run unchanged
// against the independent TS implementations. Legacy entry points stay intact.
for (const name of ['m016-ledger-export', 'm017-audio-export', 'm018-confirmation', 'm019-cleanup']) {
  const path = new URL('./' + name + '.test.mjs', import.meta.url);
  let source = await readFile(path, 'utf8');
  source = source.replace("import test from 'node:test';", "import {test as registerTest} from 'node:test';const test=(name,fn)=>registerTest('TS export / '+name,fn);");
  source = source.replace(/from (['"])(\.[^'"]+)\1/g, (_all, _q, relative) => {
    const file = /^\.\.\/data\/(ledger-export|audio-export|export-confirmation|audio-cleanup)\.mjs$/.exec(relative);
    return 'from ' + JSON.stringify(new URL(file ? '../frontend-pilot/src/services/' + file[1] + '.ts' : relative, path).href);
  });
  await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
async function fixture() {
  const store = memoryStore(), { id, before } = await seed(store, '1.4');
  store.commitAudioCleanup = async (sid, version, next) => {
    const previous = store.envelopeFor(sid); if (previous.version !== version) return false;
    const objects = checkCleanupCommit(previous, next, [...store.rowsFor(sid).values()]); store.testEnvelopes.set(sid, structuredClone(next));
    for (const row of objects) store.testRows.delete(row.key); return true;
  };
  const delivered = [], services = { ledger: createLedgerExportService(store), audio: createAudioExportService(store), confirm: createExportConfirmationService(store), cleanup: createAudioCleanupService(store) };
  const create = options => createM021ExportController({ sessionId: id, ...services, deliver(bytes, name) { delivered.push({ bytes: bytes.slice(), name }); }, ...options });
  return { store, id, before, services, delivered, create };
}
test('TS controller preserves one frozen batch across downloads, reopening, explicit confirmation and exact fixture cleanup', async () => {
  const f = await fixture(), c = f.create(); await c.recover(); await c.action('ledger'); await c.action('audio');
  const first = structuredClone(f.delivered), meta = f.store.envelopeFor(f.id); assert.equal(c.snapshot().confirm.phase, 'ready');
  await c.action('ledger'); await c.action('audio'); assert.deepEqual(f.delivered.slice(2), first);
  const ledger = JSON.parse(new TextDecoder().decode(inspectStoredZip(first[0].bytes).find(row => row.name === '账本.json').bytes));
  const index = JSON.parse(new TextDecoder().decode(inspectStoredZip(first[1].bytes).find(row => row.name === '音频索引.json').bytes));
  assert.equal(ledger.exportManifest.exportSetId, index.exportSetId); assert.equal(ledger.exportManifest.ledgerSnapshotId, index.ledgerSnapshotId);
  await c.action('confirm'); assert.equal(c.snapshot().confirm.phase, 'confirmed');
  assert.equal(c.prepareCleanup(), true); assert.match(c.snapshot().cleanup.detail, /恢复分块和访谈原音分别保留/);
  await c.action('cleanup'); assert.equal(c.snapshot().cleanup.phase, 'done'); assert.deepEqual(f.store.envelopeFor(f.id).snapshot, meta.snapshot);
  const reopened = f.create(); await reopened.recover(); assert.equal(reopened.snapshot().audio.disabled, true); assert.equal(reopened.snapshot().ledger.disabled, false);
  await reopened.action('ledger'); assert.deepEqual(f.delivered.at(-1), first[0]);
});
test('unknown delivery metadata commit is queried without a duplicate download or a replacement operation', async () => {
  const f = await fixture(), mark = f.services.ledger.markHandedOff; let lose = true;
  f.services.ledger.markHandedOff = async (...args) => { const value = await mark(...args); if (lose) { lose = false; throw Error('fictional lost handoff feedback'); } return value; };
  const c = f.create(); await c.recover(); await c.action('ledger'); assert.equal(c.snapshot().ledger.phase, 'unknown'); assert.equal(f.delivered.length, 1);
  const saved = f.store.envelopeFor(f.id), id = saved.ledgerExport.operationId;
  await c.action('ledger'); assert.equal(c.snapshot().ledger.phase, 'handed-off'); assert.equal(f.delivered.length, 1); assert.equal(f.store.envelopeFor(f.id).ledgerExport.operationId, id);
  await c.action('ledger'); assert.equal(f.delivered.length, 2); assert.deepEqual(f.delivered[0], f.delivered[1]);
});
test('controller lookup of an unknown cleanup never performs deletion or implicitly confirms files', async () => {
  const f = await fixture(), c = f.create(); await c.recover(); await c.action('ledger'); await c.action('audio'); await c.action('confirm');
  const preview = f.services.cleanup.inspect; let lose = true;
  f.services.cleanup.inspect = async (...args) => { if (lose) { lose = false; throw Error('fictional storage read unavailable'); } return preview(...args); };
  await c.recover(); assert.equal(c.snapshot().cleanup.phase, 'unknown'); const rows = f.store.rowsFor(f.id), receipts = f.store.envelopeFor(f.id).receipts;
  await c.action('cleanup'); assert.equal(c.snapshot().cleanup.phase, 'ready'); assert.deepEqual(f.store.rowsFor(f.id), rows); assert.deepEqual(f.store.envelopeFor(f.id).receipts, receipts);
  assert.equal((await c.action('cleanup')).error, '请重新打开清理确认窗口。'); assert.deepEqual(f.store.rowsFor(f.id), rows);
});

test('destroyed controller retains a late frozen batch without handing old classroom data to the browser', async () => {
  const f = await fixture(), prepare = f.services.ledger.prepare;
  let release, started;
  const pending = new Promise(resolve => { release = resolve; }), entered = new Promise(resolve => { started = resolve; });
  f.services.ledger.prepare = async (...args) => { const result = await prepare(...args); started(); await pending; return result; };
  const c = f.create(); await c.recover(); const action = c.action('ledger'); await entered;
  const batch = structuredClone(f.store.envelopeFor(f.id).ledgerExport); c.destroy(); release();
  assert.equal(await action, false); assert.equal(f.delivered.length, 0);
  assert.deepEqual(f.store.envelopeFor(f.id).ledgerExport, batch);
  const reopened = f.create(); await reopened.recover(); assert.equal(f.delivered.length, 0);
  await reopened.action('ledger'); assert.equal(f.delivered.length, 1);
  assert.equal(f.store.envelopeFor(f.id).ledgerExport.operationId, batch.operationId);
});

test('synchronous lifecycle change during the busy notification cannot start an export', async () => {
  const f = await fixture(); let preparing = 0, destroyOnBusy = false, c;
  const prepare = f.services.ledger.prepare; f.services.ledger.prepare = async (...args) => { preparing++; return prepare(...args); };
  c = f.create({ onChange() { if (destroyOnBusy && c.busy) c.destroy(); } }); await c.recover(); destroyOnBusy = true;
  assert.equal(await c.action('ledger'), false); assert.equal(preparing, 0); assert.equal(f.delivered.length, 0);
});

const fixedNow = '2026-10-16T03:00:00.000Z';
function copyStore(original) {
  const store = memoryStore();
  for (const [key, value] of original.testEnvelopes) store.testEnvelopes.set(key, structuredClone(value));
  for (const [key, value] of original.testRows) store.testRows.set(key, structuredClone(value));
  store.commitAudioCleanup = async (sid, version, next) => {
    const previous = store.envelopeFor(sid); if (previous.version !== version) return false;
    const objects = checkCleanupCommit(previous, next, [...store.rowsFor(sid).values()]); store.testEnvelopes.set(sid, structuredClone(next));
    for (const row of objects) store.testRows.delete(row.key); return true;
  };
  return store;
}
async function runCompatibleBatch(store, id, factories) {
  const [ledger, audio, confirm, cleanup] = factories.map(create => create(store, { now: () => fixedNow }));
  const ledgerResult = await ledger.prepare(id, 'fictional-ledger-op'); await ledger.markHandedOff(id, 'fictional-ledger-op');
  const audioResult = await audio.prepare(id, 'fictional-audio-op'); await audio.markHandedOff(id, 'fictional-audio-op');
  const batch = { exportSetId: ledgerResult.exportSetId, ledgerSnapshotId: ledgerResult.ledgerSnapshotId };
  const confirmation = await confirm.confirm(id, 'fictional-confirm-op', batch), beforeCleanup = store.envelopeFor(id);
  const reminder = await confirm.inspect(id, { openedAt: Date.parse(fixedNow) + 7 * 24 * 60 * 60 * 1000 });
  assert.equal(reminder.reminderStatus, 'due'); assert.equal(store.envelopeFor(id).audioCleanup, undefined);
  const plan = await cleanup.preview(id), removed = await cleanup.remove(id, 'fictional-cleanup-op', plan.planHash, 'user_confirmed_audio_cleanup');
  return { ledgerResult, audioResult, confirmation, reminder, beforeCleanup, plan, removed, envelope: store.envelopeFor(id), rows: store.rowsFor(id) };
}
const newFactories = [createLedgerExportService, createAudioExportService, createExportConfirmationService, createAudioCleanupService];
const oldFactories = [oldLedger, oldAudio, oldConfirmation, oldCleanup];
for (const schemaVersion of ['1.3', '1.4']) test(`TS ${schemaVersion} whole export/confirmation/cleanup chain preserves old exact ZIP bytes and persisted metadata`, async () => {
  const original = memoryStore(), { id } = await seed(original, schemaVersion);
  const previous = await runCompatibleBatch(copyStore(original), id, oldFactories), next = await runCompatibleBatch(copyStore(original), id, newFactories);
  assert.deepEqual(next, previous);
  assert.deepEqual(next.envelope.snapshot, original.envelopeFor(id).snapshot);
});

test('independent Python ZIP reader opens every frozen ledger/audio member and verifies actual bytes, hashes and batch references', async () => {
  const original = memoryStore(), { id } = await seed(original, '1.4');
  const result = await runCompatibleBatch(copyStore(original), id, newFactories), directory = resolve('evidence/nuxt-sync-export-3a-20261016');
  await mkdir(directory, { recursive: true });
  const zipFiles = { ledger: resolve(directory, 'fictional-ledger.zip'), audio: resolve(directory, 'fictional-audio.zip') };
  const bytes = { ledger: result.ledgerResult.archiveBytes, audio: result.audioResult.archiveBytes };
  const expected = {};
  for (const name of Object.keys(zipFiles)) {
    await writeFile(zipFiles[name], bytes[name]);
    expected[name] = { path: zipFiles[name], archiveSha256: createHash('sha256').update(bytes[name]).digest('hex'),
      members: inspectStoredZip(bytes[name]).map(member => ({ name: member.name, byteLength: member.bytes.length, sha256: createHash('sha256').update(member.bytes).digest('hex') })) };
  }
  const expectations = resolve(directory, 'fictional-zip-expected.json'); await writeFile(expectations, JSON.stringify(expected, null, 2));
  const script = `import sys,json,zipfile,hashlib,os
expected=json.load(open(sys.argv[1],encoding='utf-8'))
contents={}
for name,info in expected.items():
 raw=open(info['path'],'rb').read()
 assert hashlib.sha256(raw).hexdigest()==info['archiveSha256']
 with zipfile.ZipFile(info['path']) as z:
  assert z.testzip() is None
  assert z.namelist()==[m['name'] for m in info['members']]
  contents[name]={}
  for member in info['members']:
   data=z.read(member['name'])
   assert len(data)==member['byteLength'] and hashlib.sha256(data).hexdigest()==member['sha256']
   contents[name][member['name']]=data
ledger=json.loads(contents['ledger']['账本.json'])
index=json.loads(contents['audio']['音频索引.json'])
assert index['exportSetId']==ledger['exportManifest']['exportSetId']
assert index['ledgerSnapshotId']==ledger['exportManifest']['ledgerSnapshotId']
for name,checksum in index['ledgerFiles'].items():
 assert hashlib.sha256(contents['ledger'][name]).hexdigest()==checksum['value']
for item in index['items']:
 if item['inclusion'] in ['included','included_unplayable']:
  original=contents['audio'][item['expectedFileName']]
  assert len(original)==item['byteLength']
  assert hashlib.sha256(original).hexdigest()==item['checksum']['value']
 else:
  assert item['inclusion']=='missing_by_confirmed_exception' and item['expectedFileName'] is None
assert ledger['records'][0]['rawText']=='  虚构蓝3完成一次传接球。  '
assert ledger['records'][0]['revoked'] is True
print(json.dumps({'opened':True,'allMembersVerified':True,'batchReferencesVerified':True,'originalBytesVerified':True,'members':{k:list(v) for k,v in contents.items()}},ensure_ascii=True))`;
  const verified = JSON.parse(execFileSync('python', ['-c', script, expectations], { encoding: 'utf8' }));
  assert.equal(verified.allMembersVerified, true); assert.equal(verified.originalBytesVerified, true);
  assert.deepEqual(verified.members.ledger, ['账本.txt', '账本.json']); assert.equal(verified.members.audio[0], '音频索引.json');
  assert(!JSON.stringify(verified).includes('\uFFFD'));
  await writeFile(resolve(directory, 'zip-open.json'), JSON.stringify(verified, null, 2));
});
