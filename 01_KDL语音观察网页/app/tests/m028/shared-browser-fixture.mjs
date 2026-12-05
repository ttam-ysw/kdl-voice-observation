// Isolated loopback fixture: fictional accounts, real HTTPS gateway and SQLite,
// and no paid providers. Private keys and cookies stay outside public evidence.
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { appRoot } from '../../scripts/files.mjs';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';
import { createTeamServer } from '../../backend/m025-server.mjs';
import { changeMember, openMembers } from '../../backend/m025-members.mjs';
import { asrConfiguration } from '../../config/asr.mjs';
import { openOnlineClassroomStore } from '../../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../../backend/m028-shared-store.mjs';

export { browserDependencies } from './online-browser-fixture.mjs';
export const sharedMembers = Object.freeze({
  admin: 'fictional-shared-admin', first: 'fictional-shared-observer-a',
  second: 'fictional-shared-observer-b', outsider: 'fictional-shared-outsider',
});

async function localCertificate() {
  if (process.env.KDL_M023_CERT_CONFIG) return rehearsalCertificate();
  if (process.platform !== 'win32') throw Error('KDL_M023_CERT_CONFIG_REQUIRED');
  const output = execFileSync(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe',
    ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  return rehearsalCertificate(JSON.parse(output.trim()).configPath);
}

export async function createSharedBrowserFixture({ assets, manifest }) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-m028-shared-browser-'));
  const credentials = Object.fromEntries(Object.entries(sharedMembers).map(([name, id]) =>
    [name, changeMember(directory, 'create', id)]));
  const members = openMembers(directory), certificate = await localCertificate();
  let store = openOnlineClassroomStore({ directory, members });
  store.initializeAdmin(sharedMembers.admin);
  let materials = openSharedMaterialStore({ directory, onlineClassrooms: store });
  let runtime, forbiddenAsrCalls = 0;
  const authorization = { enabled: false, expiresAt: new Date(Date.now() - 60000).toISOString(),
    sessionCreatedAfter: Date.now(), remaining: () => 0,
    allow() { throw Error('FICTIONAL_SHARED_ASR_FORBIDDEN'); } };
  const start = port => createTeamServer({ assets, manifest, certificate, members, authorization,
    configuration: asrConfiguration({}), onlineClassrooms: store, onlineMaterials: materials,
    port, entryPath: '/fusion-live.html', dependencies: {
      async transcribe() { forbiddenAsrCalls++; throw Error('FICTIONAL_SHARED_ASR_FORBIDDEN'); },
    } });
  try { runtime = await start(0); }
  catch (error) { materials.close(); store.close(); throw error; }
  return {
    get origin() { return runtime.origin; }, get store() { return store; },
    get materials() { return materials; }, get forbiddenAsrCalls() { return forbiddenAsrCalls; },
    credentials,
    async restartServer({ newPort = false } = {}) {
      const port = newPort ? 0 : runtime.server.address().port;
      await runtime.stop(); materials.close(); store.close();
      store = openOnlineClassroomStore({ directory, members });
      materials = openSharedMaterialStore({ directory, onlineClassrooms: store });
      runtime = await start(port);
    },
    async close() { try { await runtime?.stop(); } finally { materials.close(); store.close(); } },
  };
}
