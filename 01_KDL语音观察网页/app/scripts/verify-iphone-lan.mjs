import assert from 'node:assert/strict';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { X509Certificate, createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { appRoot, hash, validateManifest } from './files.mjs';
import { ipv4, lanBoundary, allowedPeer } from './serve-iphone-lan.mjs';

const evidence = resolve(appRoot, 'evidence/m012-iphone-lan');
const info = JSON.parse(await readFile(resolve(evidence, 'certificate-info.json'), 'utf8'));
const runtime = JSON.parse((await readFile(resolve(evidence, 'runtime.stdout.log'), 'utf8')).trim());
const ca = await readFile(resolve(dirname(info.configPath), 'root.crt'));
const leaf = new X509Certificate(await readFile(resolve(dirname(info.configPath), 'server.crt')));
const manifest = validateManifest(JSON.parse(await readFile(resolve(appRoot, 'dist-local/build-manifest.json'), 'utf8')));
const report = { checkedAt: new Date().toISOString(), runtime, checks: [], browserErrors: [], limitations: [
  'Connections are verified from the hosting PC; iPhone reachability and router client isolation remain untested.',
  'Browser render uses isolated desktop Chrome with only this leaf SPKI pinned; no operating-system trust settings are changed.',
  'No physical microphone, iPhone, or user browser data is accessed. iPhone certificate installation, recording, audibility and recovery await human testing.'
] };
const check = (name, pass, details) => { report.checks.push({ name, passed: !!pass, ...(details === undefined ? {} : { details }) }); assert(pass, name); };
function request(url, { path, method = 'GET', headers = {} } = {}) {
  const target = new URL(url), secure = target.protocol === 'https:';
  return new Promise((done, fail) => {
    const req = (secure ? httpsRequest : httpRequest)({ hostname: target.hostname, port: target.port, path: path || target.pathname, method, headers,
      ...(secure ? { ca, rejectUnauthorized: true, servername: '' } : {}), agent: false }, response => {
      const bytes = []; const authorized = secure ? response.socket.authorized : null;
      response.on('data', part => bytes.push(part)); response.on('end', () => done({ status: response.statusCode, headers: response.headers, bytes: Buffer.concat(bytes), authorized }));
      response.on('error', fail);
    });
    req.on('error', fail); req.setTimeout(5000, () => req.destroy(new Error('LAN request timed out'))); req.end();
  });
}

const boundary = lanBoundary(info.address);
check('current LAN address, mask and certificate agree', runtime.address === info.address && runtime.netmask === boundary.netmask && leaf.checkIP(info.address));
check('same subnet accepted; loopback, VPN and adjacent subnet rejected', allowedPeer('192.168.1.80', boundary) && !allowedPeer('192.168.2.80', boundary) && !allowedPeer('127.0.0.1', boundary) && !allowedPeer('198.18.0.1', boundary));
check('malformed and unassigned or public bindings rejected', ipv4('192.168.001.24') === null && ipv4('256.0.0.1') === null);
assert.throws(() => lanBoundary('8.8.8.8')); assert.throws(() => lanBoundary('192.168.2.200', {}));
const home = await request(runtime.recordingUrl);
check('HTTPS chain and IP SAN verified with explicit root and no TLS bypass', home.status === 200 && home.authorized === true && hash(home.bytes) === manifest.files['local-recording.html']);
check('microphone and blob playback permitted; network writes denied by page policy', home.headers['permissions-policy'].includes('microphone=(self)') && home.headers['content-security-policy'].includes('media-src blob:') && home.headers['content-security-policy'].includes("connect-src 'none'"));
let assetCount = 0;
for (const [name, sha] of Object.entries(manifest.files)) {
  const result = await request(new URL(name, runtime.recordingUrl));
  assert(result.status === 200 && result.authorized && hash(result.bytes) === sha && result.headers['x-kdl-build-sha256'] === manifest.sha256, name); assetCount++;
}
check('every published recording asset matches the existing build', assetCount === 59, { matchedAssets: assetCount, buildSha256: manifest.sha256 });
const setup = await request(runtime.setupUrl), profile = await request(new URL('kdl-lan-test.mobileconfig', runtime.setupUrl)), cert = await request(new URL('kdl-lan-test-root.cer', runtime.setupUrl));
check('setup guide has resolved links and forbids microphone', setup.status === 200 && !setup.bytes.toString().includes('{{') && setup.bytes.toString().includes(runtime.recordingUrl) && setup.headers['permissions-policy'].includes('microphone=()'));
check('profile download and public root certificate have the expected MIME and fingerprint', profile.status === 200 && profile.headers['content-type'] === 'application/x-apple-aspen-config' && cert.status === 200 && hash(cert.bytes).toUpperCase() === info.fingerprintSha256);
await writeFile(resolve(evidence, 'served-profile.mobileconfig'), profile.bytes);
check('HTTPS supports HEAD without a body', (await request(runtime.recordingUrl, { method: 'HEAD' })).bytes.length === 0);
for (const url of [runtime.setupUrl, runtime.recordingUrl]) {
  check(`${url} rejects writes and foreign Host`, (await request(url, { method: 'POST' })).status === 405 && (await request(url, { headers: { Host: 'example.com' } })).status === 403);
  for (const path of ['/server.key', '/server-config.json', '/root.crt', '/.co-creation/workflow.json', '/%2e%2e/server.key', '/audio-check.html']) assert.equal((await request(url, { path })).status, 404, path);
}
check('private files and desktop diagnostics are absent from both servers', true);
check('HTTP setup does not serve recording modules or its HTML', (await request(runtime.setupUrl, { path: '/local-recording.html' })).status === 404 && (await request(runtime.setupUrl, { path: '/recording/media-recorder.mjs' })).status === 404);
const desktop = await request('http://127.0.0.1:4183/');
check('desktop recording entry remains on the same unchanged build', desktop.status === 200 && hash(desktop.bytes) === manifest.files['local-recording.html']);
const accepted = JSON.parse(await readFile(resolve(appRoot, 'dist/build-manifest.json'), 'utf8'));
check('accepted Demo build remains unchanged', accepted.sha256 === '4df80122c5b89723e9af54f4437ab6c8ecd7f50f00aa5051ea06338f888b50f4');

const spki = createHash('sha256').update(leaf.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const browser = await chromium.launch({ executablePath: 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: [`--ignore-certificate-errors-spki-list=${spki}`] });
try {
  const qrPage = await browser.newPage();
  await qrPage.setContent(await readFile(resolve(evidence, 'iphone-setup-qr.svg'), 'utf8'));
  await qrPage.locator('svg').screenshot({ path: resolve(evidence, 'iphone-setup-qr.png') }); await qrPage.close();
  for (const width of [320, 390]) {
    const context = await browser.newContext({ viewport: { width, height: 844 }, reducedMotion: 'reduce', isMobile: true, hasTouch: true });
    await context.addInitScript(() => { window.__micCalls = 0; if (navigator.mediaDevices) navigator.mediaDevices.getUserMedia = async () => { window.__micCalls++; throw new Error('Physical microphone is excluded from LAN setup verification'); }; });
    const page = await context.newPage(); page.on('pageerror', error => report.browserErrors.push(error.message));
    await page.goto(runtime.setupUrl); await page.locator('h1').waitFor();
    check(`setup guide fits ${width}px viewport`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: resolve(evidence, `setup-${width}.png`), fullPage: true });
    await page.goto(runtime.recordingUrl);
    await page.waitForFunction(() => document.querySelector('[data-testid="page-viewport"]')?.dataset.phase === 'empty');
    check(`HTTPS entry at ${width}px is a secure context with recording APIs and no automatic mic request`, await page.evaluate(() => isSecureContext && !!navigator.mediaDevices?.getUserMedia && !!window.MediaRecorder && !!navigator.locks && window.__micCalls === 0));
    check(`recording page fits ${width}px viewport`, await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.screenshot({ path: resolve(evidence, `recording-${width}.png`) });
    await context.close();
  }
  check('browser loads without uncaught page errors', report.browserErrors.length === 0);
} finally { await browser.close(); }
report.passed = true;
await writeFile(resolve(evidence, 'verification.json'), JSON.stringify(report, null, 2));
console.log(JSON.stringify({ passed: true, checks: report.checks.length, assets: assetCount, setupUrl: runtime.setupUrl, recordingUrl: runtime.recordingUrl, limitations: report.limitations }));
