import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { readFile, writeFile, lstat } from 'node:fs/promises';
import { join } from 'node:path';
import { fixture } from './fixtures/recovery-backup.mjs';
import { metadata } from './m013/helpers.mjs';
import { generationKey } from '../backend/core/asr-contract.mjs';
import { canonicalAsrAck, asrAckInputSignature } from '../backend/core/asr-first-text-ack.mjs';
import { createConsistentCollectionBackup, verifyConsistentCollectionBackup, restoreConsistentCollectionBackup, verifyRestoredConsistentCollectionBackup } from '../backend/core/collection-consistent-backup.mjs';

const sha = value => createHash('sha256').update(value).digest('hex');
const teacher = 'teacher-backup', administrator = 'legacy-admin', operationId = 'create-original-teacher';
const schema = `CREATE TABLE teacher_accounts(member_id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL,
  source TEXT NOT NULL,salt TEXT NOT NULL,password_hash TEXT NOT NULL,credential_version INTEGER NOT NULL,disabled INTEGER NOT NULL,created_at INTEGER NOT NULL,updated_at INTEGER NOT NULL);
  CREATE TABLE teacher_account_sessions(token_hash TEXT PRIMARY KEY,member_id TEXT NOT NULL,credential_version INTEGER NOT NULL,expires_at INTEGER NOT NULL,created_at INTEGER NOT NULL);
  CREATE TABLE teacher_account_operations(actor TEXT NOT NULL,operation_id TEXT NOT NULL,command TEXT NOT NULL,request_metadata TEXT NOT NULL,
  salt TEXT NOT NULL,password_hash TEXT NOT NULL,response_json TEXT NOT NULL,member_id TEXT NOT NULL,created_at INTEGER NOT NULL,PRIMARY KEY(actor,operation_id));`;
