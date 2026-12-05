import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, lstat, link, rmdir, unlink, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { schemas } from './fixtures/system-backup-schemas.mjs';
import { openWriterMaintenance, joinCollectionWriters } from '../backend/core/writer-maintenance.mjs';
import { openWriterInventory } from '../backend/core/writer-inventory.mjs';
import { createManagedExternalProgramManager } from '../backend/core/managed-external-program.mjs';
import { withFileStorageFence } from '../backend/core/file-storage-fence.mjs';
import { createConsistentCollectionBackup } from '../backend/core/collection-consistent-backup.mjs';
import { createVerifiedCollectionSystemBackup, verifyCollectionSystemBackup, restoreCollectionSystemBackup,
    verifyRestoredCollectionSystemBackup } from '../backend/core/collection-system-backup.mjs';
import { assertCollectionRecoveryNotIsolated } from '../backend/core/recovery-isolation.mjs';
import { withSqliteStorageFence } from '../backend/core/sqlite-storage-fence.mjs';
import { withCollectionBackupSourceScope } from '../backend/core/collection-backup-source-scope.mjs';
import fsPromises from 'node:fs/promises';
import { syncBuiltinESMExports } from 'node:module';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { openMembers, changeMember } from '../backend/m025-members.mjs';
import { openAsrJournal } from '../backend/core/asr-journal.mjs';
import { createJobManager } from '../backend/core/asr-jobs.mjs';
import { openAsrFirstTextAck } from '../backend/core/asr-first-text-ack.mjs';
import { config, metadata } from './m013/helpers.mjs';
const hash = bytes => createHash('sha256').update(bytes).digest('hex'), origin = 'https://fictional.invalid',
    dataNamespace = 'fictional-system-backup-6f';
