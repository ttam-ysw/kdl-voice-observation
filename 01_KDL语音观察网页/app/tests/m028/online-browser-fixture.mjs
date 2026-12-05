// Loopback-only integration fixture. No member tokens or local TLS keys are
// written to the public evidence directory or included in the app build.
import { execFileSync } from 'node:child_process';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createRequire } from 'node:module';
import { appRoot } from '../../scripts/files.mjs';
import { rehearsalCertificate } from '../../scripts/m023-certificate.mjs';
import { createTeamServer } from '../../backend/m025-server.mjs';
import { changeMember, openMembers } from '../../backend/m025-members.mjs';
import { asrConfiguration } from '../../config/asr.mjs';
import { openOnlineClassroomStore } from '../../backend/m028-online-store.mjs';

export const fictionalMembers = Object.freeze({
  admin: 'fictional-online-admin',
  first: 'fictional-online-observer-a',
  second: 'fictional-online-observer-b',
  late: 'fictional-online-latecomer',
});

export function browserDependencies() {
  const require = createRequire(import.meta.url);
  const moduleRoot = process.env.KDL_TEST_MODULES ||
    'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
  return {
    chromium: require(resolve(moduleRoot, 'playwright')).chromium,
    executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
  };
}

async function localCertificate() {
  if (process.env.KDL_M023_CERT_CONFIG) return rehearsalCertificate();
  if (process.platform !== 'win32') throw Error('KDL_M023_CERT_CONFIG_REQUIRED');
  const output = execFileSync(process.env.KDL_TEST_POWERSHELL || 'pwsh.exe',
    ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
    { encoding: 'utf8', windowsHide: true, timeout: 30000 });
  const { configPath } = JSON.parse(output.trim());
  return rehearsalCertificate(configPath);
}

export async function createOnlineBrowserFixture({ assets, manifest, teamOptions = {} }) {
  const directory = await mkdtemp(join(tmpdir(), 'kdl-m028-online-browser-'));
  const credentials = Object.fromEntries(Object.entries(fictionalMembers).map(([name, id]) =>
    [name, changeMember(directory, 'create', id)]));
  const members = openMembers(directory);
  const certificate = await localCertificate();
  let store = openOnlineClassroomStore({ directory, members });
  store.initializeAdmin(fictionalMembers.admin);
  let runtime;
  let forbiddenAsrCalls = 0;
  const authorization = {
    enabled: false,
    expiresAt: new Date(Date.now() - 60000).toISOString(),
    sessionCreatedAfter: Date.now(),
    remaining: () => 0,
    allow() { throw Error('FICTIONAL_ONLINE_ASR_FORBIDDEN'); },
  };
  const start = async port => createTeamServer({
    ...teamOptions, assets, manifest, certificate, members, authorization,
    configuration: asrConfiguration({}), onlineClassrooms: store, port,
    entryPath: '/fusion-live.html',
    dependencies: {
      async transcribe() { forbiddenAsrCalls++; throw Error('FICTIONAL_ONLINE_ASR_FORBIDDEN'); },
    },
  });
  try {
    runtime = await start(0);
  } catch (error) {
    store.close();
    throw error;
  }
  return {
    get origin() { return runtime.origin; },
    get store() { return store; },
    get forbiddenAsrCalls() { return forbiddenAsrCalls; },
    credentials,
    async restartServer() {
      const port = runtime.server.address().port;
      await runtime.stop();
      store.close();
      store = openOnlineClassroomStore({ directory, members });
      runtime = await start(port);
    },
    async close() {
      try { await runtime?.stop(); } finally { store.close(); }
    },
  };
}
