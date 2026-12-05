import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

test('persistent Windows WebKit probes owned PCM Blob reuse through 160 metadata overwrites', { timeout: 180000 }, async t => {
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const evidence = resolve('evidence/interview-deep-20261024/webkit-cache-' + stamp);
  const profile = resolve('../../.tmp-interview-webkit-profiles', 'cache-' + stamp);
  const temp = resolve('../../.tmp-interview-webkit-temp');
  await mkdir(evidence, { recursive: true }); await mkdir(profile, { recursive: true }); await mkdir(temp, { recursive: true });
  const originalTemp = process.env.TEMP, originalTmp = process.env.TMP; process.env.TEMP = temp; process.env.TMP = temp;
  t.after(() => { if (originalTemp === undefined) delete process.env.TEMP; else process.env.TEMP = originalTemp;
    if (originalTmp === undefined) delete process.env.TMP; else process.env.TMP = originalTmp; });
  const server = createServer((_req, res) => { res.writeHead(200, { 'content-type': 'text/html' }); res.end('<!doctype html><title>Fictional WebKit PCM cache diagnostic</title>'); });
  await new Promise(done => server.listen(0, '127.0.0.1', done)); t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port;
  const require = createRequire(import.meta.url), { webkit } = require(resolve('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const options = { executablePath: 'C:/Users/30878/AppData/Local/ms-playwright/webkit-2336/Playwright.exe', headless: true, serviceWorkers: 'block' };
  let context; const report = { boundary: 'Real persistent WebKit IndexedDB; fictional PCM only; no microphone, suppliers or product-source changes.', profile, temp, origin, errors: [], external: [] };
  t.after(async () => { await context?.close().catch(() => {}); await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2)); t.diagnostic(evidence); });
  const open = async () => {
    context = await webkit.launchPersistentContext(profile, options);
    await context.route('**/*', route => { const url = new URL(route.request().url()); if (url.origin === origin) return route.continue(); report.external.push(url.origin); return route.abort(); });
    const page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message)); await page.goto(origin); return page;
  };
  let page = await open(); report.userAgent = await page.evaluate(() => navigator.userAgent);
  report.cases = process.env.WEBKIT_CACHE_GROWTH_ONLY === '1' ? [] : await page.evaluate(async () => {
    const hash = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(value => value.toString(16).padStart(2, '0')).join('');
    const open = name => new Promise((resolve, reject) => { const req = indexedDB.open(name, 1); req.onupgradeneeded = () => req.result.createObjectStore('sessions', { keyPath: 'id' }); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
    const read = db => new Promise((resolve, reject) => { const tx = db.transaction('sessions'), req = tx.objectStore('sessions').get('session-a'); let result;
      req.onsuccess = () => { result = req.result; }; tx.oncomplete = () => resolve(result); tx.onabort = () => reject(tx.error); });
    const put = (db, value) => new Promise((resolve, reject) => { const tx = db.transaction('sessions', 'readwrite'); tx.objectStore('sessions').put(value); tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    const update = (db, revision, audio) => new Promise((resolve, reject) => { const tx = db.transaction('sessions', 'readwrite'), table = tx.objectStore('sessions'), req = table.get('session-a');
      req.onsuccess = () => { const row = req.result; row.revision = revision; row.pieces = audio.map((blob, index) => ({ id: 'pcm-' + index, state: revision % 2 ? 'sending' : 'sent', audio: blob })); table.put(row); };
      tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    const cases = [];
    for (const mode of ['idb-handle-control', 'owned-same-blob', 'owned-wrapper-blob', 'owned-cloned-blob', 'owned-buffer-new-blob']) {
      const name = 'fictional-cache-' + mode, db = await open(name), started = performance.now();
      const result = { mode, name, attempted: 160, completed: 0, checks: 0, materializations: 0, expected: [] }; cases.push(result);
      let phase = 'seed';
      try {
        const seed = Array.from({ length: 8 }, (_, index) => new Blob([new Uint8Array(64044 + index * 2).fill(index + 11)], { type: 'audio/wav' }));
        result.expected = await Promise.all(seed.map(hash));
        await put(db, { id: 'session-a', revision: 0, pieces: seed.map((audio, index) => ({ id: 'pcm-' + index, audio, state: 'ready' })) });
        phase = 'once-materialize'; const first = await read(db), bytes = mode === 'idb-handle-control' ? null : await Promise.all(first.pieces.map(piece => piece.audio.arrayBuffer()));
        result.materializations = bytes?.length ?? 0;
        const owned = bytes?.map(value => new Blob([value], { type: 'audio/wav' })) ?? first.pieces.map(piece => piece.audio);
        for (let revision = 1; revision <= 160; revision++) {
          result.at = revision; phase = 'put';
          const outgoing = mode === 'owned-wrapper-blob' ? owned.map(blob => new Blob([blob], { type: blob.type }))
            : mode === 'owned-cloned-blob' ? structuredClone(owned)
            : mode === 'owned-buffer-new-blob' ? bytes.map(value => new Blob([value], { type: 'audio/wav' })) : owned;
          await update(db, revision, outgoing);
          phase = 'cached-hash';
          if (JSON.stringify(await Promise.all(owned.map(hash))) !== JSON.stringify(result.expected)) throw Error('CACHED_BYTES_CHANGED');
          phase = 'readback'; const saved = await read(db);
          if (saved.revision !== revision || saved.pieces.some(piece => !(piece.audio instanceof Blob) || piece.audio.type !== 'audio/wav')) throw Error('TYPE_OR_REVISION_CHANGED');
          if (JSON.stringify(await Promise.all(saved.pieces.map(piece => hash(piece.audio)))) !== JSON.stringify(result.expected)) throw Error('SAVED_BYTES_CHANGED');
          result.completed++; result.checks += 16;
        }
        result.passed = true;
      } catch (error) { result.passed = false; result.failure = { phase, name: error.name, message: error.message }; }
      finally { result.elapsedMs = Math.round(performance.now() - started); db.close(); }
    }
    return cases;
  });
  report.growing = await page.evaluate(async () => {
    const hash = async blob => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer()))].map(value => value.toString(16).padStart(2, '0')).join('');
    const cases = [];
    for (const mode of ['growing-same-tx-control', 'growing-owned-same-blob', 'growing-owned-cloned-blob']) {
      const name = 'fictional-cache-' + mode, cache = new Map(), started = performance.now(), snapshots = [];
      const result = { mode, name, completed: 0, checks: 0, materializations: 0, expected: [], expectedRevision: 208 }; cases.push(result);
      const db = await new Promise((resolve, reject) => { const req = indexedDB.open(name, 1); req.onupgradeneeded = () => {
        req.result.createObjectStore('sessions', { keyPath: 'id' }); req.result.createObjectStore('chunks', { keyPath: 'id' }); };
        req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
      const read = () => new Promise((resolve, reject) => { const tx = db.transaction('sessions'), req = tx.objectStore('sessions').get('session-a');
        req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
      const mutate = (piece, chunk) => new Promise((resolve, reject) => { const tx = db.transaction(chunk ? ['sessions', 'chunks'] : ['sessions'], 'readwrite'), table = tx.objectStore('sessions'); let failure;
        const req = table.get('session-a'); req.onsuccess = () => {
          const row = structuredClone(req.result ?? { id: 'session-a', revision: 0, pieces: [] });
          if (!mode.endsWith('control')) for (const old of row.pieces) { const owned = cache.get(old.id); if (!owned) throw Error('CACHE_MISS'); old.audio = mode.includes('cloned') ? structuredClone(owned) : owned; }
          if (piece) row.pieces.push(piece); row.revision++; if (row.pieces.length) row.pieces.at(-1).state = row.revision % 2 ? 'sending' : 'sent';
          snapshots.push(structuredClone(row)); const put = table.put(row); put.onerror = () => { failure = put.error; };
          if (chunk) { const add = tx.objectStore('chunks').add(chunk); add.onerror = () => { failure = add.error; }; }
        }; req.onerror = () => { failure = req.error; }; tx.oncomplete = resolve; tx.onabort = () => reject(failure ?? tx.error);
      });
      let phase = 'append';
      try {
        for (let sequence = 1; sequence <= 16; sequence++) {
          const audio = new Blob([new Uint8Array(64044).fill(sequence + 21)], { type: 'audio/wav' }); result.expected.push(await hash(audio));
          phase = 'append'; await mutate({ id: 'pcm-' + sequence, audio, state: 'ready' },
            { id: 'native-' + sequence, audio: new Blob([new Uint8Array(sequence % 2 ? 51976 : 56666).fill(sequence)], { type: 'audio/webm; codecs=opus' }) }); result.completed++;
          if (!mode.endsWith('control')) {
            phase = 'once-materialize'; const saved = (await read()).pieces.at(-1);
            cache.set(saved.id, new Blob([await saved.audio.arrayBuffer()], { type: saved.audio.type })); result.materializations++;
          }
          for (let rewrite = 0; rewrite < 12; rewrite++) {
            phase = 'rewrite'; await mutate(); result.completed++;
            phase = 'readback'; const saved = await read();
            if (JSON.stringify(await Promise.all(saved.pieces.map(piece => hash(piece.audio)))) !== JSON.stringify(result.expected)) throw Error('SAVED_BYTES_CHANGED');
            if (!mode.endsWith('control') && JSON.stringify(await Promise.all([...cache.values()].map(hash))) !== JSON.stringify(result.expected)) throw Error('CACHE_BYTES_CHANGED');
            result.checks += saved.pieces.length * (mode.endsWith('control') ? 1 : 2);
          }
        }
        result.passed = true;
      } catch (error) { result.passed = false; result.failure = { phase, name: error.name, message: error.message }; }
      finally { result.elapsedMs = Math.round(performance.now() - started); result.snapshots = snapshots.length; db.close(); }
    }
    return cases;
  });
  await context.close(); context = null; page = await open();
  report.reopened = await page.evaluate(async cases => {
    const output = [];
    for (const item of cases.filter(row => row.passed)) {
      const db = await new Promise((resolve, reject) => { const req = indexedDB.open(item.name, 1); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
      try {
        const row = await new Promise((resolve, reject) => { const tx = db.transaction('sessions'), req = tx.objectStore('sessions').get('session-a'); req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
        const hashes = await Promise.all(row.pieces.map(async piece => [...new Uint8Array(await crypto.subtle.digest('SHA-256', await piece.audio.arrayBuffer()))].map(value => value.toString(16).padStart(2, '0')).join('')));
        output.push({ mode: item.mode, revision: row.revision, passed: row.revision === (item.expectedRevision ?? 160) && JSON.stringify(hashes) === JSON.stringify(item.expected) });
      } finally { db.close(); }
    }
    return output;
  }, [...report.cases, ...report.growing]);
  for (const item of [...report.cases, ...report.growing].filter(row => !row.mode.endsWith('control'))) assert.equal(item.passed, true, JSON.stringify(item));
  assert.ok(report.reopened.every(item => item.passed)); assert.equal(report.external.length, 0); assert.equal(report.errors.length, 0);
  report.passed = true;
});
