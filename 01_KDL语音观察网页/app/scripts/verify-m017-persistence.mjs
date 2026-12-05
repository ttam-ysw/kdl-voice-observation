import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile, readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { appRoot } from './files.mjs';
import { buildM017Local, m017LocalAssets } from './m017-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import validateLedger13 from '../data/generated/ledger-snapshot.mjs';
import { validateLedgerInvariants as validateLedgerInvariants13 } from '../data/generated/invariants.mjs';
import { checkAudioPackage } from '../data/audio-export.mjs';
import { checkLedger14 } from '../data/delivery-contract-v14.mjs';

const require = createRequire(import.meta.url);
const moduleRoot = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = require(resolve(moduleRoot, 'playwright'));
const execFileAsync = promisify(execFile);
const output = resolve(appRoot, process.env.KDL_M017_EVIDENCE || 'evidence/m017-real');
await mkdir(output, { recursive: true });

const manifest = await buildM017Local(), bundled = await m017LocalAssets();
bundled.assets.set('/m017-fixture.mjs', { bytes: await readFile(resolve(appRoot, 'tests/helpers/m017-browser-fixture.mjs')), type: 'text/javascript; charset=utf-8' });
const runtime = createM014Server({ port: 0, ...bundled, authorization: openM014Authorization(), configuration: asrConfiguration({}) });
await new Promise(done => runtime.server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${runtime.server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'kdl-m017-fictional-'));
const report = {
  checkedAt: new Date().toISOString(), environment: 'DESKTOP_BROWSER', browserKind: 'persistent desktop Chrome with real IndexedDB',
  simulated: false, buildSha256: manifest.sha256, files: manifest.files, checks: [], browserErrors: [], externalRequests: [], downloads: [],
  harnessNotes: [],
  limitations: [
    'Only fictitious classroom text and locally generated synthetic WAV bytes are used.',
    'Desktop Chrome evidence only; not iPhone, Android, deployment, storage eviction, cleared site data or power loss.',
    'M017 exports audio ZIP; two-file confirmation and cleanup remain unavailable.',
    'Browser handoff proves a download was triggered; it does not prove the user opened or permanently retained the file.',
    'No physical microphone, external network request, backend transcription or paid ASR request is used.',
  ],
};
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const check = (name, pass, detail = '') => {
  report.checks.push({ name, pass: Boolean(pass), detail });
  if (!pass) throw new Error(name);
};
const by = (page, id) => page.getByTestId(id);
const waitPhase = (page, expected) => page.waitForFunction(value => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === value, expected);
let context = null, page = null;
const browserPath = process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';

async function launch() {
  context = await chromium.launchPersistentContext(profile, { executablePath: browserPath, headless: true,
    viewport: { width: 1000, height: 850 }, reducedMotion: 'reduce', serviceWorkers: 'block', acceptDownloads: true });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith('blob:') || new URL(url).origin === origin) return route.continue();
    report.externalRequests.push(url); return route.abort();
  });
}

async function open() {
  const opened = context.pages()[0] ?? await context.newPage(); opened.setDefaultTimeout(15000);
  opened.on('pageerror', error => report.browserErrors.push(error.message));
  await opened.goto(origin); await opened.waitForFunction(() => {
    const value = document.querySelector('[data-testid="page-viewport"]')?.dataset.phase;
    return value && value !== 'recovering';
  });
  return opened;
}

async function reacquireAfterDownloadIfNeeded() {
  try { await page.evaluate(() => document.readyState); return; }
  catch (error) {
    report.harnessNotes.push(`Windows headless Chrome closed the restarted download target after writing the artifact: ${error.message.split('\n')[0]}`);
  }
  try {
    page = await open();
  } catch {
    if (context) await context.close().catch(() => {});
    context = null;
    await launch();
    page = await open();
  }
  await waitPhase(page, 'ended');
  await page.waitForFunction(() => document.querySelector('[data-testid="export-page"]')?.dataset.state === 'recovered');
}

async function dotNetEntries(file) {
  const helper = resolve(appRoot, 'scripts', 'inspect-m016-zip.ps1');
  const { stdout } = await execFileAsync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', helper, '-ArchivePath', file], { encoding: 'utf8' });
  return JSON.parse(stdout.trim()).Entries;
}

