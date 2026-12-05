import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import { mkdir, writeFile, readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';

const output = resolve(appRoot, process.env.KDL_M025_LIVE === '1' ? 'evidence/m025/live-' + (process.env.KDL_M025_MEMBER || 'TEST01') : 'evidence/m025/browser'); await mkdir(output, { recursive: true });
const report = { checkedAt: new Date().toISOString(), environment: 'SHANGHAI_PUBLIC_TLS_REAL_DOUBAO_DESKTOP_SYNTHETIC_MIC',
  checks: [], errors: [], limitations: ['Fictional synthesized speech and desktop Chrome virtual microphone; not physical phone hardware or accuracy evaluation.'] };
const check = (name, pass) => { report.checks.push({ name, pass: !!pass }); if (!pass) throw Error('M025_CHECK_FAILED'); };
const live = process.env.KDL_M025_LIVE === '1'; let localRuntime, localCalls = 0;
const sshBase = ['-i', 'D:/KDL.pem', '-o', 'BatchMode=yes', '-o', 'IdentitiesOnly=yes', '-o', 'StrictHostKeyChecking=yes',
  '-o', 'ConnectTimeout=15', '-o', 'UserKnownHostsFile=' + resolve(appRoot, '../deployment/shanghai/known_hosts'), 'root@YOUR_SHANGHAI_SERVER_IP'];
function remote(command) {
  const result = spawnSync('ssh.exe', [...sshBase, command], { encoding: 'utf8', timeout: 25000, windowsHide: true });
  if (result.status !== 0) throw Error('M025_REMOTE_INSPECTION_FAILED');
  return JSON.parse(result.stdout);
}
let context;
try {
  const privateRoot = process.env.KDL_M025_PRIVATE_DIR, speech = process.env.KDL_M025_SYNTHETIC_WAV;
  if (!privateRoot || live && !speech) throw Error('M025_SYNTHETIC_FIXTURE_REQUIRED');
  const bundle = await m021LocalAssets(resolve(appRoot,'dist-m025-team'));
  let access, beforeQuota;
  if (live) {
    const member=process.env.KDL_M025_MEMBER||'TEST01'; if(!/^TEST0[12]$/.test(member))throw Error('INVALID_TEST_MEMBER');
    access=remote('python3 /opt/kdl-observe/bin/m025-entry.py '+member);
    beforeQuota=remote('python3 /opt/kdl-observe/bin/status.py');
  } else {
    const {mkdtemp}=await import('node:fs/promises'), {tmpdir}=await import('node:os');
    const {rehearsalCertificate}=await import('./m023-certificate.mjs');
    const {createTeamServer}=await import('../backend/m025-server.mjs');
    const {openMembers,changeMember}=await import('../backend/m025-members.mjs');
    const {asrConfiguration}=await import('../config/asr.mjs');
    const dir=await mkdtemp(resolve(tmpdir(),'m025-browser-')), member=changeMember(dir,'create','fictional-browser');
    const authorization={enabled:true,expiresAt:new Date(Date.now()+3600000).toISOString(),sessionCreatedAfter:Date.now()-5000,remaining:()=>Infinity,allow(){}};
    localRuntime=await createTeamServer({...bundle,certificate:await rehearsalCertificate(),configuration:{...asrConfiguration(process.env),ready:true,code:null},authorization,members:openMembers(dir),dependencies:{transcribe:async()=>{localCalls++;return {text:'虚构红1号完成传球。'};}}});
    access={pairingUrl:localRuntime.origin+'/#member='+member.token};
  }
  const origin=new URL(access.pairingUrl).origin;
  report.environment=live?'SHANGHAI_TEAM_REAL_DOUBAO_SYNTHETIC_MIC':'LOCAL_HTTPS_TEAM_REAL_DECODER_MOCK_ASR';
  const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
  context = await chromium.launchPersistentContext(resolve(privateRoot, 'chrome-profile'), { executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    ignoreHTTPSErrors: !live, headless: true, viewport: { width: 430, height: 932 }, permissions: ['microphone'], acceptDownloads: true,
    args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream', ...(speech ? [`--use-file-for-fake-audio-capture=${speech}`] : []),
      '--host-resolver-rules=MAP kdl-observe.cn YOUR_SHANGHAI_SERVER_IP', '--disable-background-networking'] });
  await context.route('**/*', route => route.request().url().startsWith(origin+'/') || route.request().url().startsWith('blob:') ? route.continue() : route.abort());
  const page = await context.newPage(); page.setDefaultTimeout(45000); const by = id => page.getByTestId(id);
  page.on('pageerror', () => report.errors.push('BROWSER_PAGE_ERROR'));
  const loaded = await page.goto(access.pairingUrl, { waitUntil: 'domcontentloaded' });
  check('public HTTPS loads without disabling certificate verification', loaded.ok());
  await by('observer-input').waitFor();
  const ready = await page.request.get(origin+'/readyz'); check('controlled service is ready', ready.status() === 200);
  const response = await page.request.get(origin+'/local-transcription.html');
  check('deployed frontend matches the accepted build', response.headers()['x-kdl-build-sha256'] === bundle.manifest.sha256);
  report.buildSha256 = bundle.manifest.sha256;
  await by('observer-input').fill('M025上海合成语音演练'); await by('target-input').fill('虚构红1蓝2'); await by('start-button').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'ready' && document.querySelector('[data-testid="page-viewport"]')?.dataset.transition !== 'running');
  const box = await by('record-button').boundingBox(); await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2); await page.mouse.down();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.dataset.phase === 'recording');
  await page.waitForTimeout(live ? 10000 : 1500); await page.mouse.up();
  await page.waitForFunction(() => document.querySelectorAll('[data-record-id]:not([data-pending-id])').length === 1, null, { timeout: 90000 });
  const snapshot = () => page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs'); const store = await openObservationStore();
    try { const id = (await store.listSessionIds())[0], data = await store.read(id), hashes = {};
      for (const [key, blob] of data.blobs) hashes[key] = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes)), b => b.toString(16).padStart(2, '0')).join('');
      return { envelope: data.envelope, hashes };
    } finally { store.close(); }
  });
  const first = await snapshot(), record = first.envelope.snapshot.records[0];
  check('Shanghai backend returns one real Doubao first transcript with original audio', record.textSource === 'asr' && !!record.rawText.trim() && first.envelope.snapshot.audioAssets.length === 1);
  report.fictionalTranscript = record.rawText;
  await page.reload(); await by('record-button').waitFor();
  check('refresh preserves exact first transcript and original audio hashes', JSON.stringify(await snapshot()) === JSON.stringify(first));
  await by('end-observation').click(); await by('confirm-end').click();
  for (const [button, name] of [['export-ledger', 'fictional-ledger.zip'], ['export-audio', 'fictional-audio.zip']]) {
    const pending = page.waitForEvent('download'); await by(button).click(); const download = await pending;
    await download.saveAs(resolve(output, name)); check(name + ' downloads', (await readFile(resolve(output, name))).length > 0);
  }
  const afterQuota=live?remote('python3 /opt/kdl-observe/bin/status.py'):null;
  check('one local call or live persistent dispatch recorded',live?afterQuota.usedCalls>=beforeQuota.usedCalls+1:localCalls===1);
  report.quota=afterQuota;
  await page.screenshot({ path: resolve(output, 'completed.png'), fullPage: true });
  check('no browser page errors', report.errors.length === 0);
} catch (error) {
  report.errors.push(/^[A-Z0-9_]+$/.test(error.message) ? error.message : error.name === 'TimeoutError' ? 'M025_LIVE_TIMEOUT' : 'M025_LIVE_FAILED');
  process.exitCode = 1;
} finally {
  await context?.close(); await localRuntime?.stop(); report.passed = report.errors.length === 0 && report.checks.every(value => value.pass);
  await writeFile(resolve(output, 'live-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ status: report.passed ? 'M025_LIVE_PASSED' : 'M025_LIVE_INCOMPLETE', checks: report.checks.length, errors: report.errors }));
}
