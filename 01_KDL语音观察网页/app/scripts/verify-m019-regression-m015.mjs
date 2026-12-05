import { createRequire } from 'node:module';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { tmpdir } from 'node:os';
import { appRoot } from './files.mjs';
import { buildM019Local, m019LocalAssets } from './m019-local.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { openM014Authorization } from '../backend/m014-authorization.mjs';
import { asrConfiguration } from '../config/asr.mjs';

const require = createRequire(import.meta.url);
const moduleRoot = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const { chromium } = require(resolve(moduleRoot, 'playwright'));
const output = resolve(appRoot, process.env.KDL_M015_PERSISTENCE_EVIDENCE || 'evidence/m019-regression/m015-real');
await mkdir(output, { recursive: true });

const manifest = await buildM019Local();
const bundled = await m019LocalAssets();
const runtime = createM014Server({
  port: 0,
  ...bundled,
  authorization: openM014Authorization(),
  configuration: asrConfiguration({}),
});
await new Promise(done => runtime.server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${runtime.server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'kdl-m015-fictional-'));
const report = {
  checkedAt: new Date().toISOString(),
  environment: 'DESKTOP_BROWSER',
  browserKind: 'persistent Chrome profile with real IndexedDB',
  simulated: false,
  buildSha256: manifest.sha256,
  files: manifest.files,
  checks: [],
  browserErrors: [],
  externalRequests: [],
  snapshots: [],
  limitations: [
    'Only fictitious classroom text and a locally generated synthetic WAV are used.',
    'Desktop Chrome evidence only; not iPhone, Android, deployment, power loss, storage eviction or cleared site data.',
    'No physical microphone and no external or paid ASR request.',
    'Offline proof covers local revision writes and later reload, not service-worker installation or remote synchronization.',
  ],
};

let context = null;
const browserPath = process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe';
const check = (name, pass, detail = '') => {
  report.checks.push({ name, pass: Boolean(pass), detail });
  if (!pass) throw new Error(name);
};
const by = (page, id) => page.getByTestId(id);
const phase = (page, expected) => page.waitForFunction(value => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === value, expected);
async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    executablePath: browserPath,
    headless: true,
    viewport: { width: 1000, height: 850 },
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    args: ['--autoplay-policy=no-user-gesture-required'],
  });
  await context.route('**/*', route => {
    const requestUrl = route.request().url();
    if (new URL(requestUrl).origin === origin) return route.continue();
    report.externalRequests.push(requestUrl);
    return route.abort();
  });
}

async function open() {
  const page = await context.newPage();
  page.setDefaultTimeout(12000);
  page.on('pageerror', error => report.browserErrors.push(error.message));
  await page.goto(origin);
  await page.waitForFunction(() => {
    const value = document.querySelector('[data-testid="page-viewport"]')?.dataset.phase;
    return value && value !== 'recovering';
  });
  return page;
}

async function readFormal(page, sessionId) {
  return page.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore();
    const data = createObservationService(store, { schemaVersion: '1.4' });
    try {
      const snapshot = await data.read(id);
      const record = snapshot.records[0];
      const audio = snapshot.audioAssets[0];
      const bytes = audio ? await data.readAudio(id, audio.audioId) : new Uint8Array();
      const hash = bytes.byteLength ? [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(value => value.toString(16).padStart(2, '0')).join('') : null;
      return {
        sessionStatus: snapshot.session.sessionStatus,
        recordCount: snapshot.records.length,
        record,
        audio,
        audioReadback: { byteLength: bytes.byteLength, sha256: hash },
      };
    } finally {
      store.close();
    }
  }, sessionId);
}

async function sessionIds(page) {
  return page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore();
    try { return await createObservationService(store, { schemaVersion: '1.4' }).listSessionIds(); }
    finally { store.close(); }
  });
}

async function seedFormalRecord(page, sessionId) {
  return page.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore();
    const data = createObservationService(store, { schemaVersion: '1.4' });
    const operation = name => `m015-${name}-${id}`;
    const wav = durationSeconds => {
      const sampleRate = 16000, samples = Math.floor(sampleRate * durationSeconds);
      const bytes = new Uint8Array(44 + samples * 2), view = new DataView(bytes.buffer);
      const text = (offset, value) => [...value].forEach((char, index) => view.setUint8(offset + index, char.charCodeAt(0)));
      text(0, 'RIFF'); view.setUint32(4, 36 + samples * 2, true); text(8, 'WAVE'); text(12, 'fmt ');
      view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
      view.setUint32(24, sampleRate, true); view.setUint32(28, sampleRate * 2, true); view.setUint16(32, 2, true); view.setUint16(34, 16, true);
      text(36, 'data'); view.setUint32(40, samples * 2, true);
      for (let index = 0; index < samples; index++) view.setInt16(44 + index * 2, Math.round(Math.sin(index * Math.PI * 2 * 440 / sampleRate) * 2400), true);
      return bytes;
    };
    try {
      const begun = await data.execute(id, { type: 'beginCapture', operationId: operation('begin') });
      const ref = begun.result, bytes = wav(2);
      await data.execute(id, { type: 'stageAudio', operationId: operation('stage'), ...ref, bytes,
        metadata: { endReason: 'released', audioIntegrity: 'complete', durationMs: 2000, mimeType: 'audio/wav', fileExtension: 'wav' } });
      await data.execute(id, { type: 'verifyAudio', operationId: operation('verify'), ...ref });
      await data.execute(id, { type: 'asrResult', operationId: operation('asr'), ...ref, text: '虚构蓝三完成一次连续运球观察', expectedAsrGeneration: 0 });
      return await data.read(id);
    } finally {
      store.close();
    }
  }, sessionId);
}

