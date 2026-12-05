import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';

const require = createRequire(import.meta.url);
const { webkit } = require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const evidence = resolve('evidence/interview-deep-20261024/webkit-http-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(evidence, { recursive: true });
const server = createServer(async (req, res) => {
  const pieces = []; for await (const part of req) pieces.push(part); const received = Buffer.concat(pieces);
  const body = Buffer.from(req.url === '/' ? '<!doctype html><title>Local HTTP diagnostic</title>' : JSON.stringify(req.url?.startsWith('/echo') ? { bytes: received.length, type: req.headers['content-type'], first: received[0], last: received.at(-1) } : { fixture: true }));
  const headers = { 'Content-Type': req.url === '/' ? 'text/html' : 'application/json' };
  if (req.url?.includes('length')) headers['Content-Length'] = body.length;
  if (req.url?.includes('close')) headers.Connection = 'close';
  res.writeHead(200, headers); res.end(body);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = 'http://127.0.0.1:' + server.address().port;
const browser = await webkit.launch({ executablePath: 'C:/Users/30878/AppData/Local/ms-playwright/webkit-2336/Playwright.exe', headless: true });
const report = { scope: 'LOCAL_HTTP_ONLY_NO_PRODUCT_CODE', cases: [] };
try {
  for (const persistent of process.env.WEBKIT_DIAGNOSTIC_HTTP_BRIDGE_ONLY ? [true] : [false, true]) for (const routing of process.env.WEBKIT_DIAGNOSTIC_HTTP_BRIDGE_ONLY ? ['bridge'] : [false, true, 'bridge']) {
    const context = persistent ? await webkit.launchPersistentContext(resolve('../..', '.tmp-interview-webkit-http-' + Date.now()), { executablePath: 'C:/Users/30878/AppData/Local/ms-playwright/webkit-2336/Playwright.exe', headless: true }) : await browser.newContext();
    if (routing) await context.route('**/*', async route => routing === 'bridge' ? route.fulfill({ response: await route.fetch() }) : route.continue());
    const page = await context.newPage(); await page.goto(origin);
    for (const readMode of ['json', 'stream', 'stream-no-store']) for (const path of ['/chunked', '/length', '/length-close']) {
      const results = await page.evaluate(async ({ path, readMode }) => {
        const start = performance.now(), response = await fetch(path, readMode.endsWith('no-store') ? { credentials: 'same-origin', redirect: 'error', cache: 'no-store', headers: { 'x-kdl-request': '1' } } : undefined), headers = performance.now();
        let value;
        if (readMode === 'json') value = await response.json();
        else { const reader = response.body.getReader(); let bytes = 0; while (true) { const result = await reader.read(); if (result.done) break; bytes += result.value.length; } reader.releaseLock(); value = { bytes }; }
        return { headersMs: headers - start, totalMs: performance.now() - start, value };
      }, { path, readMode });
      report.cases.push({ persistent, routing, readMode, path, ...results });
    }
    for (const payload of ['blob', 'bytes']) {
      const results = await page.evaluate(async payload => {
        const bytes = new Uint8Array(4096).fill(7), type = 'audio/webm; codecs=opus', body = payload === 'blob' ? new Blob([bytes], { type }) : bytes;
        return await (await fetch('/echo-length', { method: 'PUT', headers: { 'content-type': type }, body })).json();
      }, payload);
      report.cases.push({ persistent, routing, payload, ...results });
    }
    await context.close();
  }
} finally {
  await browser.close(); await new Promise(done => server.close(done));
  await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify({ evidence, ...report }));
}
