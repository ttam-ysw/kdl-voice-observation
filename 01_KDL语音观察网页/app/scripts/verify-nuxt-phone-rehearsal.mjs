// Preflight over the real LAN origin; desktop Chromium is not an Android/iOS result.
import assert from 'node:assert/strict';
import http from 'node:http';
import https from 'node:https';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { createHash, X509Certificate, randomUUID } from 'node:crypto';
import { appRoot } from './files.mjs';
import { browserDependencies } from '../tests/m028/online-browser-fixture.mjs';

const receiptPath = process.argv.find(arg => arg.startsWith('--receipt='))?.slice(10);
if (!receiptPath) throw Error('PRIVATE_PHONE_RECEIPT_REQUIRED');
const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
const origin = receipt.origin, privateRoot = dirname(receiptPath);
assert.match(origin, /^https:\/\/192\.168\.\d{1,3}\.\d{1,3}:4297$/);
assert.equal(receipt.paidServicesEnabled, false);
const ca = await readFile(join(privateRoot, 'root.crt'));
const leaf = new X509Certificate(await readFile(join(privateRoot, 'server.crt')));
const output = resolve(appRoot, 'evidence/phone-rehearsal-20261018', 'preflight-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(output, { recursive: true });
const checks = [], errors = [], external = [];
const check = (name, value) => { checks.push({ name, passed: !!value }); assert.ok(value, name); };
const sourceFiles = ['scripts/nuxt-phone-rehearsal.mts', 'scripts/verify-nuxt-phone-rehearsal.mjs',
  'scripts/open-nuxt-phone-rehearsal.mjs', 'scripts/enable-nuxt-phone-test-firewall.ps1', 'tsconfig.phone-rehearsal.json'];
const fingerprints = async () => Object.fromEntries(await Promise.all(sourceFiles.map(async name =>
  [name, createHash('sha256').update(await readFile(resolve(appRoot, name))).digest('hex')])));
const sourceBefore = await fingerprints();
const settled = page => page.waitForFunction(() => document.getAnimations()
  .filter(animation => animation.effect?.getTiming().iterations !== Infinity)
  .every(animation => animation.playState !== 'running'));
function request(method, path, { token, csrf, json, headers = {}, plain = false, trusted = true } = {}) {
  const url = new URL(path, plain ? receipt.setupUrl : origin), body = json === undefined ? undefined : Buffer.from(JSON.stringify(json));
  return new Promise((done, reject) => {
    const req = (plain ? http : https).request(url, { method, agent: false, ...(plain ? {} : { ca: trusted ? ca : undefined, rejectUnauthorized: true }),
      headers: { ...(plain ? {} : { origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1' }),
        ...(token ? { cookie: 'kdl_team=' + token } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}),
        ...(body ? { 'content-type': 'application/json', 'content-length': body.length } : {}), ...headers }, timeout: 10000,
    }, res => { const parts = []; res.on('data', part => parts.push(part)); res.on('error', reject);
      res.on('end', () => { const bytes = Buffer.concat(parts); let data; try { data = JSON.parse(bytes.toString()); } catch {}
        done({ status: res.statusCode, headers: res.headers, bytes, data }); }); });
    req.on('error', reject); req.on('timeout', () => req.destroy(Error('PHONE_PREFLIGHT_TIMEOUT'))); req.end(body);
  });
}
const credentials = Object.fromEntries(Object.entries(receipt.accounts).map(([role, account]) =>
  [role, { ...account, token: new URLSearchParams(new URL(account.pairedUrl).hash.slice(1)).get('member') }]));
const safe = value => Object.values(credentials).reduce((text, account) => text.replaceAll(account.token, '[redacted]'), String(value))
  .replace(/([#?&]member=)[^\s)]+/g, '$1[redacted]').replace(/kdl_team=[^\s;]+/g, 'kdl_team=[redacted]');
let browser;
try {
  const download = await request('GET', '/', { plain: true });
  check('certificate setup page reachable on LAN without credentials', download.status === 200 && download.bytes.toString().includes('真实收费服务关闭'));
  check('public setup never contains account tokens or server private key', Object.values(credentials).every(account => !download.bytes.includes(account.token)) && !download.bytes.includes('PRIVATE KEY'));
  const der = await request('GET', '/kdl-lan-test-root.cer', { plain: true });
  const root = new X509Certificate(der.bytes);
  check('downloaded CA matches generated fingerprint', der.status === 200 && root.fingerprint256 === receipt.certificateFingerprintSha256);
  const profile = await request('GET', '/kdl-lan-test.mobileconfig', { plain: true });
  check('iOS profile contains only a removable root certificate', profile.status === 200 && profile.bytes.toString().includes('com.apple.security.root')
    && profile.bytes.toString().includes('<key>PayloadRemovalDisallowed</key><false/>') && !/com\.apple\.(?:vpn|mdm)/i.test(profile.bytes.toString()));
  check('setup rejects unexpected host', (await request('GET', '/', { plain: true, headers: { host: 'example.invalid' } })).status === 403);
  check('setup rejects writes', (await request('POST', '/', { plain: true })).status === 405);
  check('setup does not serve private receipt', (await request('GET', '/phone-runtime.private.json', { plain: true })).status === 404);
  const health = await request('GET', '/healthz');
  check('LAN TLS verifies chain and IP without an insecure bypass', health.status === 200 && health.data.ok === true);
  let untrustedFailed = false; try { await request('GET', '/healthz', { trusted: false }); } catch { untrustedFailed = true; }
  check('missing CA trust rejects the TLS connection', untrustedFailed);
  check('ASR readiness remains disabled while application health is healthy', (await request('GET', '/readyz')).status === 503);
  const sessions = {}, classrooms = {};
  for (const role of ['admin', 'android', 'iphone']) {
    const account = credentials[role], token = account.token;
    const paired = await request('POST', '/m025-connect', { json: { token } });
    check(role + ' account pairs with secure HttpOnly cookie', paired.status === 200 && paired.headers['set-cookie'].some(value => value.includes('HttpOnly') && value.includes('Secure')));
    const session = await request('GET', '/api/online/session', { token }); sessions[role] = session.data;
    check(role + ' account identity and role match', session.status === 200 && session.data.member.id === account.id && session.data.member.role === (role === 'admin' ? 'admin' : 'observer'));
    const details = await request('GET', '/api/online/classes/' + receipt.classId, { token }); classrooms[role] = details.data.classroom;
    check(role + ' account sees the same fictional classroom', details.status === 200 && details.data.classroom.id === receipt.classId && details.data.classroom.students.length === 10);
    if (role !== 'admin') check(role + ' has five assigned students', details.data.classroom.assignments.filter(row => row.memberId === account.id).length === 5);
    const asr = await request('POST', '/api/v1/asr/jobs', { token, csrf: session.data.csrfToken, json: {} });
    check(role + ' paid ASR reservation is denied before dispatch', asr.status >= 400 && asr.data?.error?.code === 'ASR_DISABLED');
  }
  check('two phone accounts have separate credentials', credentials.android.token !== credentials.iphone.token);
  const androidIds = classrooms.android.assignments.filter(row => row.memberId === credentials.android.id).map(row => row.studentId);
  const iphoneIds = classrooms.iphone.assignments.filter(row => row.memberId === credentials.iphone.id).map(row => row.studentId);
  check('phone assignments do not overlap', androidIds.every(id => !iphoneIds.includes(id)));
  check('unpaired API access is rejected', (await request('GET', '/api/online/workspace')).status === 401);
  const payload = { operationId: randomUUID(), expectedRevision: (await request('GET', '/api/online/workspace', { token: credentials.android.token })).data.revision,
    command: 'setRole', payload: { memberId: credentials.android.id, role: 'admin' } };
  check('invalid CSRF cannot mutate classroom state', (await request('POST', '/api/online/commands', { token: credentials.android.token, csrf: '0'.repeat(64), json: payload })).status >= 400);
  const deniedRole = await request('POST', '/api/online/commands', { token: credentials.android.token, csrf: sessions.android.csrfToken, json: payload });
  check('observer cannot promote itself to administrator', deniedRole.status === 403);
  const fusion = await request('GET', '/api/fusion/config', { token: credentials.android.token });
  check('analysis config is explicitly fictional and disabled', fusion.status === 200 && fusion.data.modelRoute === 'disabled' && fusion.data.dataClass === 'fictional');
  const analysisDenied = await request('POST', '/api/fusion/classes', { token: credentials.android.token, csrf: sessions.android.csrfToken, json: {} });
  check('analysis writes are rejected by disabled adapter', analysisDenied.status === 503 && analysisDenied.data?.error?.code === 'PHONE_TEST_CLOUD_DISABLED');
  const { chromium, executablePath } = browserDependencies();
  const spki = createHash('sha256').update(leaf.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
  browser = await chromium.launch({ executablePath, headless: true, args: ['--no-proxy-server', '--ignore-certificate-errors-spki-list=' + spki,
    '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] });
  for (const role of ['android', 'iphone']) {
    const context = await browser.newContext({ viewport: { width: role === 'android' ? 390 : 430, height: 844 }, isMobile: true, hasTouch: true, ignoreHTTPSErrors: false });
    const page = await context.newPage(); page.on('pageerror', error => errors.push(safe(error.message)));
    page.on('request', req => { if (new URL(req.url()).origin !== origin) external.push(new URL(req.url()).origin); });
    await page.goto(credentials[role].pairedUrl); await page.waitForURL(url => url.pathname.startsWith('/app'));
    await page.waitForLoadState('networkidle'); await page.getByTestId('online-card-' + receipt.classId).waitFor(); await settled(page);
    check(role + ' account reaches the actual Nuxt workbench', new URL(page.url()).pathname.startsWith('/app'));
    check(role + ' browser has a secure microphone-capable context', await page.evaluate(() => isSecureContext && !!navigator.mediaDevices?.getUserMedia && !!window.MediaRecorder));
    await page.getByTestId('online-card-' + receipt.classId).click(); await page.getByTestId('online-own-deck').waitFor();
    await page.waitForURL(url => url.pathname === '/app/classes/' + receipt.classId);
    await page.waitForFunction(() => {
      const deck = document.querySelector('[data-testid="online-own-deck"]');
      return deck?.getAttribute('data-motion-state') === 'idle' && deck.querySelectorAll('.online-student-fan > button:not([hidden])').length === 5;
    });
    await settled(page);
    await page.getByTestId('online-go').waitFor({ state: 'visible' });
    check(role + ' student deck renders five actual cards after its entrance', await page.locator('[data-testid="online-own-deck"] .online-student-fan > button:not([hidden])').count() === 5);
    check(role + ' classroom renders its existing GO control', await page.getByTestId('online-go').isVisible());
    await page.screenshot({ path: join(output, role + '-account-desktop-chromium.png') });
    await context.storageState({ path: join(privateRoot, role + '-preflight-browser-state.private.json'), indexedDB: true });
    await context.close();
  }
  // Use a separate private class for generated audio. The phones' public class stays empty.
  const adminToken = credentials.admin.token;
  const adminCommand = async (command, payload) => {
    const workspace = await request('GET', '/api/online/workspace', { token: adminToken });
    const result = await request('POST', '/api/online/commands', { token: adminToken, csrf: sessions.admin.csrfToken,
      json: { operationId: randomUUID(), expectedRevision: workspace.data.revision, command, payload } });
    assert.equal(result.status, 200, command + ':' + result.data?.error?.code); return result.data.result;
  };
  const workspace = (await request('GET', '/api/online/workspace', { token: adminToken })).data;
  let automatic = workspace.classes.find(row => row.title === '自动检查专用（合成音频）');
  if (!automatic) {
    const roster = workspace.rosters[0];
    automatic = await adminCommand('createClass', { title: '自动检查专用（合成音频）', rosterId: roster.id, studentIds: roster.students.slice(0, 2).map(row => row.id),
      plannedStartAt: new Date(Date.now() - 60000).toISOString(), plannedEndAt: new Date(Date.now() + 3600000).toISOString(), indicatorIds: ['U001'], visibility: 'private' });
    await adminCommand('joinClass', { classId: automatic.id });
    await adminCommand('claimStudents', { classId: automatic.id, studentIds: roster.students.slice(0, 2).map(row => row.id) });
  }
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, permissions: ['microphone'], ignoreHTTPSErrors: false });
  const page = await context.newPage(); page.on('pageerror', error => errors.push(safe(error.message)));
  await page.goto(credentials.admin.pairedUrl); await page.waitForURL(url => url.pathname.startsWith('/app'));
  await page.waitForLoadState('networkidle'); await page.goto(origin + '/app/management'); await page.getByTestId('online-create-class').waitFor(); await settled(page);
  check('administrator management is usable on the actual Nuxt page', await page.getByTestId('online-rosters').isVisible());
  await page.goto(origin + '/app/classes/' + automatic.id); await page.getByTestId('online-go').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="recorder"]')?.getAttribute('data-phase') === 'ready');
  const control = page.getByTestId('record-button'); await control.focus(); await page.keyboard.down(' ');
  await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
  await page.waitForTimeout(1400); await page.keyboard.up(' ');
  const play = page.locator('[data-testid^="play-"]').last(); await play.waitFor();
  const pendingId = await page.locator('[data-pending-id]').last().getAttribute('data-pending-id');
  check('generated short recording retains a playable pending original', !!pendingId && await play.isVisible());
  await play.click();
  await page.waitForFunction(() => [...document.querySelectorAll('[data-testid^="play-"]')].some(button => button.getAttribute('aria-pressed') === 'true'));
  check('pending original audio plays without an ASR result', true);
  await play.click(); await page.screenshot({ path: join(output, 'synthetic-audio-private-class.png') });
  await page.reload(); await page.getByTestId('online-go').waitFor(); await page.getByTestId('online-go').click();
  await page.locator('[data-pending-id="' + pendingId + '"]').waitFor();
  check('reload restores the same pending recording identifier', await page.locator('[data-pending-id="' + pendingId + '"]').count() === 1);
  check('reload retains the original playback control', await page.locator('[data-pending-id="' + pendingId + '"] [data-testid^="play-"]').isVisible());
  await context.storageState({ path: join(privateRoot, 'admin-preflight-browser-state.private.json'), indexedDB: true });
  await context.close();
  const main = (await request('GET', '/api/online/classes/' + receipt.classId, { token: credentials.android.token })).data.classroom;
  check('preflight leaves both phone accounts without active recording leases', !main.captureLeases.some(row => row.active));
  check('preflight leaves both phone observation states unstarted', main.members.filter(row => [credentials.android.id, credentials.iphone.id].includes(row.memberId)).every(row => row.observation.state === 'joined'));
  const final = (await request('GET', '/status.json', { plain: true })).data;
  check('real providers remain unconfigured and guard is never invoked', final.configuredRealProviders === 0 && final.providerGuardInvocations === 0 && final.paidServicesEnabled === false);
  check('all deliberate ASR requests are rejected before dispatch', final.counters.rejectedAsrRequests >= 3);
  check('actual Nitro served the browser and account API requests', final.counters.nitroRequests > 0);
  check('browser pages raise no JavaScript errors', errors.length === 0);
  check('phone-role browser pages make no external requests', external.length === 0);
  const sourceAfter = await fingerprints();
  check('tested setup and harness sources remain unchanged during preflight', JSON.stringify(sourceBefore) === JSON.stringify(sourceAfter));
  await writeFile(join(output, 'result.json'), JSON.stringify({ at: new Date().toISOString(), passed: true, checks, errors, external,
    sourceBefore, sourceAfter,
    status: final, realAndroid: 'NOT_RUN', realIPhone: 'NOT_RUN', actualMicrophone: 'NOT_RUN', providerBilling: 'DISABLED',
    browserEvidence: 'Desktop Chromium with generated microphone; separate private preflight class' }, null, 2) + '\n');
  console.log(JSON.stringify({ output, passed: checks.length, frontendSha256: receipt.frontendSha256, realDevices: 'NOT_RUN' }));
} catch (error) {
  for (const [index, page] of (browser?.contexts().flatMap(context => context.pages()) ?? []).entries())
    await page.screenshot({ path: join(output, 'failure-page-' + index + '.png') }).catch(() => {});
  await writeFile(join(output, 'failure.json'), JSON.stringify({ at: new Date().toISOString(), checks, errors, external, error: safe(error) }, null, 2) + '\n');
  console.error(JSON.stringify({ output, error: safe(error), passed: checks.filter(row => row.passed).length })); process.exitCode = 1;
} finally { await browser?.close(); }