async function saveEdit(page, value) {
  await by(page, 'record-edit-1').click();
  await by(page, 'observation-text-editor').fill(value);
  await by(page, 'save-record-text').click();
}

try {
  await launch();
  let page = await open();
  report.userAgent = await page.evaluate(() => navigator.userAgent);
  await by(page, 'observer-input').fill('虚构观察员');
  await by(page, 'target-input').fill('虚构蓝3');
  await by(page, 'start-button').click();
  await phase(page, 'observing');
  const ids = await sessionIds(page), sessionId = ids[0];
  check('fresh browser creates one real local classroom', ids.length === 1 && Boolean(sessionId), ids);

  await seedFormalRecord(page, sessionId);
  await page.reload(); await phase(page, 'observing'); await by(page, 'transcription-text-1').waitFor();
  check('real M010 record renders in M015 product UI', (await by(page, 'transcription-text-1').innerText()) === '虚构蓝三完成一次连续运球观察');
  check('formal card exposes edit and original-history actions', await by(page, 'record-edit-1').isVisible() && await by(page, 'asr-details-1').isVisible());
  const seeded = await readFormal(page, sessionId); report.snapshots.push({ label: 'seeded', value: seeded });
  check('synthetic WAV survived IndexedDB readback', seeded.audioReadback.byteLength === seeded.audio.byteLength && seeded.audioReadback.sha256 === seeded.audio.checksum.value, seeded.audioReadback);

  const play = page.locator('[data-testid^="audio-play-"]').first();
  await play.click();
  const track = page.locator('[role="progressbar"]').first();
  await page.waitForFunction(() => Number(document.querySelector('[role="progressbar"]')?.getAttribute('aria-valuenow')) > 0);
  check('stored formal audio plays after reload', Number(await track.getAttribute('aria-valuenow')) > 0, await track.getAttribute('aria-valuenow'));
  await page.screenshot({ path: resolve(output, '01-seeded-and-playing.png'), fullPage: true });

  const stalePage = await open(); await phase(stalePage, 'observing'); await by(stalePage, 'record-edit-1').waitFor();
  await saveEdit(page, '虚构蓝三完成一次连续运球并抬头观察');
  await page.waitForFunction(() => document.querySelector('[data-testid="transcription-text-1"]')?.textContent.includes('抬头观察'));
  const edited = await readFormal(page, sessionId); report.snapshots.push({ label: 'edited', value: edited });
  check('edit appends one revision and preserves first text', edited.record.rawText === seeded.record.rawText && edited.record.editedText === '虚构蓝三完成一次连续运球并抬头观察' && edited.record.revisionHistory.length === 1);
  check('edit preserves record and audio identity', ['recordId','finalizeId','sourceAttemptId','captureOrder','sequence','audioId'].every(key => seeded.record[key] === edited.record[key]) && seeded.audio.storageKey === edited.audio.storageKey && seeded.audio.checksum.value === edited.audio.checksum.value);

  await saveEdit(stalePage, '旧标签不应覆盖的新文字');
  await by(stalePage, 'm015-write-issue').waitFor();
  check('second tab receives explicit stale conflict', (await by(stalePage, 'm015-write-issue').innerText()).includes('本次操作未保存'));
  const conflictSnapshot = await readFormal(stalePage, sessionId);
  check('stale tab does not overwrite or append history', conflictSnapshot.record.editedText === edited.record.editedText && conflictSnapshot.record.revisionHistory.length === 1);
  await by(stalePage, 'load-latest-record').click();
  await stalePage.waitForFunction(() => document.querySelector('[data-testid="transcription-text-1"]')?.textContent.includes('抬头观察'));
  check('explicit load latest refreshes stale tab', (await by(stalePage, 'transcription-text-1').innerText()).includes('抬头观察'));
  await stalePage.close();

  await context.setOffline(true);
  await by(page, 'undo-record').click();
  await by(page, 'confirm-undo-1').click();
  await by(page, 'submit-revoke-1').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="audio-capture-1"]')?.dataset.revoked === 'true');
  const offlineRevoked = await readFormal(page, sessionId); report.snapshots.push({ label: 'offline-revoked', value: offlineRevoked });
  check('offline revoke is durable and keeps text/audio evidence', offlineRevoked.record.revoked && offlineRevoked.record.revisionHistory.length === 2 && offlineRevoked.audioReadback.sha256 === seeded.audioReadback.sha256);
  check('revoked card remains visible with history and playback', await by(page, 'transcription-text-1').isVisible() && await by(page, 'asr-details-1').isVisible() && await play.isVisible());
  await page.screenshot({ path: resolve(output, '02-offline-revoked.png'), fullPage: true });

  await context.setOffline(false);
  await page.reload(); await phase(page, 'observing');
  await page.waitForFunction(() => document.querySelector('[data-testid="audio-capture-1"]')?.dataset.revoked === 'true');
  check('reconnect and reload retain offline revoke', (await readFormal(page, sessionId)).record.revoked === true);
  await by(page, 'record-restore-1').click();
  await by(page, 'submit-restore-1').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="audio-capture-1"]')?.dataset.revoked === 'false');
  const restored = await readFormal(page, sessionId); report.snapshots.push({ label: 'restored', value: restored });
  check('restore appends history without mutating first text or audio', !restored.record.revoked && restored.record.revisionHistory.map(item => item.action).join(',') === 'edit,revoke,restore' && restored.record.rawText === seeded.record.rawText && restored.audioReadback.sha256 === seeded.audioReadback.sha256);
  await by(page, 'asr-details-1').click();
  const history = await by(page, 'observation-dialog').innerText();
  check('history surface shows original, current and all three actions', ['首次原始转写','当前有效文字','修改文字','撤销记录','恢复记录'].every(text => history.includes(text)), history);
  await page.screenshot({ path: resolve(output, '03-restored-history.png'), fullPage: true });
  await context.close(); context = null;

  await launch(); page = await open(); await phase(page, 'observing'); await by(page, 'transcription-text-1').waitFor();
  const reopened = await readFormal(page, sessionId); report.snapshots.push({ label: 'full-browser-reopen', value: reopened });
  check('full Chrome close and reopen restores exact formal record', JSON.stringify(reopened) === JSON.stringify(restored));
  check('reopened UI shows latest text and revision marker', (await by(page, 'transcription-text-1').innerText()).includes('抬头观察') && await page.locator('.m015-real-revision-note').isVisible());
  await page.screenshot({ path: resolve(output, '04-full-browser-reopen.png'), fullPage: true });
  const endedGuard = await page.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore();
    const data = createObservationService(store, { schemaVersion: '1.4' });
    try {
      const before = await data.read(id), record = before.records[0];
      await data.execute(id, { type: 'end', operationId: `m015-end-${id}` });
      const codes = [];
      for (const command of [
        { type: 'edit', operationId: `m015-ended-edit-${id}`, recordId: record.recordId, expectedRevisionCount: record.revisionHistory.length, text: '结束后不可修改' },
        { type: 'revoke', operationId: `m015-ended-revoke-${id}`, recordId: record.recordId, expectedRevisionCount: record.revisionHistory.length },
        { type: 'restore', operationId: `m015-ended-restore-${id}`, recordId: record.recordId, expectedRevisionCount: record.revisionHistory.length },
      ]) {
        try { await data.execute(id, command); codes.push('NO_REJECTION'); }
        catch (error) { codes.push(error.code || error.message); }
      }
      const after = await data.read(id);
      return { codes, status: after.session.sessionStatus, unchangedRecord: JSON.stringify(after.records[0]) === JSON.stringify(record) };
    } finally { store.close(); }
  }, sessionId);
  report.snapshots.push({ label: 'ended-read-only', value: endedGuard });
  check('ended classroom rejects edit, revoke and restore without changing record', endedGuard.status === 'ended' && endedGuard.unchangedRecord && endedGuard.codes.every(code => code === 'SESSION_NOT_EDITABLE'), endedGuard);
  check('no external browser request occurred', report.externalRequests.length === 0, report.externalRequests);
  check('no unhandled browser error occurred', report.browserErrors.length === 0, report.browserErrors);
  report.result = 'PASSED';
} catch (error) {
  report.result = 'FAILED';
  report.failure = error.stack;
  process.exitCode = 1;
  const current = context?.pages().at(-1);
  if (current) {
    report.failureState = await current.evaluate(() => ({
      phase: document.querySelector('[data-testid="page-viewport"]')?.dataset.phase,
      page: document.querySelector('[data-testid="page-viewport"]')?.dataset.page,
      text: document.body.innerText,
    })).catch(() => null);
    await current.screenshot({ path: resolve(output, 'failure.png'), fullPage: true }).catch(() => {});
  }
} finally {
  await context?.close();
  await new Promise(done => runtime.server.close(done));
  report.profile = profile;
  await writeFile(resolve(output, 'persistence-results.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ result: report.result, passed: report.checks.filter(item => item.pass).length, failure: report.failure, output }, null, 2));
}