async function readBrowserArtifact(path, previousTempNames, expectedByteLength, expectedSha256, timeoutMs = 5000) {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    const candidates = [path, ...(await readdir(tmpdir()))
      .filter(name => !previousTempNames.has(name) && name.endsWith('.tmp'))
      .map(name => resolve(tmpdir(), name))];
    for (const candidate of candidates) {
      try {
        const bytes = await readFile(candidate);
        if ((!expectedByteLength || bytes.byteLength === expectedByteLength)
          && (!expectedSha256 || sha256(bytes) === expectedSha256)) return { path: candidate, bytes };
      } catch (error) { if (error.code !== 'ENOENT') throw error; }
    }
    await new Promise(done => setTimeout(done, 50));
  }
  throw new Error(`BROWSER_DOWNLOAD_NOT_FOUND: ${path}`);
}

async function downloadFile(target, evidenceName, { action = 'export-audio', direct = false, expectedByteLength = null, expectedSha256 = null } = {}) {
  const previousTempNames = new Set(direct ? await readdir(tmpdir()) : []);
  const pending = target.waitForEvent('download');
  await by(target, action).click();
  const download = await pending;
  const path = resolve(output, evidenceName);
  let bytes, browserArtifactPath = null;
  if (!direct) await download.saveAs(path);
  await target.waitForFunction(id => ['handed-off', 'recovered'].includes(document.querySelector(id)?.dataset.state), action === 'export-audio' ? '[data-testid="export-audio-card"]' : '[data-testid="export-page"]');
  if (direct) {
    // On Windows, Playwright 1.55 can mark the restarted persistent context's
    // completed Artifact channel as closed even though Chrome wrote its bytes.
    // Read that exact browser-owned artifact path, then retain a named evidence copy.
    const playwrightArtifactPath = download._artifact?._initializer?.absolutePath;
    if (!playwrightArtifactPath) throw new Error('PLAYWRIGHT_DOWNLOAD_ARTIFACT_PATH_MISSING');
    ({ path: browserArtifactPath, bytes } = await readBrowserArtifact(playwrightArtifactPath, previousTempNames,
      expectedByteLength, expectedSha256));
    await writeFile(path, bytes);
  } else bytes = await readFile(path);
  report.downloads.push({ evidenceName, directBrowserArtifactRead: direct, path, browserArtifactPath,
    suggestedFilename: download.suggestedFilename(), byteLength: bytes.byteLength, sha256: sha256(bytes) });
  return { path, bytes, suggestedFilename: download.suggestedFilename() };
}

async function metadata(target, id) {
  return target.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const store = await openObservationStore();
    try {
      const view = await store.read(id), hashes = {};
      for (const [key, row] of view.blobs) hashes[key] = [...new Uint8Array(await crypto.subtle.digest('SHA-256', row.bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
      return { envelope: view.envelope, hashes };
    } finally { store.close(); }
  }, id);
}

async function verifyPair(file, ledgerFile) {
  const entries = inspectStoredZip(new Uint8Array(file.bytes)), le = inspectStoredZip(new Uint8Array(ledgerFile.bytes));
  const index = JSON.parse(new TextDecoder().decode(entries[0].bytes)), ledger = JSON.parse(new TextDecoder().decode(le[1].bytes));
  await checkAudioPackage(index, { ledger, textBytes: le[0].bytes, jsonBytes: le[1].bytes }, entries);
  check(file.path + ': schema, identity, member set, CRC, cross hashes', true);
  const independent = await dotNetEntries(file.path);
  check(file.path + ': independent .NET unzip returns exact members and bytes', independent.length === entries.length && independent.every((entry, i) => entry.Name === entries[i].name && Buffer.from(entry.Bytes, 'base64').equals(Buffer.from(entries[i].bytes))));
  return { entries, index, ledger };
}

async function mountNamed(target, name, id, mode = '') {
  await target.evaluate(async ({ name, id, mode }) => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const { createAudioExportService } = await import('/data/audio-export.mjs');
    const { createM017ExportPage } = await import('/m017-export-page.js');
    const { sessionSummary } = await import('/local-session-service.js');
    const store = await openObservationStore({ name });
    const audio = createAudioExportService(store), ledger = createLedgerExportService(store);
    let first = true;
    const options = { session: sessionSummary((await store.readEnvelope(id)).snapshot), ledgerExports: ledger, audioExports: audio };
    if (mode === 'download-failure') options.deliver = () => { throw new Error('FICTITIOUS_DOWNLOAD_REJECTED'); };
    if (mode === 'handoff-unknown') options.audioExports = { ...audio, async markHandedOff(...args) { const result = await audio.markHandedOff(...args); if (first) { first = false; throw Object.assign(new Error('FICTITIOUS_UNKNOWN_COMMIT'), { code: 'STORAGE_TRANSACTION_ABORTED' }); } return result; } };
    const surface = createM017ExportPage(options);
    document.querySelector('[data-testid="page-viewport"]').replaceChildren(surface.element);
    window.addEventListener('pagehide', () => { surface.destroy(); store.close(); }, { once: true });
  }, { name, id, mode });
  await by(target, 'export-continue').click();
}