async function fixture(t, { program = true, directory = true, internal = true, outsideBudget = false, liveInterview = false } = {}) {
    const root = await mkdtemp(join(tmpdir(), 'kdl-6f-system-fictional-')), stateDirectory = join(root, 'state');
    await mkdir(stateDirectory);
    for (const [name, sql] of Object.entries(schemas)) {
        const db = new DatabaseSync(join(stateDirectory, name));
        db.exec('PRAGMA journal_mode=WAL;' + (liveInterview && name === '.collection-asr-jobs.sqlite'
            ? 'PRAGMA user_version=1; CREATE TABLE asr_jobs(ticket TEXT PRIMARY KEY,client_key TEXT NOT NULL UNIQUE,generation_key TEXT NOT NULL UNIQUE,payload TEXT NOT NULL)' : sql));
        if (name === 'online-classrooms.sqlite')
            db.prepare('INSERT INTO online_state VALUES(1,0,?)').run(JSON.stringify({ schema: 'kdl.online.store.v1', classes: [], roles: [],
                rosters: [], invitations: [], receipts: [], audit: [] }));
        db.close();
    }
    await writeFile(join(stateDirectory, 'team-members.json'), JSON.stringify({ version: 1, members: [] }));
    await writeFile(join(stateDirectory, 'authorization.json'), JSON.stringify({
        version: 'kdl.m024.authorization.v1', authorized: true, scope: 'kdl-team-classroom-trial', batchId: randomUUID(),
            issuedAt: '2020-01-01T00:00:00.000Z', expiresAt: '2020-01-02T00:00:00.000Z', maxCalls: 5, maxDurationMs: 25000
    }));
    await mkdir(join(stateDirectory, 'dispatch'));
    const inventory = { stateDirectory };
    const interview = liveInterview ? await seedLiveInterview(stateDirectory) : null;
    if (interview) inventory.ackDatabasePath = join(stateDirectory, '.collection-asr-first-text-acks.sqlite');
    if (outsideBudget) {
        inventory.budgetPath = join(root, 'original-budget.sqlite');
        const db = new DatabaseSync(inventory.budgetPath);
        db.exec('CREATE TABLE fusion_live_calls(approval_ref TEXT,event_id TEXT,provider TEXT,request_hash TEXT,reserved_usd REAL,status TEXT,result TEXT,created_at TEXT,PRIMARY KEY(approval_ref,event_id,provider));CREATE TABLE m028_budget_reservations(id TEXT PRIMARY KEY,payload TEXT)');
        db.prepare('INSERT INTO fusion_live_calls VALUES(?,?,?,?,?,?,?,?)').run('fictional-approval', 'original-event',
            'fictional-provider', hash('original'), 0.125, 'unknown', '{"outcome":"unknown"}', '2026-10-17T00:00:00.000Z');
        db.close();
    }
    const maintenance = openWriterMaintenance({ inventory, origin, dataNamespace }), writer = joinCollectionWriters(stateDirectory,
        'fictional-runtime');
    writer.stopped();
    const registry = openWriterInventory({ directory: join(root, 'registry'), stateDirectory, origin, dataNamespace });
    registry.register({
        operationId: 'enroll-runtime', participant: { id: writer.id, kind: 'managed-runtime', protocol: 'collection-writer-v1' }
    });
    const outside = join(root, 'outside.json');
    await writeFile(outside, '{"fictional":true}');
    const paths = [outside];
    if (directory) {
        const dir = join(root, 'outside-directory');
        await mkdir(dir);
        await mkdir(join(dir, 'empty-child'));
        await writeFile(join(dir, 'original.json'), '{"original":true}');
        paths.push(dir);
    }
    if (internal) {
        const path = join(stateDirectory, 'dispatch', 'managed-extra.json');
        await writeFile(path, '{"fictional":true}');
        paths.push(path);
    }
    if (outsideBudget)
        paths.push(inventory.budgetPath);
    registry.register({
        operationId: 'enroll-external', participant: {
            id: 'original-external-owner', kind: 'external-process', protocol: program ? 'collection-writer-v1' : 'unmanaged',
                resourcePaths: paths
        }
    });
    const review = registry.beginReview({ operationId: 'original-system-capture' });
    let manager, programProof, proof;
    if (program) {
        const entryPath = fileURLToPath(new URL('./fixtures/managed-resource-writer.mjs', import.meta.url));
        manager = await createManagedExternalProgramManager({
            review, controlDirectory: join(root, 'supervisor'), programs: [
                {
                    participantId: 'original-external-owner', entryPath, expectedEntrySha256: hash(await readFile(entryPath))
                }
            ]
        });
        await manager.launch('original-external-owner');
        programProof = await manager.freeze({ timeoutMs: 3000 });
    }
    if (outsideBudget)
        await assert.rejects(maintenance.freeze({ operationId: review.operationId, timeoutMs: 2000 }),
            { code: 'UNVERIFIED_EXTERNAL_BUDGET_WRITERS' });
    proof = await maintenance.freeze({
        operationId: review.operationId, timeoutMs: 2000, externalHandoffProof: programProof, externalReview: review
    });
    t.after(async () => {
        if (manager)
            await manager.close();
        maintenance.close();
        registry.close();
    });
    return {
        root, stateDirectory, inventory, maintenance, registry, review, paths, proof, programProof, interview, options: { proof, review, programProof,
            targetDirectory: join(root, 'system-backup') }
    };
}
async function absent(path) {
    await assert.rejects(lstat(path), { code: 'ENOENT' });
}