function change(directory, name, work) { const db = new DatabaseSync(join(directory, name)); try { return work(db); } finally { db.close(); } }
const online = (f, work) => change(f.stateDirectory, 'online-classrooms.sqlite', work);
const fields = { command: 'createTeacher', displayName: '虚构备份教师', username: 'backup.teacher' };
const response = { protocol: 'kdl.accounts.v1', operationId, account: { id: teacher, displayName: fields.displayName, role: 'observer', username: fields.username } };
async function accountFixture(t, { authenticated = true } = {}) {
  const f = await fixture(t, { browser: false, external: false, frozen: false });
  const originalMembers = JSON.stringify({ version: 1, members: [{ id: administrator, hash: sha('fictional-old-admin-token'), revoked: false }] }, null, 2) + '\n';
  await writeFile(join(f.stateDirectory, 'team-members.json'), originalMembers);
  if (authenticated) online(f, db => {
    db.exec(schema);
    db.prepare('INSERT INTO teacher_accounts VALUES(?,?,?,?,?,?,?,?,?,?)').run(teacher, fields.username, fields.displayName, 'password', '01'.repeat(16), sha('fictional-strong-password-derivation'), 2, 0, 1, 20);
    // Old and expired sessions remain legitimate historical rows after a reset.
    db.prepare('INSERT INTO teacher_account_sessions VALUES(?,?,?,?,?)').run(sha('fictional-expired-session-token'), teacher, 1, 10, 2);
    db.prepare('INSERT INTO teacher_account_operations VALUES(?,?,?,?,?,?,?,?,?)').run(administrator, operationId, fields.command,
      JSON.stringify(fields), '02'.repeat(16), sha('fictional-original-command-derivation'), JSON.stringify(response), teacher, 1);
  });
  f.target = join(f.home, 'teacher-backup');
  f.backup = async () => createConsistentCollectionBackup({ proof: await f.maintenance.freeze({ operationId: 'teacher-frozen-backup' }), targetDirectory: f.target });
  f.originalMembers = originalMembers;
  return f;
}
async function assertUnsealed(f) { await assert.rejects(lstat(join(f.target, 'collection-consistent-backup.json')), { code: 'ENOENT' }); }
function addOriginalSources(f, owner = teacher) {
  const audio = Buffer.from([0, 255, 9, 128, 1, 2, 3, 7, 11, 0, 12, 13, 14, 15, 16, 17, 18]), text = '  虚构教师原始首文😀\r\n保留字节，不访问供应商。';
  const asr = metadata(randomUUID(), audio), ticket = randomUUID();
  const source = { localSessionId: asr.sessionId, draftId: asr.draftId, attemptId: asr.sourceAttemptId, durationMs: asr.durationMs,
    audio: { sha256: sha(audio), byteLength: audio.length, mimeType: asr.mimeType } };
  const firstTranscript = { text, textSource: 'asr' }, result = { text, providerRequestId: 'fictional-backup-only' };
  const material = { id: 'teacher-material', classId: 'teacher-class', authorId: owner, source, firstTranscript, audioReady: true, version: 2 };
  online(f, db => db.prepare('UPDATE online_state SET data=? WHERE id=1').run(JSON.stringify({ schema: 'kdl.online.store.v1', classes: [{ id: material.classId }],
    roles: [{ memberId: owner, displayName: '后来改名的教师', role: 'observer' }], rosters: [], invitations: [], receipts: [], audit: [] })));
  change(f.stateDirectory, 'shared-materials.sqlite', db => db.prepare('INSERT INTO shared_materials VALUES(?,?,?,?,?,?,?)').run(material.id, material.classId, owner,
    'teacher-source', JSON.stringify(material), audio, sha('fictional-original-source')));
  change(f.stateDirectory, 'online-interviews.sqlite', db => {
    db.prepare('INSERT INTO interviews VALUES(?,?,?,?)').run('teacher-interview', material.classId, owner,
      JSON.stringify({ id: 'teacher-interview', classId: material.classId, authorId: owner }));
    db.prepare('INSERT INTO interview_chunks VALUES(?,?,?,?,?)').run('teacher-interview', 'teacher-chunk', 1, JSON.stringify({ byteLength: audio.length, sha256: sha(audio) }), audio);
  });
  const job = { ticket, owner, metadata: asr, fingerprint: sha(JSON.stringify(asr)), clientKey: JSON.stringify([owner, asr.asrJobId]),
    generationKey: JSON.stringify([owner, generationKey(asr)]), state: 'succeeded', outcome: 'responded', result };
  change(f.stateDirectory, '.collection-asr-jobs.sqlite', db => db.prepare('INSERT INTO asr_jobs VALUES(?,?,?,?)').run(ticket, job.clientKey, job.generationKey, JSON.stringify(job)));
  change(f.stateDirectory, '.collection-asr-first-text-acks.sqlite', db => {
    db.exec('CREATE TABLE asr_first_text_acks(owner TEXT NOT NULL,operation_id TEXT NOT NULL,ticket TEXT NOT NULL UNIQUE,signature TEXT NOT NULL,receipt TEXT NOT NULL,PRIMARY KEY(owner,operation_id))');
    const receipt = { schema: 'kdl.asr.first-text-ack.v1', scope: 'server-material-saved', browserLocalSaved: false, operationId: 'teacher-ack', owner, ticket,
      materialId: material.id, classId: material.classId, metadataSha256: job.fingerprint, resultSha256: sha(canonicalAsrAck(result)), textSha256: sha(text), sourceSha256: sha(audio),
      sourceBytes: audio.length, mimeType: asr.mimeType, materialSourceSha256: sha(canonicalAsrAck(source)), firstTranscriptSha256: sha(canonicalAsrAck(firstTranscript)),
      materialVersion: material.version, acknowledgedAt: '2026-10-20T00:00:00.000Z' };
    db.prepare('INSERT INTO asr_first_text_acks VALUES(?,?,?,?,?)').run(owner, receipt.operationId, ticket,
      asrAckInputSignature({ operationId: receipt.operationId, ticket, metadata: asr, materialId: material.id }), JSON.stringify(receipt));
  });
  return { audio, text, material, job };
}

