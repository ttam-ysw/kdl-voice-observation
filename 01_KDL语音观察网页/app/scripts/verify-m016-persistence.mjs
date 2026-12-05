import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile, readFile, readdir } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { appRoot } from './files.mjs';
import { buildM016Local, m016LocalAssets } from './m016-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { inspectStoredZip } from '../data/zip-archive.mjs';
import validateLedger13 from '../data/generated/ledger-snapshot.mjs';
import { validateLedgerInvariants as validateLedgerInvariants13 } from '../data/generated/invariants.mjs';
import { checkLedger14 } from '../data/delivery-contract-v14.mjs';

const require = createRequire(import.meta.url);
const moduleRoot = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = require(resolve(moduleRoot, 'playwright'));
const execFileAsync = promisify(execFile);
const output = resolve(appRoot, process.env.KDL_M016_EVIDENCE || 'evidence/m016-real');
await mkdir(output, { recursive: true });

const manifest = await buildM016Local(), bundled = await m016LocalAssets();
const runtime = createM014Server({ port: 0, ...bundled, authorization: openM014Authorization(), configuration: asrConfiguration({}) });
await new Promise(done => runtime.server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${runtime.server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'kdl-m016-fictional-'));
const report = {
  checkedAt: new Date().toISOString(), environment: 'DESKTOP_BROWSER', browserKind: 'persistent desktop Chrome with real IndexedDB',
  simulated: false, buildSha256: manifest.sha256, files: manifest.files, checks: [], browserErrors: [], externalRequests: [], downloads: [],
  harnessNotes: [],
  limitations: [
    'Only fictitious classroom text and locally generated synthetic WAV bytes are used.',
    'Desktop Chrome evidence only; not iPhone, Android, deployment, storage eviction, cleared site data or power loss.',
    'M016 exports only the ledger ZIP. Original-audio ZIP, two-file confirmation and cleanup remain unavailable.',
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

async function sessionIds(target) {
  return target.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore();
    try { return createObservationService(store, { schemaVersion: '1.4' }).listSessionIds(); }
    finally { store.close(); }
  });
}

async function seedEndedClass(target, sessionId) {
  return target.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore(), data = createObservationService(store, { schemaVersion: '1.4' });
    const operation = name => `m016-${name}-${id}`;
    const wav = (seconds, frequency) => {
      const sampleRate = 16000, samples = Math.floor(sampleRate * seconds);
      const bytes = new Uint8Array(44 + samples * 2), view = new DataView(bytes.buffer);
      const text = (offset, value) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
      text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      text(36, 'data'); view.setUint32(40, samples * 2, true);
      for (let index = 0; index < samples; index++) view.setInt16(44 + index * 2, Math.round(Math.sin(index * Math.PI * 2 * frequency / sampleRate) * 2400), true);
      return bytes;
    };
    async function audioRecord(number, text, { failAsr = false } = {}) {
      const ref = (await data.execute(id, { type: 'beginCapture', operationId: operation(`begin-${number}`) })).result;
      const bytes = wav(1 + number / 10, 300 + number * 50);
      await data.execute(id, { type: 'stageAudio', operationId: operation(`stage-${number}`), ...ref, bytes,
        metadata: { endReason: 'released', audioIntegrity: 'complete', durationMs: 1000 + number * 100, mimeType: 'audio/wav', fileExtension: 'wav' } });
      await data.execute(id, { type: 'verifyAudio', operationId: operation(`verify-${number}`), ...ref });
      if (failAsr) {
        await data.execute(id, { type: 'asrFailure', operationId: operation(`asr-fail-${number}`), ...ref,
          errorCode: 'ASR_FICTIONAL_UNAVAILABLE', expectedAsrGeneration: 0 });
        await data.execute(id, { type: 'manualText', operationId: operation(`manual-${number}`), ...ref,
          text, confirmed: true, confirmedAudioMissing: false });
      } else await data.execute(id, { type: 'asrResult', operationId: operation(`asr-${number}`), ...ref, text, expectedAsrGeneration: 0 });
    }
    const audioHashes = async snapshot => {
      const result = {};
      for (const asset of snapshot.audioAssets) {
        const bytes = await data.readAudio(id, asset.audioId);
        result[asset.audioId] = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
          .map(value => value.toString(16).padStart(2, '0')).join('');
      }
      return result;
    };
    try {
      await audioRecord(1, '  虚构蓝3第一次传球后迅速前插。  ');
      let snapshot = await data.read(id), record = snapshot.records[0];
      await data.execute(id, { type: 'edit', operationId: operation('edit-1'), recordId: record.recordId,
        expectedRevisionCount: record.revisionHistory.length, text: '虚构蓝3第一次传球后抬头并迅速前插。' });
      await audioRecord(2, '虚构蓝3第二次传球被拦截。');
      snapshot = await data.read(id); record = snapshot.records[1];
      await data.execute(id, { type: 'revoke', operationId: operation('revoke-2'), recordId: record.recordId,
        expectedRevisionCount: record.revisionHistory.length });
      const missing = (await data.execute(id, { type: 'beginCapture', operationId: operation('begin-3') })).result;
      await data.execute(id, { type: 'captureUnavailable', operationId: operation('missing-3'), ...missing, endReason: 'start_failed' });
      await data.execute(id, { type: 'manualText', operationId: operation('manual-3'), ...missing,
        text: '虚构观察：设备启动失败后确认手打。', confirmed: true, confirmedAudioMissing: true });
      await audioRecord(4, '虚构观察：识别不可用后确认手打。', { failAsr: true });
      await data.execute(id, { type: 'end', operationId: operation('end') });
      const ended = await data.read(id);
      return { snapshot: ended, audioHashes: await audioHashes(ended) };
    } finally { store.close(); }
  }, sessionId);
}