// All bytes, members and provider responses in this fixture are fictional. It uses the
// production stores, task journal and first-text acknowledgement before freezing.
async function seedLiveInterview(directory) {
    for (const id of ['admin', 'alice']) changeMember(directory, 'create', id);
    const online = openOnlineClassroomStore({ directory, members: openMembers(directory) });
    online.initializeAdmin('admin');
    const command = (actor, name, payload) => online.execute(actor, { operationId: randomUUID(),
        expectedRevision: online.workspace(actor).revision, command: name, payload }).result;
    const roster = command('admin', 'saveRoster', { schoolName: '虚构恢复学校', className: '虚构恢复班', students: [{ name: '虚构学生', number: 1 }] });
    const classroom = command('admin', 'createClass', { title: '虚构访谈整体恢复', rosterId: roster.id,
        studentIds: roster.students.map(row => row.id), indicatorIds: ['U001'], visibility: 'public',
        plannedStartAt: new Date().toISOString(), plannedEndAt: new Date(Date.now() + 3600000).toISOString() });
    command('alice', 'joinClass', { classId: classroom.id });
    command('alice', 'claimStudents', { classId: classroom.id, studentIds: classroom.students.map(row => row.id) });
    command('alice', 'observationAction', { classId: classroom.id, action: 'start', localSessionId: 'system-live-local' });
    command('alice', 'beginCapture', { classId: classroom.id, captureId: 'system-live-capture', deviceId: 'system-live-phone', studentIds: classroom.students.map(row => row.id) });
    const journal = await openAsrJournal({ directory }), interviews = openInterviewStore({ directory, onlineClassrooms: online, asrJournal: journal });
    let ack, manager, providerCalls = 0;
    const text = '  虚构访谈原始首文😀。\r\n保留原样。', raw = Buffer.from('FICTIONAL_ORIGINAL_RECORDER_CHUNK'),
        wav = Buffer.alloc(44 + 16000 * 2 * 8), interviewId = 'interview-system-live', turnId = 'turn-live-system', chunkId = 'raw-system-live';
    wav.write('RIFF'); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(16000, 24); wav.writeUInt32LE(32000, 28);
    wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(wav.length - 44, 40);
    const request = (action, payload, operationId = randomUUID()) => ({ schema: 'kdl.interview.v1', operationId, action,
        payload: { classId: classroom.id, interviewId, ...payload } });
    try {
        interviews.execute('alice', request('create', { deviceId: 'system-live-phone', localSessionId: 'system-live-local',
            captureId: 'system-live-capture', segmentId: 'segment-live', startedAt: new Date().toISOString() }));
        interviews.execute('alice', request('registerChunk', { chunk: { id: chunkId, interviewId, segmentId: 'segment-live', sequence: 1,
            segmentSequence: 1, startMs: 0, endMs: 8000, capturedAt: new Date().toISOString(), mimeType: 'audio/webm',
            byteLength: raw.length, sha256: hash(raw), durationMethod: 'capture_clock' } }));
        interviews.putAudio('alice', classroom.id, interviewId, chunkId, raw, 'audio/webm');
        manager = createJobManager({ configuration: { ...config(), ready: true, code: null }, journal,
            validateAudio: async (bytes, meta) => ({ bytes: Buffer.from(bytes), mimeType: meta.mimeType, format: 'wav', evidence: {
                sourceSha256: meta.sourceSha256, sourceBytes: meta.byteLength, sourceMimeType: meta.mimeType, codec: 'pcm_s16le',
                measuredDurationMs: 8000, durationDeltaMs: 0, durationToleranceMs: 150, converted: false,
                uploadSha256: hash(bytes), uploadBytes: bytes.length, uploadFormat: 'wav' } }),
            transcribe: async () => { providerCalls++; return { text, providerRequestId: 'fictional-system-live-only', usageDurationSeconds: 8, upstreamLatencyMs: 1 }; } });
        const fields = metadata(manager.instanceId, wav, { sessionId: interviewId, draftId: 'live-system',
            sourceAttemptId: 'live-system-audio', asrJobId: 'live-system-asr', mimeType: 'audio/wav', durationMs: 8000, stopReason: 'segment-boundary' }),
            ticket = manager.reserve(fields, 'alice').ticket;
        manager.submit(ticket, wav);
        for (let count = 0; count < 600 && manager.stats().active; count++) await new Promise(done => setTimeout(done, 5));
        assert.equal(manager.query(ticket).state, 'succeeded');
        const original = request('addAsrTurn', { turnId, speakerLabel: '虚构声音', chunkIds: [chunkId], ticket, metadata: fields,
            audioBase64: wav.toString('base64') }, 'original-live-turn-operation');
        const first = interviews.execute('alice', original); assert.deepEqual(interviews.execute('alice', original), first);
        ack = await openAsrFirstTextAck({ directory, journal, materials: interviews.asrSources });
        const input = { operationId: 'original-live-ack-operation', ticket, metadata: fields, materialId: turnId };
        const receipt = ack.acknowledge('alice', input); assert.deepEqual(ack.acknowledge('alice', input), receipt);
        interviews.execute('alice', request('reviseTurn', { turnId, expectedVersion: 2, text: '教师后来修改的展示文本' }));
        assert.deepEqual(ack.pending().pendingTickets, []); assert.equal(providerCalls, 1);
        command('alice', 'finishCapture', { classId: classroom.id, captureId: 'system-live-capture', deviceId: 'system-live-phone' });
        return { text, raw, wav, interviewId, turnId, chunkId, fields, ticket, receipt, original, job: journal.readJob(ticket), providerCalls };
    } finally { ack?.close(); manager?.close(); if (journal.held) journal.close(); interviews.close(); online.close(); }
}

