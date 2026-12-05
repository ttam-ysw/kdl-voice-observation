import { randomUUID, createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { createServer } from 'node:net';
import { once } from 'node:events';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import http from 'node:http';
import https from 'node:https';
import net from 'node:net';
import { syncBuiltinESMExports } from 'node:module';
import { changeMember, openMembers } from '../../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../../backend/m028-shared-store.mjs';
import { openInterviewStore } from '../../backend/m028-interview-store.mjs';
import { openEvidenceStore } from '../../backend/m028-evidence-store.mjs';
import { openClassroomGuidanceStore } from '../../backend/m028-guidance-store.mjs';
import { openAsrJournal } from '../../backend/core/asr-journal.mjs';
import { openWriterMaintenance, joinCollectionWriters } from '../../backend/core/writer-maintenance.mjs';
import { openWriterInventory } from '../../backend/core/writer-inventory.mjs';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';

export const hash = value => createHash('sha256').update(value).digest('hex');
export function denyFictionalExternalRequests(t) {
  const counts = { providerSubmit: 0, providerQuery: 0, total: 0 };
  const originals = [];
  const deny = (method = 'GET') => { counts.total++; counts[method === 'GET' ? 'providerQuery' : 'providerSubmit']++; throw Error('FICTIONAL_EXTERNAL_PROVIDER_FORBIDDEN'); };
  const fetch = globalThis.fetch; globalThis.fetch = (url, init) => { const parsed = new URL(String(url)); if (['localhost','127.0.0.1','[::1]'].includes(parsed.hostname)) return fetch(url, init); return deny(init?.method ?? 'GET'); };
  for (const [module, names] of [[http, ['request','get']], [https, ['request','get']], [net, ['connect','createConnection']]]) {
    for (const name of names) {
      const original = module[name]; originals.push(() => { module[name] = original; });
      module[name] = function(...args) {
        const value = args[0], extra = args[1], parsed = value instanceof URL ? value : typeof value === 'string' && /^https?:/.test(value) ? new URL(value) : undefined;
        const host = parsed?.hostname ?? (typeof value === 'object' ? value?.hostname ?? value?.host : typeof extra === 'string' ? extra : 'localhost');
        if (!['localhost','127.0.0.1','[::1]','::1'].includes(host)) return deny(value?.method ?? 'GET');
        return original.apply(this, args);
      };
    }
  }
  syncBuiltinESMExports();
  t.after(() => { globalThis.fetch = fetch; for (const restore of originals.reverse()) restore(); syncBuiltinESMExports(); });
  return counts;
}
let certificatePromise;
export function fictionalCertificate() {
  certificatePromise ??= (async () => {
    let configPath = process.env.KDL_M023_CERT_CONFIG;
    if (!configPath) {
      const result = await promisify(execFile)(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe', ['-NoProfile', '-File', resolve('scripts/prepare-m023-certificate.ps1')], { windowsHide: true, timeout: 30000 });
      configPath = JSON.parse(result.stdout.trim()).configPath;
    }
    return { configPath, directory: dirname(configPath), certificate: await rehearsalCertificate(configPath) };
  })(); return certificatePromise;
}
export async function runtimeHandoffFixture(t, { freeze = true, origin: requestedOrigin } = {}) {
  const home = await mkdtemp(join(tmpdir(), 'kdl-6f-runtime-fictional-')), stateDirectory = join(home, 'state'), controlDirectory = join(home, 'control');
  await mkdir(stateDirectory); await mkdir(controlDirectory);
  const tempServer = createServer(); tempServer.listen(0, '127.0.0.1'); await once(tempServer, 'listening'); const unusedPort = tempServer.address().port;
  await new Promise(done => tempServer.close(done)); const origin = requestedOrigin ?? 'https://localhost:' + unusedPort;
  const port = Number(new URL(origin).port);
  if (!/^https:\/\/localhost:[1-9][0-9]*$/.test(origin) || port > 65535) throw Error('FICTIONAL_ORIGIN_INVALID');
  const members = openMembers(stateDirectory), account = changeMember(stateDirectory, 'create', 'admin');
  const online = openOnlineClassroomStore({ directory: stateDirectory, members }); online.initializeAdmin('admin');
  const shared = openSharedMaterialStore({ directory: stateDirectory, onlineClassrooms: online });
  const interviews = openInterviewStore({ directory: stateDirectory, onlineClassrooms: online, executionRole: 'enqueue-only' });
  const evidence = openEvidenceStore({ directory: stateDirectory, onlineClassrooms: online, onlineMaterials: shared, executionRole: 'enqueue-only' });
  const guidance = openClassroomGuidanceStore({ directory: stateDirectory, onlineClassrooms: online, onlineMaterials: shared, onlineInterviews: interviews, onlineEvidence: evidence, executionRole: 'enqueue-only' });
  const asr = await openAsrJournal({ directory: stateDirectory });
  asr.close(); guidance.close(); evidence.close(); interviews.close(); shared.close(); online.close();
  const now = Date.now(), budgetPath = join(stateDirectory, 'original-budget.sqlite'), authorizationPath = join(stateDirectory, 'original-budget-authorization.json'), activationPath = join(stateDirectory, 'original-budget-activation.json');
  const authorization = JSON.stringify({ schema: 'kdl.fusion.live-authorization.v1', authorized: true, dataClass: 'fictional', approvalRef: 'fictional-handoff', maxCalls: 10, maxUsd: 1, notBefore: (now - 20000) / 1000, expiresAt: (now - 10000) / 1000 });
  await writeFile(authorizationPath, authorization); await writeFile(activationPath, JSON.stringify({ schema: 'kdl.m028.analysis-activation.v2', authorized: true, approvalRef: 'fictional-handoff', authorizationSha256: hash(authorization), databasePath: budgetPath,
    notBefore: now - 1000, expiresAt: now + 3600000, provider: 'deepseek', model: 'deepseek-flash', scope: 'online-analysis', tasks: ['shared_evidence_classification','classroom_guidance','interview_followup'] }));
  const db = new DatabaseSync(budgetPath); db.exec('CREATE TABLE fusion_live_calls(approval_ref TEXT NOT NULL,event_id TEXT NOT NULL,provider TEXT NOT NULL,request_hash TEXT NOT NULL,reserved_usd REAL NOT NULL,status TEXT NOT NULL,result BLOB,created_at INTEGER NOT NULL,PRIMARY KEY(approval_ref,event_id,provider))');
  db.prepare('INSERT INTO fusion_live_calls VALUES(?,?,?,?,?,?,?,?)').run('fictional-handoff', 'original-unknown-event', 'deepseek', hash('original-unknown-request'), .125, 'unknown', null, now); db.close();
  const authFile = join(stateDirectory, 'authorization.json'); await writeFile(authFile, JSON.stringify({ version: 'kdl.m024.authorization.v1', authorized: true, scope: 'kdl-team-classroom-trial', batchId: randomUUID(), issuedAt: new Date(now - 1000).toISOString(), expiresAt: new Date(now + 3600000).toISOString(), maxCalls: 5, maxDurationMs: 25000 }));
  await mkdir(join(stateDirectory, 'dispatch'));
  const configPath = join(home, 'fictional-classification.json'); await writeFile(configPath, JSON.stringify({ databasePath: budgetPath, authorizationPath, activationPath, approvalRef: 'fictional-handoff', model: 'deepseek-flash' }));
  const cert = await fictionalCertificate();
  const env = { KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_TASK_EXECUTION: 'external', KDL_TEAM_MODE: '1', KDL_ONLINE_CLASSROOMS: '1', KDL_CLASSROOM_NITRO: '1', KDL_SHARED_CLASSIFICATION: '1', KDL_DEPLOYMENT_ORIGIN: origin, KDL_DEPLOYMENT_PORT: String(port), KDL_DEPLOYMENT_STATE_DIR: stateDirectory,
    KDL_DEPLOYMENT_AUTH_FILE: authFile, KDL_DEPLOYMENT_CERT_FILE: join(cert.directory, 'server.crt'), KDL_DEPLOYMENT_KEY_FILE: join(cert.directory, 'server.key'), KDL_DEPLOYMENT_CA_FILE: join(cert.directory, 'root.crt'), KDL_SHARED_CLASSIFICATION_CONFIG: configPath,
    KDL_ASR_DURABLE: '1', KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun', KDL_ASR_API_KEY: 'SYNTHETIC_HANDOFF_ASR_KEY_0123456789', KDL_ASR_CLIENT_TOKEN: 'SYNTHETIC_HANDOFF_ASR_TOKEN_0123456789', KDL_ASR_HOTWORDS_ENABLE: '0',
    KDL_ASR_FFMPEG: process.env.KDL_ASR_FFMPEG || 'D:/ffmpeg-8.1-essentials_build/ffmpeg-8.1-essentials_build/bin/ffmpeg.exe', KDL_ASR_FFPROBE: process.env.KDL_ASR_FFPROBE || 'D:/ffmpeg-8.1-essentials_build/ffmpeg-8.1-essentials_build/bin/ffprobe.exe',
    KDL_SHARED_DEEPSEEK_KEY: 'SYNTHETIC_HANDOFF_KEY_01234567890123456789' };
  const inventory = { stateDirectory, budgetPath, authorizationPath, activationPath }, dataNamespace = 'fictional-6f-handoff';
  const maintenance = openWriterMaintenance({ inventory, dataNamespace, origin }), original = joinCollectionWriters(stateDirectory, 'fixture-original-owner'); original.stopped();
  const registry = openWriterInventory({ directory: join(home, 'inventory'), stateDirectory, dataNamespace, origin });
  registry.register({ operationId: 'register-original', participant: { id: original.id, kind: 'managed-runtime', protocol: 'collection-writer-v1' } });
  const operationId = 'handoff-' + randomUUID(); let review, proof;
  async function prepare() { review = registry.beginReview({ operationId }); proof = await maintenance.freeze({ operationId, timeoutMs: 1000 }); return { review, inventory, backendProof: proof }; }
  if (freeze) await prepare();
  t.after(() => { maintenance.close(); registry.close(); });
  return { home, stateDirectory, controlDirectory, budgetPath, inventory, dataNamespace, origin, env, certificate: cert.certificate, registry, maintenance, account, operationId, prepare,
    get stop() { return { review, inventory, backendProof: proof }; }, get proof() { return proof; }, get review() { return review; },
    async selection(extra = {}) { const target = JSON.parse(await readFile(resolve('dist-application/build-manifest.json'), 'utf8')); return { controlDirectory, operationId, expectedGeneration: 0, target, binding: { origin, stateDirectory, budgetPath }, mode: 'operator-production', ...extra }; },
    ledger() { const ledger = new DatabaseSync(budgetPath, { readOnly: true }); try { return ledger.prepare('SELECT * FROM fusion_live_calls ORDER BY event_id').all(); } finally { ledger.close(); } },
  };
}
