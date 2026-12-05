import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
const require = createRequire(import.meta.url);
const { webkit } = require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const evidence = resolve('evidence/interview-deep-20261024/webkit-index-' + new Date().toISOString().replace(/[:.]/g, '-'));
const profile = resolve('../..', '.tmp-interview-webkit-index-' + Date.now());
await mkdir(evidence, { recursive: true }); await mkdir(profile, { recursive: true });
const server = createServer((_req, res) => res.end('<!doctype html><title>Native IDB metadata diagnostic</title>'));
await new Promise(done => server.listen(0, '127.0.0.1', done));
const context = await webkit.launchPersistentContext(profile, { executablePath: 'C:/Users/30878/AppData/Local/ms-playwright/webkit-2336/Playwright.exe', headless: true, env: { ...process.env, TEMP: profile, TMP: profile } });
const report = { scope: 'NATIVE_WEBKIT_INDEX_METADATA_AND_PRIMARY_BLOB_READS_ONLY' };
try {
  const page = await context.newPage(); await page.goto('http://127.0.0.1:' + server.address().port);
  report.beforeReload = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const request = indexedDB.open('fictional-index-metadata', 1); request.onupgradeneeded = () => { const chunks = request.result.createObjectStore('chunks', { keyPath: 'sequence' }); chunks.createIndex('session', 'interviewId'); }; request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    await new Promise((resolve, reject) => { const tx = db.transaction('chunks', 'readwrite'), chunks = tx.objectStore('chunks'); for (let sequence = 1; sequence <= 64; sequence++) chunks.add({ interviewId: 'fictional', sequence, startMs: (sequence - 1) * 2000, endMs: sequence * 2000, blob: new Blob([new Uint8Array(4096).fill(sequence)], { type: 'audio/webm; codecs=opus' }) }); tx.oncomplete = resolve; tx.onabort = () => reject(tx.error); });
    let reads = 0;
    for (let round = 1; round <= 40; round++) {
      const rows = await new Promise((resolve, reject) => {
        const tx = db.transaction('chunks', 'readonly'), chunks = tx.objectStore('chunks'), index = chunks.index('session'); let metadata, keys, selected = [];
        const select = () => { if (!metadata || !keys) return; if (metadata.length !== keys.length) { tx.abort(); return; } for (let i = 0; i < metadata.length; i++) if (metadata[i].sequence === round || metadata[i].sequence === round + 1) { const request = chunks.get(keys[i]); request.onsuccess = () => selected.push(request.result); } };
        const all = index.getAll('fictional'), allKeys = index.getAllKeys('fictional'); all.onsuccess = () => { metadata = all.result; select(); }; allKeys.onsuccess = () => { keys = allKeys.result; select(); };
        tx.oncomplete = () => resolve(selected); tx.onabort = () => reject(tx.error);
      });
      if (rows.length !== 2) throw Error('Wrong selection');
      for (const row of rows) { const bytes = new Uint8Array(await row.blob.arrayBuffer()); if (bytes.length !== 4096 || !bytes.every(value => value === row.sequence)) throw Error('Primary Blob changed after index read'); reads++; }
    }
    db.close(); return { metadataScans: 40, storedChunks: 64, primaryBlobReadsVerified: reads };
  });
  await page.reload();
  report.afterReload = await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => { const request = indexedDB.open('fictional-index-metadata', 1); request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error); });
    const rows = await new Promise((resolve, reject) => { const tx = db.transaction('chunks', 'readonly'), table = tx.objectStore('chunks'), values = []; for (let sequence = 1; sequence <= 64; sequence++) { const request = table.get(sequence); request.onsuccess = () => values.push(request.result); } tx.oncomplete = () => resolve(values); tx.onabort = () => reject(tx.error); });
    for (const row of rows) { const bytes = new Uint8Array(await row.blob.arrayBuffer()); if (bytes.length !== 4096 || !bytes.every(value => value === row.sequence)) throw Error('Persisted Blob lost after metadata scans/reload'); }
    db.close(); return { verifiedOriginals: rows.length };
  });
  report.status = 'PASSED';
} catch (error) { report.error = String(error.stack ?? error); process.exitCode = 1; }
finally { await context.close(); await new Promise(done => server.close(done)); await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2)); console.log(JSON.stringify({ evidence, ...report })); }