test('system backup restores interview WAV, original recorder chunk, immutable first text, original task and ACK together without another provider dispatch', async t => {
    const f = await fixture(t, { liveInterview: true, outsideBudget: true }), original = f.interview;
    const saved = await createVerifiedCollectionSystemBackup(f.options);
    await verifyCollectionSystemBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
    const manifest = JSON.parse(await readFile(join(saved.directory, 'cohort/backend/collection-consistent-backup.json'), 'utf8'));
    assert.equal(manifest.files['state/online-interviews.sqlite'].database.tables.interview_asr_sources, 1);
    assert.equal(manifest.crossReferences.succeededAsrJobs, 1);
    assert.equal(manifest.crossReferences.firstTextAcknowledgments, 1);
    const restored = await restoreCollectionSystemBackup({ directory: saved.directory, targetDirectory: join(f.root, 'interview-isolated-restore'),
        expectedManifestSha256: saved.manifestSha256 });
    assert.equal(restored.automaticallyStarted, false); assert.equal(restored.authorityRestored, false);
    assert.equal((await verifyRestoredCollectionSystemBackup({ directory: restored.directory, expectedReceiptSha256: restored.receiptSha256 })).status,
        'ISOLATED_RECOVERY_VERIFIED');
    const read = (file, statement) => { const db = new DatabaseSync(join(restored.backendStateDirectory, file), { readOnly: true });
        try { return db.prepare(statement).get(); } finally { db.close(); } };
    const source = read('online-interviews.sqlite', 'SELECT * FROM interview_asr_sources');
    assert.deepEqual(Buffer.from(source.audio), original.wav); assert.equal(source.first_text, original.text);
    assert.equal(source.ticket, original.ticket); assert.deepEqual(JSON.parse(source.metadata), original.fields);
    assert.deepEqual(Buffer.from(read('online-interviews.sqlite', 'SELECT audio FROM interview_chunks').audio), original.raw);
    const session = JSON.parse(read('online-interviews.sqlite', 'SELECT data FROM interviews').data);
    assert.equal(session.turns[0].firstFinal.text, original.text); assert.equal(session.turns[0].effectiveText, '教师后来修改的展示文本');
    assert.deepEqual(JSON.parse(read('.collection-asr-jobs.sqlite', 'SELECT payload FROM asr_jobs').payload), original.job);
    assert.deepEqual(JSON.parse(read('.collection-asr-first-text-acks.sqlite', 'SELECT receipt FROM asr_first_text_acks').receipt), original.receipt);
    assert.equal(read('online-interviews.sqlite', "SELECT count(*) AS count FROM interview_receipts WHERE operation_id='original-live-turn-operation'").count, 1);
    assert.equal(read('.collection-asr-first-text-acks.sqlite', 'SELECT count(*) AS count FROM asr_first_text_acks').count, 1);
    assert.throws(() => assertCollectionRecoveryNotIsolated(restored.backendStateDirectory), { code: 'COLLECTION_RECOVERY_ISOLATED' });
    const originalBudget = new DatabaseSync(f.inventory.budgetPath, { readOnly: true });
    try { assert.deepEqual({ ...originalBudget.prepare('SELECT status,reserved_usd FROM fusion_live_calls').get() }, { status: 'unknown', reserved_usd: 0.125 }); }
    finally { originalBudget.close(); }
    assert.equal(original.providerCalls, 1);
});