test('new password teacher, original audio, acknowledged ASR owner and original command survive frozen backup and isolated cold restore', async t => {
  const f = await accountFixture(t), source = addOriginalSources(f);
  const saved = await f.backup();
  assert.deepEqual(saved.manifest.crossReferences, { classes: 1, materials: 1, interviews: 1, asrJobs: 1, succeededAsrJobs: 1, firstTextAcknowledgments: 1 });
  assert.equal(saved.manifest.files['state/online-classrooms.sqlite'].database.tables.teacher_accounts, 1);
  assert.equal(Object.keys(saved.manifest.files).some(name => /teacher|password|session/.test(name)), false, 'credentials stay inside the original classroom database inventory');
  await verifyConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
  const targetDirectory = join(f.home, 'teacher-cold-restore'), sourceManifestPath = join(f.home, 'teacher-source-manifest.json');
  await writeFile(sourceManifestPath, await readFile(join(saved.directory, 'collection-consistent-backup.json')));
  const restored = await restoreConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256, targetDirectory });
  assert.equal(restored.automaticallyStarted, false); assert.equal(restored.authorityRestored, false);
  await verifyRestoredConsistentCollectionBackup({ directory: targetDirectory, sourceManifestPath, expectedManifestSha256: saved.manifestSha256 });
  change(restored.stateDirectory, 'online-classrooms.sqlite', db => {
    const account = db.prepare('SELECT * FROM teacher_accounts').get(); assert.equal(account.member_id, teacher); assert.equal(account.credential_version, 2);
    assert.equal(db.prepare('SELECT credential_version FROM teacher_account_sessions').get().credential_version, 1);
    assert.deepEqual(JSON.parse(db.prepare('SELECT response_json FROM teacher_account_operations').get().response_json), response);
    assert.equal(JSON.parse(db.prepare('SELECT data FROM online_state').get().data).roles[0].displayName, '后来改名的教师', 'historical receipt and fallback name need not equal a later profile name');
  });
  change(restored.stateDirectory, 'shared-materials.sqlite', db => { const row = db.prepare('SELECT * FROM shared_materials').get(); assert.equal(row.author_id, teacher); assert.deepEqual(Buffer.from(row.audio), source.audio); assert.equal(JSON.parse(row.metadata).firstTranscript.text, source.text); });
  change(restored.stateDirectory, '.collection-asr-jobs.sqlite', db => assert.equal(JSON.parse(db.prepare('SELECT payload FROM asr_jobs').get().payload).owner, teacher));
  assert.equal(await readFile(join(f.stateDirectory, 'team-members.json'), 'utf8'), f.originalMembers);
  assert.equal(await readFile(join(restored.stateDirectory, 'team-members.json'), 'utf8'), f.originalMembers);
});