async function readPersistentState(target, sessionId) {
  return target.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const store = await openObservationStore();
    try {
      const envelope = await store.readEnvelope(id), service = createLedgerExportService(store);
      const state = await service.inspect(id, { recovered: true });
      const frozen = state.operationId ? await service.archive(id, state.operationId) : null;
      const hash = frozen ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', frozen.archiveBytes))]
        .map(value => value.toString(16).padStart(2, '0')).join('') : null;
      return { snapshot: envelope.snapshot, meta: envelope.ledgerExport, state, archiveSha256: hash };
    } finally { store.close(); }
  }, sessionId);
}

async function readAudioHashes(target, sessionId) {
  return target.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore(), data = createObservationService(store, { schemaVersion: '1.4' });
    try {
      const snapshot = await data.read(id), result = {};
      for (const asset of snapshot.audioAssets) {
        const bytes = await data.readAudio(id, asset.audioId);
        result[asset.audioId] = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))]
          .map(value => value.toString(16).padStart(2, '0')).join('');
      }
      return result;
    } finally { store.close(); }
  }, sessionId);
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

async function downloadLedger(target, evidenceName, { direct = false, expectedByteLength = null, expectedSha256 = null } = {}) {
  const previousTempNames = new Set(direct ? await readdir(tmpdir()) : []);
  const pending = target.waitForEvent('download');
  await by(target, 'export-ledger').click();
  const download = await pending;
  const path = resolve(output, evidenceName);
  let bytes, browserArtifactPath = null;
  if (!direct) await download.saveAs(path);
  await target.waitForFunction(() => ['handed-off', 'recovered'].includes(document.querySelector('[data-testid="export-page"]')?.dataset.state));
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

try {
  await launch(); page = await open(); report.userAgent = await page.evaluate(() => navigator.userAgent);
  await by(page, 'observer-input').fill('虚构观察员'); await by(page, 'target-input').fill('虚构蓝3'); await by(page, 'start-button').click();
  await waitPhase(page, 'observing');
  const ids = await sessionIds(page); check('one fresh 1.4 classroom was created', ids.length === 1, ids.join(','));
  const sessionId = ids[0], seeded = await seedEndedClass(page, sessionId);
  check('fictional ended source covers four records, edit, revoke, missing audio and ASR failure history',
    seeded.snapshot.records.length === 4 && seeded.snapshot.records[0].revisionHistory.some(item => item.action === 'edit')
      && seeded.snapshot.records[1].revoked && seeded.snapshot.records[2].audioId === null
      && seeded.snapshot.records[3].errorHistory.length >= 2);
  await page.reload(); await waitPhase(page, 'ended'); await by(page, 'export-continue').waitFor();
  check('formal ended page exposes the accepted continue-export entry', await by(page, 'export-continue').isEnabled()
    && await by(page, 'export-unavailable').count() === 0);
  await page.screenshot({ path: resolve(output, '01-ended-ready.png'), fullPage: true });
  await by(page, 'export-continue').click();
  check('audio stage, pair confirmation and cleanup stay unavailable', await by(page, 'export-audio-locked').innerText() === '🔒 本轮未开放'
    && await page.getByText('确认两份文件可打开').count() === 0 && await page.getByText('管理本机记录').count() === 0);
  const first = await downloadLedger(page, 'ledger-first.zip');
  check('download filename follows the frozen exportSetId contract', /^KDL-m016-[0-9a-f]{32}-账本\.zip$/.test(first.suggestedFilename), first.suggestedFilename);
  await page.screenshot({ path: resolve(output, '02-ledger-handed-off.png'), fullPage: true });

  const entries = inspectStoredZip(new Uint8Array(first.bytes));
  check('ZIP root has exactly ledger TXT then JSON', entries.length === 2 && entries[0].name === '账本.txt' && entries[1].name === '账本.json');
  const textBytes = entries[0].bytes, jsonBytes = entries[1].bytes;
  check('both members are UTF-8 without BOM, use LF and end in LF', [textBytes, jsonBytes].every(bytes => !(bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf))
    && [textBytes, jsonBytes].every(bytes => { const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); return text.endsWith('\n') && !text.includes('\r'); }));
  const ledger = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes)); checkLedger14(ledger);
  check('1.4 ledger passes schema and deterministic relations', ledger.protocolVersion === 'M014-1' && ledger.schemaVersion === '1.4');
  check('ledger preserves first text, current edit, revoke, histories and audio inventory',
    ledger.records[0].rawText === '  虚构蓝3第一次传球后迅速前插。  '
      && ledger.records[0].editedText === '虚构蓝3第一次传球后抬头并迅速前插。'
      && ledger.records[1].revoked && ledger.records[1].revisionHistory.some(item => item.action === 'revoke')
      && ledger.records[2].audioId === null && ledger.exportManifest.audioInventory[2].evidenceStatus === 'missing_by_confirmed_exception'
      && ledger.records[3].errorHistory.length >= 2 && ledger.exportManifest.audioInventory.length === ledger.records.length);
  check('ledger has no live analysis fields', !['student', 'indicator', 'count', 'direction', 'learningGoal', 'evaluation', 'suggestion']
    .some(key => Object.hasOwn(ledger, key) || ledger.records.some(record => Object.hasOwn(record, key))));
  const independent = await dotNetEntries(first.path);
  check('.NET independently opens the ZIP and reads the same two members', independent.length === 2
    && independent.every((entry, index) => entry.Name === entries[index].name && Buffer.from(entry.Bytes, 'base64').equals(Buffer.from(entries[index].bytes))));

  const persisted = await readPersistentState(page, sessionId);
  check('IndexedDB froze IDs, manifest, runtime, two members and ZIP before handoff', persisted.meta.stage === 'handed_off'
    && persisted.meta.members.length === 2 && persisted.meta.archive.byteLength === first.bytes.byteLength
    && persisted.meta.runtime.status === 'ledger_exported' && persisted.meta.runtime.history.length === 1
    && persisted.meta.runtime.history[0].ledgerDeliveredAt !== null);
  check('persistent member and ZIP hashes match downloaded bytes', persisted.meta.members[0].checksum.value === sha256(textBytes)
    && persisted.meta.members[1].checksum.value === sha256(jsonBytes) && persisted.meta.archive.checksum.value === sha256(first.bytes)
    && persisted.archiveSha256 === sha256(first.bytes));
  check('export leaves the formal classroom snapshot byte-for-byte unchanged', JSON.stringify(persisted.snapshot) === JSON.stringify(seeded.snapshot));
  check('export leaves all original audio bytes unchanged', JSON.stringify(await readAudioHashes(page, sessionId)) === JSON.stringify(seeded.audioHashes));

  await page.reload(); await waitPhase(page, 'ended');
  check('ordinary refresh restores handed-off state without replaying first success', await page.waitForFunction(() => document.querySelector('[data-testid="export-page"]')?.dataset.state === 'recovered').then(() => true));
  await by(page, 'export-continue').click();
  await context.setOffline(true);
  const offline = await downloadLedger(page, 'ledger-offline-retry.zip');
  check('short network outage re-downloads the exact frozen ZIP', Buffer.from(offline.bytes).equals(first.bytes) && offline.suggestedFilename === first.suggestedFilename);
  await context.setOffline(false);
  await context.close(); context = null;
  // Chrome may release a persistent profile a moment after Playwright's close
  // promise resolves. Waiting here prevents the relaunch from attaching to the
  // tail of the exiting process, which would invalidate its download handle.
  await new Promise(done => setTimeout(done, 1000));

  await launch(); page = await open(); await waitPhase(page, 'ended');
  await page.waitForFunction(() => document.querySelector('[data-testid="export-page"]')?.dataset.state === 'recovered');
  await page.screenshot({ path: resolve(output, '03-full-browser-reopen.png'), fullPage: true });
  await by(page, 'export-continue').click();
  const reopened = await downloadLedger(page, 'ledger-full-reopen-retry.zip', { direct: true,
    expectedByteLength: first.bytes.byteLength, expectedSha256: sha256(first.bytes) });
  check('full Chrome close and reopen reuses the exact file and filename', Buffer.from(reopened.bytes).equals(first.bytes) && reopened.suggestedFilename === first.suggestedFilename);
  await reacquireAfterDownloadIfNeeded();

  const concurrency = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const name = `kdl-m016-concurrency-${crypto.randomUUID()}`, id = 'fictional-concurrency';
    const leftStore = await openObservationStore({ name }), rightStore = await openObservationStore({ name });
    try {
      const data = createObservationService(leftStore, { schemaVersion: '1.4' });
      await data.create(id, { observer: '虚构甲', observationTarget: '虚构黄2' }, 'create');
      await data.execute(id, { type: 'start', operationId: 'start' }); await data.execute(id, { type: 'endEmpty', operationId: 'end' });
      const [left, right] = await Promise.all([
        createLedgerExportService(leftStore).prepare(id, 'left-operation'),
        createLedgerExportService(rightStore).prepare(id, 'right-operation'),
      ]);
      const envelope = await leftStore.readEnvelope(id), meta = envelope.ledgerExport;
      const rows = await leftStore.readBytes(id, [...meta.members.map(item => item.key), meta.archive.key]);
      return { left: { phase: left.phase, conflict: left.conflict, exportSetId: left.exportSetId },
        right: { phase: right.phase, conflict: right.conflict, exportSetId: right.exportSetId },
        historyCount: meta.runtime.history.length, exportSetId: meta.exportSetId, rowCount: rows.size };
    } finally { leftStore.close(); rightStore.close(); }
  });
  check('concurrent tabs create one batch and one frozen archive', [concurrency.left, concurrency.right].filter(item => item.conflict).length === 1
    && concurrency.historyCount === 1 && concurrency.rowCount === 3
    && [concurrency.left, concurrency.right].find(item => !item.conflict).exportSetId === concurrency.exportSetId, JSON.stringify(concurrency));

  const uncertain = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const { DataError } = await import('/data/value.mjs');
    const name = `kdl-m016-unknown-${crypto.randomUUID()}`, id = 'fictional-unknown', base = await openObservationStore({ name });
    try {
      const data = createObservationService(base, { schemaVersion: '1.4' });
      await data.create(id, { observer: '虚构乙', observationTarget: '虚构红1' }, 'create');
      await data.execute(id, { type: 'start', operationId: 'start' }); await data.execute(id, { type: 'endEmpty', operationId: 'end' });
      let injected = false;
      const wrapper = { readEnvelope: (...args) => base.readEnvelope(...args), readBytes: (...args) => base.readBytes(...args),
        commit: async (...args) => { const result = await base.commit(...args); if (result && !injected) { injected = true; throw new DataError('STORAGE_RESULT_UNKNOWN'); } return result; } };
      let firstCode = null; try { await createLedgerExportService(wrapper).begin(id, 'stable-operation'); } catch (error) { firstCode = error.code; }
      const reopenedService = createLedgerExportService(base), before = await reopenedService.inspect(id, { recovered: true });
      const completed = await reopenedService.prepare(id, 'stable-operation');
      return { firstCode, beforePhase: before.phase, beforeOperation: before.operationId, completedPhase: completed.phase,
        completedOperation: completed.operationId, archiveBytes: completed.archiveBytes.byteLength };
    } finally { base.close(); }
  });
  check('post-commit unknown result is recovered through the same operation and batch', uncertain.firstCode === 'STORAGE_RESULT_UNKNOWN'
    && uncertain.beforePhase === 'unknown' && uncertain.beforeOperation === 'stable-operation'
    && uncertain.completedPhase === 'frozen' && uncertain.completedOperation === 'stable-operation' && uncertain.archiveBytes > 0, JSON.stringify(uncertain));

  const legacy = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const name = `kdl-m016-legacy-${crypto.randomUUID()}`, id = 'fictional-legacy', store = await openObservationStore({ name });
    try {
      const data = createObservationService(store, { schemaVersion: '1.3' });
      await data.create(id, { observer: '虚构旧课堂', observationTarget: '虚构绿4' }, 'create');
      await data.execute(id, { type: 'start', operationId: 'start' }); await data.execute(id, { type: 'endEmpty', operationId: 'end' });
      const result = await createLedgerExportService(store).prepare(id, 'legacy-operation');
      return { phase: result.phase, protocolVersion: result.ledger.protocolVersion, schemaVersion: result.ledger.schemaVersion, ledger: result.ledger,
        names: result.ledger.exportManifest.audioInventory.length, archiveBytes: result.archiveBytes.byteLength };
    } finally { store.close(); }
  });
  check('existing 1.3 classroom exports through unchanged M006-1 contract', legacy.phase === 'frozen'
    && legacy.protocolVersion === 'M006-1' && legacy.schemaVersion === '1.3' && legacy.archiveBytes > 0, JSON.stringify(legacy));
  check('1.3 ledger validator and deterministic relations accept the generated legacy ledger',
    validateLedger13(legacy.ledger) && validateLedgerInvariants13(legacy.ledger).length === 0);

  const blocked = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const { createLedgerExportService } = await import('/data/ledger-export.mjs');
    const name = `kdl-m016-blocked-${crypto.randomUUID()}`, id = 'fictional-open', store = await openObservationStore({ name });
    try {
      const data = createObservationService(store, { schemaVersion: '1.4' });
      await data.create(id, { observer: '虚构丙', observationTarget: '虚构白5' }, 'create'); await data.execute(id, { type: 'start', operationId: 'start' });
      const before = await store.readEnvelope(id); let code = null;
      try { await createLedgerExportService(store).prepare(id, 'blocked-operation'); } catch (error) { code = error.code; }
      const after = await store.readEnvelope(id); return { code, unchanged: JSON.stringify(before) === JSON.stringify(after), hasExport: Boolean(after.ledgerExport) };
    } finally { store.close(); }
  });
  check('not-ended classroom is rejected without a batch or source mutation', blocked.code === 'SESSION_NOT_ENDED' && blocked.unchanged && !blocked.hasExport, JSON.stringify(blocked));

  check('formal page made no external request', report.externalRequests.length === 0, report.externalRequests.join(','));
  check('formal page emitted no browser exception', report.browserErrors.length === 0, report.browserErrors.join('; '));
  check('formal build excludes Demo and mock dependencies', !Object.keys(manifest.files).some(name => /mock|m016-main|m016-export-demo/i.test(name)));
  report.result = 'PASSED';
} catch (error) {
  report.result = 'FAILED'; report.failure = { message: error.message, stack: error.stack };
  try { if (page) await page.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }); } catch {}
  throw error;
} finally {
  await writeFile(resolve(output, 'browser-results.json'), JSON.stringify(report, null, 2) + '\n');
  if (context) await context.close().catch(() => {});
  await new Promise(done => runtime.server.close(done));
}

// Keep imports live in this independent verifier and fail if generated APIs drift.
if (typeof validateLedger13 !== 'function' || typeof validateLedgerInvariants13 !== 'function') throw new Error('M016_LEDGER_VALIDATOR_MISSING');
console.log(JSON.stringify({ result: report.result, checks: report.checks.length, passed: report.checks.filter(item => item.pass).length,
  buildSha256: manifest.sha256, output }, null, 2));