test('system capture refuses a mismatched interview first text, damaged ASR WAV or missing original acknowledgement', async t => {
    const f = await fixture(t, { liveInterview: true }), sourcePath = join(f.stateDirectory, 'online-interviews.sqlite');
    const mutate = (path, work) => { const db = new DatabaseSync(path); try { return work(db); } finally { db.close(); } };
    const savedSession = mutate(sourcePath, db => db.prepare('SELECT data FROM interviews').get().data);
    const changed = JSON.parse(savedSession); changed.turns[0].firstFinal.text = '不能冒充原始首文';
    mutate(sourcePath, db => db.prepare('UPDATE interviews SET data=?').run(JSON.stringify(changed)));
    await assert.rejects(createVerifiedCollectionSystemBackup({ ...f.options, targetDirectory: join(f.root, 'invalid-first') }),
        { code: 'COLLECTION_BACKUP_ACK_INVALID' });
    mutate(sourcePath, db => { db.prepare('UPDATE interviews SET data=?').run(savedSession);
        db.prepare('UPDATE interview_asr_sources SET audio=?').run(Buffer.from('corrupt-fictional-audio')); });
    await assert.rejects(createVerifiedCollectionSystemBackup({ ...f.options, targetDirectory: join(f.root, 'invalid-wav') }),
        { code: 'COLLECTION_BACKUP_AUDIO_INVALID' });
    mutate(sourcePath, db => db.prepare('UPDATE interview_asr_sources SET audio=?').run(f.interview.wav));
    mutate(f.inventory.ackDatabasePath, db => db.exec('DELETE FROM asr_first_text_acks'));
    await assert.rejects(createVerifiedCollectionSystemBackup({ ...f.options, targetDirectory: join(f.root, 'missing-ack') }),
        error => error.code === 'BACKUP_FIRST_TEXT_UNACKNOWLEDGED' && error.pendingTickets[0] === f.interview.ticket);
    assert.equal(f.maintenance.status().phase, 'frozen'); assert.equal(f.interview.providerCalls, 1);
});
test('v2 captures original managed JSON, directory contents and empty directories under the same live owners and restores only cold isolated copies',
    async (t) => {
    const f = await fixture(t), before = await readFile(f.paths[0]), saved = await createVerifiedCollectionSystemBackup(f.options);
    assert.equal(saved.manifest.schema, 'kdl.collection.system-backup.v2');
    assert.equal(saved.manifest.resources.length, 3);
    assert.equal(saved.manifest.wholeSystemConsistency, false);
    assert.equal(saved.manifest.captureVerification.liveAuthority, false);
    const body = JSON.parse(await readFile(join(saved.directory, 'cohort/backend/collection-consistent-backup.json'), 'utf8'));
    assert.equal(body.schema, 'kdl.collection.consistent-backup.v2');
    assert.ok(saved.manifest.resources.find(value => value.kind === 'directory').directories.includes('empty-child'));
    assert.deepEqual(await readFile(f.paths[0]), before);
    await verifyCollectionSystemBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
    const restored = await restoreCollectionSystemBackup({
        directory: saved.directory, targetDirectory: join(f.root, 'isolated-restore'), expectedManifestSha256: saved.manifestSha256
    });
    assert.equal(restored.automaticallyStarted, false);
    assert.equal(restored.authorityRestored, false);
    assert.deepEqual(await readFile(f.paths[0]), before);
    for (const path of [restored.directory, join(restored.directory, 'cohort-restore'), restored.backendStateDirectory])
        assert.throws(() => assertCollectionRecoveryNotIsolated(path), { code: 'COLLECTION_RECOVERY_ISOLATED' });
    const checked = await verifyRestoredCollectionSystemBackup({ directory: restored.directory,
        expectedReceiptSha256: restored.receiptSha256 });
    assert.equal(checked.status, 'ISOLATED_RECOVERY_VERIFIED');
    await writeFile(f.paths[0], '{"new-original-data":true}');
    await verifyRestoredCollectionSystemBackup({ directory: restored.directory, expectedReceiptSha256: restored.receiptSha256 });
    await assert.rejects(restoreCollectionSystemBackup({
        directory: saved.directory, targetDirectory: restored.directory, expectedManifestSha256: saved.manifestSha256
    }), { code: 'SYSTEM_BACKUP_TARGET_EXISTS' });
    assert.equal(await readFile(f.paths[0], 'utf8'), '{"new-original-data":true}');
    await rename(saved.directory, join(f.root, 'retained-source-archive'));
    await verifyRestoredCollectionSystemBackup({ directory: restored.directory, expectedReceiptSha256: restored.receiptSha256 });
    await mkdir(join(restored.directory, 'unlisted-empty'));
    await assert.rejects(verifyRestoredCollectionSystemBackup({ directory: restored.directory,
        expectedReceiptSha256: restored.receiptSha256 }));
});
test('an original existing-file share denial permits finite capture but does not invent process exit or takeover', async (t) => {
    const f = await fixture(t, { program: false, directory: false, internal: false });
    await withFileStorageFence({
        paths: f.paths, async work(fileProof) {
            const saved = await createVerifiedCollectionSystemBackup({ ...f.options, fileProof });
            assert.equal(saved.manifest.resources.length, 1);
            assert.equal(saved.manifest.resources[0].kind, 'file');
            await verifyCollectionSystemBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
        }
    });
});
test('a directory/new-file scope and serialized owner declarations stay blocked before output', async (t) => {
    const f = await fixture(t, { program: false, internal: false });
    await withFileStorageFence({
        paths: [f.paths[0]], async work(fileProof) {
            await assert.rejects(createVerifiedCollectionSystemBackup({ ...f.options, fileProof }), { code: 'STOP_VERIFICATION_BLOCKED' });
        }
    });
    await absent(f.options.targetDirectory);
    await assert.rejects(createVerifiedCollectionSystemBackup({ ...f.options, programProof: { scope: 'original-windows-job-members',
        takeoverSafe: true } }), { code: 'MANAGED_PROGRAM_PROOF_INVALID' });
    await absent(f.options.targetDirectory);
});
test('JSON path lists cannot extend old backend source admission and fake scopes create no output', async (t) => {
    const f = await fixture(t);
    for (const sourceScope of [{ paths: f.paths }, JSON.stringify(f.paths)]) {
        const target = join(f.root, 'fake-scope-' + typeof sourceScope);
        await assert.rejects(createConsistentCollectionBackup({ proof: f.proof, targetDirectory: target, sourceScope }),
            { code: 'COLLECTION_BACKUP_SOURCE_SCOPE_INVALID' });
        await absent(target);
    }
    await assert.rejects(createConsistentCollectionBackup({ proof: f.proof, targetDirectory: join(f.root, 'old-v1') }),
        { code: 'COLLECTION_BACKUP_UNSUPPORTED_SOURCE' });
    await absent(join(f.root, 'old-v1'));
});
test('external resource hard links are rejected before any v2 output', async (t) => {
    const f = await fixture(t);
    await link(join(f.paths[1], 'original.json'), join(f.paths[1], 'aliased.json'));
    await assert.rejects(createVerifiedCollectionSystemBackup(f.options), { code: 'SYSTEM_BACKUP_PATH_INVALID' });
    await absent(f.options.targetDirectory);
});
test('v2 validation rejects appended files, modified payload, unsafe resource paths and empty-directory drift', async (t) => {
    const f = await fixture(t), saved = await createVerifiedCollectionSystemBackup(f.options),
        resource = saved.manifest.resources.find(value => value.kind === 'file'), payload = join(saved.directory, resource.directory, 'content'),
        original = await readFile(payload);
    await writeFile(payload, 'changed');
    await assert.rejects(verifyCollectionSystemBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 }));
    await writeFile(payload, original);
    await mkdir(join(saved.directory, 'unlisted-empty'));
    await assert.rejects(verifyCollectionSystemBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 }));
    await rmdir(join(saved.directory, 'unlisted-empty'));
    await writeFile(join(saved.directory, 'unexpected.json'), '{}');
    await assert.rejects(verifyCollectionSystemBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 }));
    await unlink(join(saved.directory, 'unexpected.json'));
    const encoded = await readFile(join(saved.directory, 'collection-system-backup.json'), 'utf8'), malicious = JSON.parse(encoded);
    malicious.resources[0].directory = '../escape';
    const data = Buffer.from(JSON.stringify(malicious) + '\n');
    await writeFile(join(saved.directory, 'collection-system-backup.json'), data);
    await assert.rejects(verifyCollectionSystemBackup({ directory: saved.directory, expectedManifestSha256: hash(data) }),
        { code: 'SYSTEM_BACKUP_INVALID' });
});
test('source scopes reject JSON clones and expire after their original live capture returns', async (t) => {
    const f = await fixture(t);
    let escaped;
    await withSqliteStorageFence({
        paths: Object.keys(schemas).map(name => join(f.stateDirectory, name)), async work(sqliteProof) {
            await withCollectionBackupSourceScope({
                review: f.review, proof: f.proof, sqliteProof, programProof: f.programProof, async work(sourceScope) {
                    escaped = sourceScope;
                    await assert.rejects(createConsistentCollectionBackup({
                        proof: f.proof, targetDirectory: join(f.root, 'copied-scope'), sourceScope: JSON.parse(JSON.stringify(sourceScope))
                    }), { code: 'COLLECTION_BACKUP_SOURCE_SCOPE_INVALID' });
                }
            });
        }
    });
    await assert.rejects(createConsistentCollectionBackup({ proof: f.proof, targetDirectory: join(f.root, 'escaped-scope'),
        sourceScope: escaped }), { code: 'COLLECTION_BACKUP_SOURCE_SCOPE_INVALID' });
    await absent(join(f.root, 'escaped-scope'));
    await absent(join(f.root, 'copied-scope'));
});
test('an async consumer keeps the original source scope and SQL protection until its complete capture finishes', async (t) => {
    const f = await fixture(t);
    let enter, release;
    const entered = new Promise(resolve => enter = resolve), tail = new Promise(resolve => release = resolve),
        original = fsPromises.readFile;
    let armed = true, finished = false, consumer;
    fsPromises.readFile = async function (path, ...args) {
        const data = await original.call(this, path, ...args);
        if (armed && String(path) === join(f.stateDirectory, 'team-members.json')) {
            armed = false;
            enter();
            await tail;
        }
        return data;
    };
    syncBuiltinESMExports();
    let operation;
    try {
        operation = withSqliteStorageFence({
            paths: Object.keys(schemas).map(name => join(f.stateDirectory, name)), async work(sqliteProof) {
                return withCollectionBackupSourceScope({
                    review: f.review, proof: f.proof, sqliteProof, programProof: f.programProof, async work(sourceScope) {
                        consumer = createConsistentCollectionBackup({ proof: f.proof, targetDirectory: join(f.root, 'async-backend'),
                            sourceScope });
                        void consumer.catch(() => {
                        });
                        return 'held';
                    }
                });
            }
        }).finally(() => {
            finished = true;
        });
        await entered;
        assert.equal(finished, false);
        const probe = new DatabaseSync(join(f.stateDirectory, 'online-classrooms.sqlite'));
        try {
            probe.exec('PRAGMA busy_timeout=0');
            assert.throws(() => probe.exec('BEGIN IMMEDIATE'), /locked|busy/);
        }
        finally {
            probe.close();
        }
        assert.throws(() => f.maintenance.resume(f.proof), { code: 'MAINTENANCE_BACKUP_IN_PROGRESS' });
        release();
        assert.equal(await operation, 'held');
        assert.equal((await consumer).manifest.schema, 'kdl.collection.consistent-backup.v2');
    }
    finally {
        release();
        fsPromises.readFile = original;
        syncBuiltinESMExports();
        if (operation)
            await operation.catch(() => {
            });
    }
});
test('a nested SQLite file must be explicitly enumerated for logical capture instead of copied as a raw directory file', async (t) => {
    const f = await fixture(t), db = new DatabaseSync(join(f.paths[1], 'unlisted.sqlite'));
    db.exec('CREATE TABLE original_fixture(id INTEGER PRIMARY KEY)');
    db.close();
    await assert.rejects(createVerifiedCollectionSystemBackup(f.options), { code: 'SYSTEM_BACKUP_SQLITE_RESOURCE_NOT_ENUMERATED' });
    await absent(f.options.targetDirectory);
});
test('v2 preserves an original directory-outside unknown budget and restores no budget or execution authority', async (t) => {
    const f = await fixture(t, { outsideBudget: true }), saved = await createVerifiedCollectionSystemBackup(f.options),
        body = JSON.parse(await readFile(join(saved.directory, 'cohort/backend/collection-consistent-backup.json'), 'utf8'));
    assert.equal(body.schema, 'kdl.collection.consistent-backup.v2');
    assert.equal(body.sourceInventory.budgetPath, f.inventory.budgetPath);
    assert.equal(saved.manifest.resources.some(value => value.sourcePath === f.inventory.budgetPath), false);
    const original = new DatabaseSync(f.inventory.budgetPath, { readOnly: true }), copied = new DatabaseSync(join(saved.directory,
        'cohort/backend/budget/ledger.sqlite'), { readOnly: true });
    try {
        assert.deepEqual({ ...copied.prepare('SELECT status,reserved_usd FROM fusion_live_calls').get() },
            { ...original.prepare('SELECT status,reserved_usd FROM fusion_live_calls').get() });
        assert.equal(copied.prepare('SELECT status FROM fusion_live_calls').get().status, 'unknown');
    }
    finally {
        original.close();
        copied.close();
    }
    const restored = await restoreCollectionSystemBackup({
        directory: saved.directory, targetDirectory: join(f.root, 'budget-cold-restore'), expectedManifestSha256: saved.manifestSha256
    });
    assert.equal(restored.authorityRestored, false);
    assert.throws(() => assertCollectionRecoveryNotIsolated(join(restored.directory,
        'cohort-restore/backend-restore/budget/ledger.sqlite')), { code: 'COLLECTION_RECOVERY_ISOLATED' });
});
