// Integration fixture only. The classifier below is deterministic test data,
// not DeepSeek, and cannot make network calls. Browser audio is synthetic.
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { appRoot } from '../../scripts/files.mjs';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';
import { createTeamServer } from '../../backend/m025-server.mjs';
import { changeMember, openMembers } from '../../backend/m025-members.mjs';
import { asrConfiguration } from '../../config/asr.mjs';
import { openOnlineClassroomStore } from '../../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../../backend/m028-shared-store.mjs';
import { openEvidenceStore } from '../../backend/m028-evidence-store.mjs';

export { browserDependencies } from './online-browser-fixture.mjs';
export const evidenceMembers = Object.freeze({ admin: 'fictional-evidence-admin',
  author: 'fictional-evidence-author', reader: 'fictional-evidence-reader' });
export const fictionalEvidenceText = '2号同学丢球后立刻回追，1号同学🙂提醒队友向后补位。';

async function localCertificate() {
  if (process.env.KDL_M023_CERT_CONFIG) return rehearsalCertificate();
  if (process.platform !== 'win32') throw Error('KDL_M023_CERT_CONFIG_REQUIRED');
  const result = execFileSync(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe',
    ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  return rehearsalCertificate(JSON.parse(result.trim()).configPath);
}

export async function createEvidenceBrowserFixture({ assets, manifest, classifierMode = 'deterministic' }) {
  if (!['deterministic', 'disabled'].includes(classifierMode)) throw Error('FICTIONAL_CLASSIFIER_MODE_INVALID');
  const directory = await mkdtemp(join(tmpdir(), 'kdl-m028-evidence-browser-'));
  const credentials = Object.fromEntries(Object.entries(evidenceMembers).map(([name, id]) => [name, changeMember(directory, 'create', id)]));
  const members = openMembers(directory), certificate = await localCertificate();
  let store = openOnlineClassroomStore({ directory, members }); store.initializeAdmin(evidenceMembers.admin);
  let materials = openSharedMaterialStore({ directory, onlineClassrooms: store });
  const classifierCalls = [];
  let holdNext = false, held = null, forbiddenAsrCalls = 0;
  const model = { provider: 'deepseek', requestedModel: 'fixture-no-network', actualModel: 'fixture-deterministic-not-real', promptVersion: 'fixture-only' };
  const classifier = classifierMode === 'disabled' ? undefined : {
    available: true, metadata: model,
    async classify(input) {
      const { material, classroom, source, jobId } = input;
      classifierCalls.push({ jobId, materialId: material.id, version: source.version, sha256: source.sha256 });
      if (holdNext) {
        holdNext = false;
        await new Promise(resolveResult => { held = { jobId, release: resolveResult }; });
        held = null;
      }
      const text = [...source.text], end = source.text.includes('，') ? [...source.text.slice(0, source.text.indexOf('，'))].length : text.length;
      return { model, units: [{ id: 'evidence-' + randomUUID(),
        subjectIds: [classroom.students.find(student => student.number === '2').id], indicatorIds: [classroom.indicatorIds[0]],
        sourceType: 'observer_description', source_refs: [{ record_id: material.id, raw_revision: source.version,
          start: 0, end, quote: text.slice(0, end).join(''), text_sha256: source.sha256, offset_unit: 'unicode_code_points' }],
        audio: null, status: 'candidate' }] };
    },
  };
  let evidence = openEvidenceStore({ directory, onlineClassrooms: store, onlineMaterials: materials, ...(classifier ? { classifier } : {}) });
  let runtime;
  const authorization = { enabled: false, expiresAt: new Date(Date.now() - 60000).toISOString(),
    sessionCreatedAfter: Date.now(), remaining: () => 0, allow() { throw Error('FICTIONAL_EVIDENCE_ASR_FORBIDDEN'); } };
  const start = port => createTeamServer({ assets, manifest, certificate, members, authorization,
    configuration: asrConfiguration({}), onlineClassrooms: store, onlineMaterials: materials, onlineEvidence: evidence,
    port, entryPath: '/fusion-live.html', dependencies: {
      async transcribe() { forbiddenAsrCalls++; throw Error('FICTIONAL_EVIDENCE_ASR_FORBIDDEN'); },
    } });
  try { runtime = await start(0); }
  catch (error) { evidence.close(); materials.close(); store.close(); throw error; }
  return {
    get origin() { return runtime.origin; }, get store() { return store; }, get materials() { return materials; }, get evidence() { return evidence; },
    get forbiddenAsrCalls() { return forbiddenAsrCalls; }, get classifierCalls() { return structuredClone(classifierCalls); },
    get heldClassification() { return held?.jobId ?? null; }, credentials,
    holdNextClassification() { if (holdNext || held) throw Error('FICTIONAL_CLASSIFIER_ALREADY_HELD'); holdNext = true; },
    releaseClassification() { held?.release(); },
    async restartServer() {
      held?.release(); await evidence.idle(); await runtime.stop(); evidence.close(); materials.close(); store.close();
      store = openOnlineClassroomStore({ directory, members }); materials = openSharedMaterialStore({ directory, onlineClassrooms: store });
      evidence = openEvidenceStore({ directory, onlineClassrooms: store, onlineMaterials: materials, ...(classifier ? { classifier } : {}) });
      runtime = await start(0);
    },
    async close() {
      held?.release(); await evidence.idle();
      try { await runtime?.stop(); } finally { evidence.close(); materials.close(); store.close(); }
    },
  };
}