test('a legacy database with no account tables remains compatible and verification never initializes them', async t => {
  const f = await accountFixture(t, { authenticated: false }), saved = await f.backup();
  await verifyConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
  for (const directory of [f.stateDirectory, join(saved.directory, 'state')]) change(directory, 'online-classrooms.sqlite', db =>
    assert.equal(db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE name LIKE 'teacher_account%'").get().n, 0));
});

test('binding an existing revoked legacy identity preserves historical sources without changing original JSON credentials', async t => {
  const f = await accountFixture(t);
  const members = JSON.parse(f.originalMembers); members.members.push({ id: 'legacy-teacher', hash: sha('fictional-revoked-token'), revoked: true });
  const bytes = JSON.stringify(members) + '\n'; await writeFile(join(f.stateDirectory, 'team-members.json'), bytes);
  online(f, db => db.prepare('INSERT INTO teacher_accounts VALUES(?,?,?,?,?,?,?,?,?,?)').run('legacy-teacher', 'legacy.teacher', '虚构旧教师', 'legacy', '03'.repeat(16), sha('fictional-legacy-derivation'), 1, 0, 1, 1));
  addOriginalSources(f, 'legacy-teacher'); const saved = await f.backup();
  await verifyConsistentCollectionBackup({ directory: saved.directory, expectedManifestSha256: saved.manifestSha256 });
  assert.equal(await readFile(join(f.stateDirectory, 'team-members.json'), 'utf8'), bytes);
});

test('partial account tables cannot masquerade as a pre-password legacy database', async t => {
  const f = await accountFixture(t);
  online(f, db => db.exec('DROP TABLE teacher_account_sessions'));
  await assert.rejects(f.backup(), { code: 'COLLECTION_BACKUP_ACCOUNTS_INVALID' }); await assertUnsealed(f);
});

test('reserved account table names cannot be replaced with views and bypass the account validator', async t => {
  const f = await accountFixture(t);
  online(f, db => db.exec('DROP TABLE teacher_account_operations; DROP TABLE teacher_account_sessions; DROP TABLE teacher_accounts; CREATE VIEW teacher_accounts AS SELECT 1 AS ignored; CREATE VIEW teacher_account_sessions AS SELECT 1 AS ignored; CREATE VIEW teacher_account_operations AS SELECT 1 AS ignored'));
  await assert.rejects(f.backup(), { code: 'COLLECTION_BACKUP_ACCOUNTS_INVALID' }); await assertUnsealed(f);
});

test('orphan sessions, future credential versions and invalid credential shapes prevent sealing', async t => {
  for (const sql of [
    "UPDATE teacher_account_sessions SET member_id='missing-teacher'",
    'UPDATE teacher_account_sessions SET credential_version=3',
    "UPDATE teacher_accounts SET password_hash='plaintext-is-never-a-password-hash'",
    "UPDATE teacher_accounts SET username='UPPERCASE-NOT-NORMALIZED'",
    "UPDATE teacher_accounts SET salt='01'",
    'UPDATE teacher_accounts SET updated_at=0',
  ]) {
    const f = await accountFixture(t); online(f, db => db.exec(sql));
    await assert.rejects(f.backup(), { code: 'COLLECTION_BACKUP_ACCOUNTS_INVALID' }); await assertUnsealed(f);
  }
});

test('wrong source bindings and identity collisions are rejected instead of merging different teachers', async t => {
  for (const sql of ["UPDATE teacher_accounts SET source='legacy'", "UPDATE teacher_accounts SET member_id='legacy-admin'"]) {
    const f = await accountFixture(t); online(f, db => db.exec(sql));
    await assert.rejects(f.backup(), { code: 'COLLECTION_BACKUP_ACCOUNTS_INVALID' }); await assertUnsealed(f);
  }
});

test('orphan actors, changed target receipts and credential-shaped operation metadata cannot enter a sealed account backup', async t => {
  const changes = [
    db => db.exec("UPDATE teacher_account_operations SET actor='missing-administrator'"),
    db => db.exec("UPDATE teacher_account_operations SET member_id='missing-teacher'"),
    db => db.prepare('UPDATE teacher_account_operations SET response_json=?').run(JSON.stringify({ ...response, account: { ...response.account, id: 'another-teacher' } })),
    db => db.prepare('UPDATE teacher_account_operations SET response_json=?').run(JSON.stringify({ ...response, account: { ...response.account, password: 'FICTIONAL_PASSWORD_MUST_NOT_BE_COPIED' } })),
    db => db.prepare('UPDATE teacher_account_operations SET request_metadata=?').run(JSON.stringify({ ...fields, password: 'FICTIONAL_PASSWORD_MUST_NOT_BE_COPIED' })),
    db => db.prepare('UPDATE teacher_account_operations SET request_metadata=?').run(JSON.stringify({ ...fields, command: 'setCredentials' })),
  ];
  for (const work of changes) {
    const f = await accountFixture(t); online(f, work);
    await assert.rejects(f.backup(), { code: 'COLLECTION_BACKUP_ACCOUNTS_INVALID' }); await assertUnsealed(f);
  }
});
