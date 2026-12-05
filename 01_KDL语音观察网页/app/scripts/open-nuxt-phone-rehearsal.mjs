// Desktop review of the same isolated LAN service. Phone browsers do not get this frame.
import assert from 'node:assert/strict';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve, join } from 'node:path';
import { createHash, X509Certificate } from 'node:crypto';
import { browserDependencies } from '../tests/m028/online-browser-fixture.mjs';
import { installNuxtPhonePreview } from './phone-preview-frame.mjs';
import { appRoot } from './files.mjs';

const receiptPath = process.argv.find(arg => arg.startsWith('--receipt='))?.slice(10);
if (!receiptPath) throw Error('PRIVATE_PHONE_RECEIPT_REQUIRED');
const receipt = JSON.parse(await readFile(receiptPath, 'utf8'));
assert.equal(receipt.paidServicesEnabled, false);
const privateRoot = dirname(receiptPath), leaf = new X509Certificate(await readFile(join(privateRoot, 'server.crt')));
assert.ok(leaf.checkIP(new URL(receipt.origin).hostname));
const spki = createHash('sha256').update(leaf.publicKey.export({ type: 'spki', format: 'der' })).digest('base64');
const { chromium, executablePath } = browserDependencies(), contexts = [], pages = [];
const directory = resolve(appRoot, 'evidence/phone-rehearsal-20261018', 'desktop-review-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(directory, { recursive: true });
for (const [role, key, target, ready, x] of [
  ['observer', 'android', '/app/classes/' + receipt.classId, 'online-go', 20],
  ['administrator', 'admin', '/app/management', 'online-create-class', 620],
]) {
  const context = await chromium.launchPersistentContext(join(privateRoot, 'desktop-' + role + '-browser'), { executablePath,
    headless: false, viewport: null, ignoreHTTPSErrors: false,
    args: ['--no-proxy-server', '--ignore-certificate-errors-spki-list=' + spki, '--window-size=580,1000', '--window-position=' + x + ',20'],
  });
  contexts.push(context); await context.addInitScript(installNuxtPhonePreview, role);
  const page = context.pages()[0] ?? await context.newPage(); pages.push(page);
  await page.goto(receipt.accounts[key].pairedUrl); await page.waitForURL(url => url.pathname.startsWith('/app'));
  await page.waitForLoadState('networkidle');
  await page.goto(receipt.origin + target); await page.getByTestId(ready).waitFor();
  if (role === 'observer') await page.waitForFunction(() => {
    const deck = document.querySelector('[data-testid="online-own-deck"]');
    return deck?.getAttribute('data-motion-state') === 'idle' && deck.querySelectorAll('.online-student-fan > button:not([hidden])').length === 5;
  });
  await page.waitForFunction(() => document.getAnimations().filter(animation => animation.effect?.getTiming().iterations !== Infinity).every(animation => animation.playState !== 'running'));
  const framed = await page.evaluate(() => document.documentElement.dataset.kdlPreview);
  assert.equal(framed, role); await page.screenshot({ path: join(directory, role + '.png') });
}
await writeFile(join(directory, 'result.json'), JSON.stringify({ at: new Date().toISOString(), origin: receipt.origin, classId: receipt.classId,
  paidServicesEnabled: false, profilesPrivate: true, topLevelPages: true, centeredPhoneFrames: true,
  pages: pages.map((page, i) => ({ role: i ? 'administrator' : 'observer', url: page.url() })) }, null, 2) + '\n');
console.log(JSON.stringify({ pid: process.pid, output: directory, opened: ['observer', 'administrator'], origin: receipt.origin }));
const close = async () => { await Promise.all(contexts.map(context => context.close().catch(() => {}))); };
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void close(); });
