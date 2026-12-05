import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import assert from 'node:assert/strict';

const safeText = value => String(value).replace(/([#?&](?:member|token|csrf|pageNonce|apiKey)=)[^&\s"'<>]+/gi, '$1[redacted]')
  .replace(/kdl_team=[^;\s"']+/gi, 'kdl_team=[redacted]').replace(/\b[a-f0-9]{64}\b/gi, '[redacted-hex]');
const safeUrl = value => { try { const url = new URL(value); return url.origin + url.pathname; } catch { return safeText(value).split(/[?#]/)[0]; } };

/** Passive diagnostics only. Request bodies, headers, cookies, storage and
 * session response bodies are intentionally never inspected or recorded. */
export function observePreviewPage(page, role) {
  const started = Date.now(), network = [], console = [], failed = [], navigation = [], pending = new Map();
  const elapsed = () => Date.now() - started;
  const request = request => { const row = { atMs: elapsed(), method: request.method(), url: safeUrl(request.url()), type: request.resourceType() }; pending.set(request, row); };
  const response = response => { const request = response.request(); network.push({ ...(pending.get(request) ?? { atMs: elapsed(), method: request.method(), url: safeUrl(response.url()), type: request.resourceType() }),
    status: response.status(), contentType: response.headers()['content-type'] ?? '', fromServiceWorker: response.fromServiceWorker() }); if (network.length > 800) network.shift(); };
  const finished = request => pending.delete(request);
  const failure = request => { failed.push({ ...(pending.get(request) ?? { atMs: elapsed(), method: request.method(), url: safeUrl(request.url()), type: request.resourceType() }), error: safeText(request.failure()?.errorText ?? '') }); pending.delete(request); };
  const printed = message => { console.push({ atMs: elapsed(), type: message.type(), text: safeText(message.text()).slice(0, 4000) }); if (console.length > 200) console.shift(); };
  const navigated = frame => { if (frame === page.mainFrame()) navigation.push({ atMs: elapsed(), url: safeUrl(frame.url()) }); };
  page.on('request', request); page.on('response', response); page.on('requestfinished', finished); page.on('requestfailed', failure); page.on('console', printed); page.on('framenavigated', navigated);
  return { role, page, snapshot: () => ({ role, url: safeUrl(page.url()), elapsedMs: elapsed(), navigation, resources: network, pending: [...pending.values()], requestFailed: failed, console }),
    stop() { page.off('request', request); page.off('response', response); page.off('requestfinished', finished); page.off('requestfailed', failure); page.off('console', printed); page.off('framenavigated', navigated); } };
}

export async function capturePreviewFailure({ page, observer, output, name }) {
  const diagnostic = observer?.snapshot() ?? { url: safeUrl(page.url()) };
  try {
    diagnostic.document = await page.evaluate(() => {
      const nuxt = document.querySelector('#__nuxt'), app = nuxt?.__vue_app__ ?? document.querySelector('#app')?.__vue_app__, pinia = app?.config.globalProperties.$pinia;
      const classes = pinia?._s.get('classrooms');
      return { url: location.origin + location.pathname, readyState: document.readyState, title: document.title, visibility: document.visibilityState,
        bodyText: document.body?.innerText.slice(0, 18000) ?? '', bodyChildCount: document.body?.childElementCount ?? 0,
        appPresent: !!app, rootChildCount: nuxt?.childElementCount ?? 0, route: document.querySelector('#app')?.getAttribute('data-nuxt-route'),
        visibleControls: [...document.querySelectorAll('[data-testid]')].filter(node => node.getClientRects().length && getComputedStyle(node).visibility !== 'hidden').map(node => node.getAttribute('data-testid')).slice(0, 120),
        member: classes?.member ? { id: classes.member.id, role: classes.member.role } : null,
        workspaceRevision: classes?.workspace?.revision ?? null, loading: classes?.loading ?? null, selectedId: classes?.selectedId ?? null,
        assets: performance.getEntriesByType('resource').map(entry => ({ url: new URL(entry.name).origin + new URL(entry.name).pathname, type: entry.initiatorType, startMs: entry.startTime, durationMs: entry.duration, transferSize: entry.transferSize, status: entry.responseStatus ?? null })).slice(-350),
        scripts: [...document.scripts].filter(node => node.src).map(node => new URL(node.src).origin + new URL(node.src).pathname),
      };
    });
    diagnostic.document.bodyText = safeText(diagnostic.document.bodyText);
    diagnostic.document.title = safeText(diagnostic.document.title);
    await page.screenshot({ path: resolve(output, name + '.png') });
  } catch (error) { diagnostic.captureError = safeText(error.message); }
  await writeFile(resolve(output, name + '.json'), JSON.stringify(diagnostic, null, 2)); return diagnostic;
}

/** Dedicated bootstrap repetition: every navigation must satisfy the actual
 * management controls on its first load. There are no reload retries. */
export async function runNuxtBootstrapChecks({ adminFrame, frame, output, check, cycles = 12 }) {
  const origin = new URL(adminFrame.url()).origin; assert.ok(['127.0.0.1', 'localhost', '[::1]'].includes(new URL(origin).hostname));
  const directory = resolve(output, 'nuxt-bootstrap'); await mkdir(directory, { recursive: true });
  const trace = observePreviewPage(adminFrame.page(), 'administrator-bootstrap'), checks = [];
  const verify = (name, passed) => { checks.push({ name, passed: !!passed }); check(name, passed); assert.ok(passed, name); };
  try {
    for (let index = 0; index < cycles; index++) {
      await adminFrame.goto(origin + '/app/management'); await adminFrame.getByTestId('online-rosters').waitFor();
      verify('Nuxt management fresh deep link ' + (index + 1) + ' initializes the authenticated administrator', await adminFrame.getByTestId('online-create-class').isVisible());
      await adminFrame.page().reload(); await adminFrame.getByTestId('online-rosters').waitFor();
      verify('Nuxt management reload ' + (index + 1) + ' retains its actual controls', await adminFrame.getByTestId('online-create-class').isVisible());
    }
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: true, cycles, checks, trace: trace.snapshot() }, null, 2));
    if (frame) { await frame.goto(origin + '/app/'); await frame.getByTestId('pilot-class-list').waitFor(); }
  } catch (error) {
    await capturePreviewFailure({ page: adminFrame.page(), observer: trace, output: directory, name: 'administrator-failure' });
    await writeFile(resolve(directory, 'report.json'), JSON.stringify({ passed: false, checks, error: safeText(error.message), trace: trace.snapshot() }, null, 2)); throw error;
  } finally { trace.stop(); }
}