try {
  await launch(); page = await open(); report.userAgent = await page.evaluate(() => navigator.userAgent);
  await by(page, 'observer-input').fill('虚构观察员'); await by(page, 'target-input').fill('虚构蓝3'); await by(page, 'start-button').click();
  await waitPhase(page, 'observing');
  const seeded = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const { seedClass } = await import('/m017-fixture.mjs');
    const store = await openObservationStore();
    try { const id = (await store.listSessionIds())[0]; return { id, snapshot: await seedClass(createObservationService(store, { schemaVersion: '1.4' }), id, '1.4', false) }; }
    finally { store.close(); }
  });
  const before = await metadata(page, seeded.id);
  await page.reload(); await waitPhase(page, 'ended'); await by(page, 'export-continue').click();
  check('audio locked before ledger handoff', await by(page, 'export-audio').isDisabled());
  const ledgerFile = await downloadFile(page, 'ledger-first.zip', { action: 'export-ledger' });
  check('same-batch second stage enabled after real ledger download', await by(page, 'export-audio').isEnabled());
  const beforeAudio = await metadata(page, seeded.id);
  // At the actual browser download event, verify that bytes are already durable.
  const pending = page.waitForEvent('download'); await by(page, 'export-audio').click(); const dl = await pending;
  const atHandoff = await metadata(page, seeded.id);
  check('index and full archive already persisted when browser receives download', Boolean(atHandoff.envelope.audioExport.index && atHandoff.hashes[atHandoff.envelope.audioExport.archive.key]));
  const firstPath = resolve(output, 'audio-first.zip'); await dl.saveAs(firstPath);
  const first = { path: firstPath, bytes: await readFile(firstPath), suggestedFilename: dl.suggestedFilename() };
  report.downloads.push({ evidenceName: 'audio-first.zip', suggestedFilename: first.suggestedFilename, byteLength: first.bytes.length, sha256: sha256(first.bytes) });
  await page.waitForFunction(() => document.querySelector('[data-testid="export-audio-card"]').dataset.state === 'handed-off');
  const pair = await verifyPair(first, ledgerFile);
  check('filename matches same ledger batch', first.suggestedFilename === `KDL-${pair.ledger.exportManifest.exportSetId}-原音.zip`);
  check('revoked, unplayable and confirmed-no-audio all represented', pair.index.items[0].revoked && pair.index.items[0].inclusion === 'included'
    && pair.index.items[2].inclusion === 'included_unplayable' && pair.index.items[3].inclusion === 'missing_by_confirmed_exception' && pair.index.packageComplete);
  for (const asset of seeded.snapshot.audioAssets) {
    const entry = pair.entries.find(e => e.name === `${asset.recordId}.${asset.fileExtension}`);
    check('original bytes preserved: ' + asset.audioId, entry.bytes.length === asset.byteLength && sha256(entry.bytes) === before.hashes[asset.storageKey]);
  }
  await by(page, 'export-audio').scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(output, '01-audio-handed-off.png') });
  const after = await metadata(page, seeded.id);
  check('all original stored rows unchanged', Object.entries(before.hashes).every(([k, h]) => after.hashes[k] === h));
  check('source snapshot and frozen ledger unchanged', JSON.stringify(after.envelope.snapshot) === JSON.stringify(before.envelope.snapshot)
    && JSON.stringify(after.envelope.ledgerExport) === JSON.stringify(beforeAudio.envelope.ledgerExport));
  check('confirmation remains null and no cleanup action', after.envelope.audioExport.history[0].userConfirmedAt === null && await page.locator('[data-testid="confirm-export"], [data-testid="delete-audio"]').count() === 0);
  await page.reload(); await waitPhase(page, 'ended'); await by(page, 'export-continue').click();
  check('refresh restores audio state', (await by(page, 'export-audio-detail').innerText()).includes('已恢复上次原音导出状态'));
  await context.setOffline(true); const offline = await downloadFile(page, 'audio-offline.zip'); await context.setOffline(false);
  check('offline retry exact bytes and filename', offline.bytes.equals(first.bytes) && offline.suggestedFilename === first.suggestedFilename);
  const afterRetry = await metadata(page, seeded.id); check('repeat delivery does not add success history', afterRetry.envelope.receipts.length === after.envelope.receipts.length);


  // Separate real IndexedDB databases test format compatibility and races.
  const extended = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const { createAudioExportService } = await import('/data/audio-export.mjs');
    const { seedClass } = await import('/m017-fixture.mjs');
    const name = `m017-concurrency-${crypto.randomUUID()}`, id = 'synthetic13';
    const left = await openObservationStore({ name }), right = await openObservationStore({ name });
    try {
      await seedClass(createObservationService(left), id, '1.3');
      const ledger = createLedgerExportService(left); const l = await ledger.prepare(id, 'ledger'); await ledger.markHandedOff(id, 'ledger');
      const audio = createAudioExportService(left), other = createAudioExportService(right);
      const pair = await Promise.all([audio.prepare(id, 'left'), other.prepare(id, 'right')]);
      const winner = pair.find(r => !r.conflict), loser = pair.find(r => r.conflict);
      const fail = await audio.markFailure(id, winner.operationId), retry = await audio.prepare(id, winner.operationId);
      await Promise.all([audio.markHandedOff(id, winner.operationId), other.markHandedOff(id, winner.operationId)]);
      const view = await left.read(id);
      return { name, id, conflict: Boolean(loser), packageComplete: winner.index.packageComplete, protocol: winner.index.protocolVersion,
        failed: fail.phase, sameRetry: retry.archiveBytes.every((b, i) => b === winner.archiveBytes[i]),
        freezeCount: view.envelope.receipts.filter(r => r.operationId.startsWith('m017-freeze-')).length,
        handedCount: view.envelope.receipts.filter(r => r.operationId.startsWith('m017-handoff-')).length,
        index: winner.index, audio: Array.from(winner.archiveBytes), ledger: Array.from(l.archiveBytes),
        fixtureEnvelope: view.envelope, fixtureRows: [...view.blobs.values()].map(row => ({ ...row, bytes: Array.from(row.bytes) })) };
    } finally { left.close(); right.close(); }
  });
  check('two connections race produces one freeze and one handoff', extended.conflict && extended.freezeCount === 1 && extended.handedCount === 1);
  check('1.3 compatibility and explicit download failure retry', extended.protocol === 'M006-1' && extended.packageComplete && extended.failed === 'failed' && extended.sameRetry);
  const compatAudio = { path: resolve(output, 'audio-13.zip'), bytes: Buffer.from(extended.audio) }, compatLedger = { bytes: Buffer.from(extended.ledger) };
  await writeFile(compatAudio.path, compatAudio.bytes); await verifyPair(compatAudio, compatLedger);
  await mountNamed(page, extended.name, extended.id);
  const compatibleDownload = await downloadFile(page, 'audio-13-browser.zip');
  check('1.3 shared official UI really downloads frozen bytes', compatibleDownload.bytes.equals(compatAudio.bytes));

  // Populate a NEW isolated database with a synthetic source whose expected row
  // never existed there. No existing classroom/audio is deleted or mutated.
  const incomplete = await page.evaluate(async fixture => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createAudioExportService } = await import('/data/audio-export.mjs');
    const name = `m017-missing-${crypto.randomUUID()}`, id = fixture.envelope.sessionId;
    const store = await openObservationStore({ name }); store.close();
    const envelope = structuredClone(fixture.envelope); delete envelope.audioExport;
    envelope.receipts = envelope.receipts.filter(r => !r.operationId.startsWith('m017-'));
    const missingKey = envelope.snapshot.audioAssets[0].storageKey;
    const db = await new Promise((resolve, reject) => { const req = indexedDB.open(name); req.onsuccess = () => resolve(req.result); req.onerror = reject; });
    await new Promise((resolve, reject) => {
      const tx = db.transaction(['sessions', 'bytes'], 'readwrite'); tx.oncomplete = resolve; tx.onabort = reject;
      tx.objectStore('sessions').add(envelope);
      for (const row of fixture.rows.filter(r => r.key !== missingKey && !r.key.endsWith('/audio-index') && !r.key.endsWith('/audio-zip'))) tx.objectStore('bytes').add({ ...row, bytes: new Uint8Array(row.bytes) });
    }); db.close();
    const opened = await openObservationStore({ name });
    try {
      const result = await createAudioExportService(opened).prepare(id, 'incomplete');
      return { name, id, complete: result.packageComplete, missing: result.missingCount, index: result.index,
        bytes: Array.from(result.archiveBytes), unchanged: JSON.stringify((await opened.readEnvelope(id)).snapshot) === JSON.stringify(envelope.snapshot) };
    } finally { opened.close(); }
  }, { envelope: extended.fixtureEnvelope, rows: extended.fixtureRows });
  check('real IndexedDB absent expected row produces explicit incomplete package without altering source', !incomplete.complete && incomplete.missing === 1 && incomplete.unchanged && incomplete.index.items[0].inclusion === 'unavailable_expected');
  const incompleteFile = { path: resolve(output, 'audio-incomplete.zip'), bytes: Buffer.from(incomplete.bytes) };
  await writeFile(incompleteFile.path, incompleteFile.bytes); await verifyPair(incompleteFile, compatLedger);
  await mountNamed(page, incomplete.name, incomplete.id, 'download-failure');
  await by(page, 'export-audio').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="export-audio-card"]').dataset.state === 'failed');
  check('real UI reports failed download without claiming handoff', (await by(page, 'export-audio-error').innerText()).includes('原记录和原音未改变'));
  await mountNamed(page, incomplete.name, incomplete.id, 'handoff-unknown');
  const unknownDownload = page.waitForEvent('download'); await by(page, 'export-audio').click();
  const unknownArtifact = await unknownDownload; await unknownArtifact.saveAs(resolve(output, 'audio-incomplete-unknown.zip'));
  await page.waitForFunction(() => document.querySelector('[data-testid="export-audio-card"]').dataset.state === 'unknown');
  check('unknown handoff stays unknown until original operation query', await by(page, 'query-audio-operation').isVisible() && await by(page, 'export-audio').isDisabled());
  await by(page, 'query-audio-operation').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="export-audio-card"]').dataset.state === 'handed-off');
  check('original-operation query recovers incomplete handoff honestly', (await by(page, 'export-audio-status').innerText()).includes('但有缺失') && (await by(page, 'export-audio-detail').innerText()).includes('缺失 1 项'));
  await mountNamed(page, incomplete.name, incomplete.id);
  const incompleteDownload = await downloadFile(page, 'audio-incomplete-browser.zip');
  check('incomplete UI really downloads same frozen bytes', incompleteDownload.bytes.equals(incompleteFile.bytes));
  await by(page, 'export-audio-status').scrollIntoViewIfNeeded(); await page.screenshot({ path: resolve(output, '02-incomplete-handoff.png') });

  const tabFixture = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const name = `m017-tabs-${crypto.randomUUID()}`, id = 'tabs', store = await openObservationStore({ name });
    try {
      const data = createObservationService(store); await data.create(id, { observer: '虚构', observationTarget: '虚构1' }, 'create');
      await data.execute(id, { type: 'start', operationId: 'start' }); await data.execute(id, { type: 'end', operationId: 'end' });
      const ledger = createLedgerExportService(store); await ledger.prepare(id, 'ledger'); await ledger.markHandedOff(id, 'ledger'); return { name, id };
    } finally { store.close(); }
  });
  const tab = await context.newPage(); tab.on('pageerror', e => report.browserErrors.push(e.message)); await tab.goto(origin); await waitPhase(tab, 'ended'); await by(tab, 'export-continue').waitFor();
  await mountNamed(page, tabFixture.name, tabFixture.id); await mountNamed(tab, tabFixture.name, tabFixture.id);
  check('both tabs start on the new batch before audio preparation', await by(page,'export-audio-card').getAttribute('data-state')==='ready' && await by(tab,'export-audio-card').getAttribute('data-state')==='ready');
  const tabDownloads = []; page.on('download', d => tabDownloads.push(d)); tab.on('download', d => tabDownloads.push(d));
  await Promise.all([by(page, 'export-audio').click(), by(tab, 'export-audio').click()]);
  await Promise.all([page, tab].map(p => p.waitForFunction(() => ['conflict', 'handed-off'].includes(document.querySelector('[data-testid="export-audio-card"]').dataset.state))));
  const tabStates = await Promise.all([page, tab].map(p => by(p, 'export-audio-card').getAttribute('data-state')));
  for (let i=0; i<20 && !tabDownloads.length; i++) await new Promise(done=>setTimeout(done,50));
  check('two real tabs produce one handoff, one explicit conflict and one download', tabStates.includes('conflict') && tabStates.includes('handed-off') && tabDownloads.length === 1, {tabStates, downloads:tabDownloads.length});
  const stale = tabStates[0] === 'conflict' ? page : tab;
  await by(stale, 'load-latest-audio').click();
  await stale.waitForFunction(()=>document.querySelector('[data-testid="export-audio-card"]').dataset.state==='handed-off');
  check('stale tab explicitly recovers winner batch', await by(stale, 'export-audio-card').getAttribute('data-state') === 'handed-off');
  await tab.close();

  const unknown = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const { createAudioExportService } = await import('/data/audio-export.mjs');
    const name = `m017-unknown-${crypto.randomUUID()}`, id = 'unknown', base = await openObservationStore({ name });
    try {
      const data = createObservationService(base); await data.create(id, { observer: '虚构', observationTarget: '虚构1' }, 'create');
      await data.execute(id, { type: 'start', operationId: 'start' }); await data.execute(id, { type: 'end', operationId: 'end' });
      const ledger = createLedgerExportService(base); await ledger.prepare(id, 'ledger'); await ledger.markHandedOff(id, 'ledger');
      let thrown = false;
      const wrapper = { ...base, async commit(...args) { const ok = await base.commit(...args); if (ok && !thrown && args[2].audioExport?.stage === 'frozen') { thrown = true; throw Object.assign(new Error('commit result unknown'), { code: 'STORAGE_TRANSACTION_ABORTED' }); } return ok; } };
      const service = createAudioExportService(wrapper); let code;
      try { await service.prepare(id, 'same-op'); } catch (e) { code = e.code; }
      const recovered = await createAudioExportService(base).prepare(id, 'same-op');
      const meta = await base.readEnvelope(id);
      return { code, phase: recovered.phase, emptyComplete: recovered.packageComplete, count: recovered.index.items.length, freezes: meta.receipts.filter(r => r.operationId.startsWith('m017-freeze-')).length };
    } finally { base.close(); }
  });
  check('unknown committed result recovers one operation and empty complete package', unknown.code === 'STORAGE_TRANSACTION_ABORTED' && unknown.phase === 'frozen' && unknown.freezes === 1 && unknown.emptyComplete && unknown.count === 0);
  await context.close(); context = null; await new Promise(done => setTimeout(done, 1000));
  await launch(); page = await open(); await waitPhase(page, 'ended'); await by(page, 'export-continue').click();
  check('full Chrome reopen restores original operation', (await metadata(page, seeded.id)).envelope.audioExport.operationId === after.envelope.audioExport.operationId);
  const reopened = await downloadFile(page, 'audio-full-reopen.zip', { direct: true, expectedByteLength: first.bytes.length, expectedSha256: sha256(first.bytes) });
  check('full Chrome reopen exact ZIP and filename', reopened.bytes.equals(first.bytes) && reopened.suggestedFilename === first.suggestedFilename);
  await reacquireAfterDownloadIfNeeded();
  check('product graph excludes demo and fixture', !Object.keys(manifest.files).some(n => /mock|fixture|export-demo|m017-main/.test(n)));
  check('no external requests or page errors', !report.externalRequests.length && !report.browserErrors.length);
} catch (error) { report.error = error.stack; console.error(error.stack); report.checks.push({ name: 'suite completed', pass: false }); }
finally {
  if (context) await context.close().catch(() => {}); await new Promise(done => runtime.server.close(done));
  report.passed = report.checks.every(c => c.pass); report.profile = profile;
  await writeFile(resolve(output, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ passed: report.passed, checks: report.checks.length, error: report.error, buildSha256: manifest.sha256 })); if (!report.passed) process.exitCode = 1;
}
