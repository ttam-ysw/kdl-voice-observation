// Browser-only fictional UI check. The local API is a stub; this is not model evidence.
import { createRequire } from 'node:module';
import { createServer } from 'node:http';
import { readFile, mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { localAssets, buildM014Local } from './m014-local.mjs';

const require = createRequire(import.meta.url);
let playwright;
try { playwright = require('playwright'); }
catch { playwright = require(resolve(process.env.KDL_TEST_MODULES ??
  'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright')); }
const app = fileURLToPath(new URL('../', import.meta.url));
const output = resolve(app, 'evidence/m027-formal-panel-browser');
await mkdir(output, { recursive: true });
await buildM014Local();
const { assets } = await localAssets();
const hash = 'a'.repeat(64);
const requests = [];
const committed = new Map(), changes = [];
let fixtureEventId = null, fixtureReview = null, fixtureClassSessionId = null;
let activeMember = 'fictional-teacher', observerGranted = false, observerSessionId = null;
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript',
  '.css': 'text/css', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = createServer(async (req, res) => {
  requests.push({ method: req.method, path: req.url });
  res.setHeader('Cache-Control', 'no-store');
  if (req.headers.host !== `127.0.0.1:${server.address().port}`) { res.writeHead(403).end(); return; }
  if (req.url === '/api/fusion/session') {
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ csrfToken: hash,
      memberId: activeMember })); return;
  }
  if (req.url === '/__fixture/publish') {
    const latest = [...committed.values()].at(-1);
    if (!latest) { res.writeHead(409).end(); return; }
    if (fixtureEventId !== latest.event_id) fixtureReview = null;
    fixtureEventId = latest.event_id;
    changes.push({ seq: changes.length + 1, record_id: latest.record_id, event_id: latest.event_id,
      source_revision: latest.source_revision, analysis_state: 'needs_review', history_complete: 1 });
    res.end('ok'); return;
  }
  if (req.url === '/api/fusion/config') {
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ protocol: 'kdl.fusion.v1',
      ruleHash: hash, dataClass: 'fictional', modelRoute: 'disabled',
      supportedIndicators: ['U031'], scopeValidated: false })); return;
  }
  if (req.url === '/api/fusion/classes' && req.method === 'POST') {
    let text = ''; for await (const part of req) text += part;
    const body = JSON.parse(text);
    fixtureClassSessionId = body.localSessionId;
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ enabled: true,
      dataClass: 'fictional', localSessionId: body.localSessionId, classId: 'fc-fictional-browser',
      contextVersion: 'cv-fictional-browser', ruleHash: hash })); return;
  }
  if (req.url === '/api/fusion/classes/fc-fictional-browser') {
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({
      protocol: 'kdl.fusion.v1', classId: 'fc-fictional-browser',
      role: activeMember === 'fictional-teacher' ? 'teacher' : 'observer',
      localSessionId: activeMember === 'fictional-teacher' ? fixtureClassSessionId : observerSessionId,
      contextVersion: 'cv-fictional-browser', ruleHash: hash,
      dataClass: 'fictional', closed: false, observerCount: observerGranted ? 1 : 0 })); return;
  }
  if (req.url === '/api/fusion/classes/fc-fictional-browser/observers' && req.method === 'POST') {
    let text = ''; for await (const part of req) text += part;
    const body = JSON.parse(text);
    if (activeMember !== 'fictional-teacher' || body.memberId !== 'fictional-observer') {
      res.writeHead(403).end(); return;
    }
    observerGranted = true;
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({
      protocol: 'kdl.fusion.v1', classId: 'fc-fictional-browser',
      memberId: body.memberId, role: 'observer' })); return;
  }
  if (req.url === '/api/fusion/classes/fc-fictional-browser/join' && req.method === 'POST') {
    let text = ''; for await (const part of req) text += part;
    const body = JSON.parse(text);
    if (!observerGranted || activeMember !== 'fictional-observer') { res.writeHead(403).end(); return; }
    observerSessionId = body.localSessionId;
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({
      protocol: 'kdl.fusion.v1', enabled: true, classId: 'fc-fictional-browser',
      localSessionId: observerSessionId, contextVersion: 'cv-fictional-browser',
      ruleHash: hash, dataClass: 'fictional', role: 'observer' })); return;
  }
  if (req.url === '/api/fusion/classes/fc-fictional-browser/sources') {
    const latestByRecord = new Map();
    for (const event of committed.values()) latestByRecord.set(event.record_id, event);
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({
      protocol: 'kdl.fusion.v1', classId: 'fc-fictional-browser',
      sources: [...latestByRecord.values()].map(event => ({ recordId: event.record_id,
        eventId: event.event_id, sourceRevision: event.source_revision,
        localSessionId: event.local_session_id, historyComplete: true })) })); return;
  }
  if (req.url === '/api/fusion/classes/fc-fictional-browser/record-events' && req.method === 'POST') {
    let text = ''; for await (const part of req) text += part;
    const body = JSON.parse(text);
    for (const event of body.events) if (!committed.has(event.event_id)) {
      committed.set(event.event_id, event);
      changes.push({ seq: changes.length + 1, record_id: event.record_id, event_id: event.event_id,
        source_revision: event.source_revision, analysis_state: 'awaiting_model_route', history_complete: 1 });
    }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ protocol: 'kdl.fusion.v1',
      receipts: body.events.map(event => ({ event_id: event.event_id, accepted: true })) })); return;
  }
  if (req.url.startsWith('/api/fusion/classes/fc-fictional-browser/changes?')) {
    const after = Number(new URL(req.url, 'http://local').searchParams.get('after') ?? 0);
    const page = changes.filter(change => change.seq > after);
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ protocol: 'kdl.fusion.v1',
      changes: page, next_cursor: page.at(-1)?.seq ?? after, has_more: false })); return;
  }
  if (req.url.startsWith('/api/fusion/classes/fc-fictional-browser/records/')) {
    const recordId = req.url.split('/').at(-1);
    const source = [...committed.values()].filter(event => event.record_id === recordId).at(-1);
    if (!source) { res.writeHead(404).end(); return; }
    const activeFixture = source.event_id === fixtureEventId;
    const judgment = activeFixture ? { protocol: 'kdl.fusion.v1', event_id: source.event_id,
      class_id: source.class_id, record_id: source.record_id,
      source_revision: source.source_revision, text_sha256: source.text_sha256,
      context_version: source.context_version, rule_hash: source.rule_hash,
      judgment_id: 'fj-fixture', indicator_id: 'U031', evaluation_use: 'context_only',
      direction: 'not_evaluable', answers: { q1: true, q1_probability: null,
        q2: 'determinable', q3: 'not_evaluable', q4: 'limits_attribution' },
      metadata: { provider: 'offline-fixture' },
      review: fixtureReview, review_version: fixtureReview?.version ?? 0 } : null;
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ protocol: 'kdl.fusion.v1',
      class_id: source.class_id, record_id: recordId, event_id: source.event_id,
      source_revision: source.source_revision, history_complete: true,
      analysis_state: activeFixture ? 'needs_review' : 'awaiting_model_route',
      source, judgments: judgment ? [judgment] : [], history_count: committed.size,
      supported_indicators: ['U031'], scope_validated: false })); return;
  }
  if (req.url === '/api/fusion/classes/fc-fictional-browser/judgments/fj-fixture/review' && req.method === 'PUT') {
    let text = ''; for await (const part of req) text += part;
    const body = JSON.parse(text), source = [...committed.values()].at(-1);
    if (body.expectedEventId !== fixtureEventId || source.event_id !== fixtureEventId
      || body.expectedReviewVersion !== (fixtureReview?.version ?? 0)) { res.writeHead(409).end(); return; }
    fixtureReview = { decision: body.decision, teacher_direction: body.teacherDirection,
      actor_id: 'fictional-teacher', at: 1, source_event_id: fixtureEventId,
      version: body.expectedReviewVersion + 1 };
    changes.push({ seq: changes.length + 1, record_id: source.record_id, event_id: source.event_id,
      source_revision: source.source_revision, analysis_state: 'needs_review', history_complete: 1 });
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({ protocol: 'kdl.fusion.v1',
      judgment_id: 'fj-fixture', review: fixtureReview, review_version: fixtureReview.version })); return;
  }
  if (req.url === '/api/fusion/classes/fc-fictional-browser/close' && req.method === 'POST') {
    let text = ''; for await (const part of req) text += part;
    const body = JSON.parse(text), latest = [...committed.values()].at(-1);
    if (body.expectedSources.length !== 1 || body.expectedSources[0].eventId !== latest?.event_id) {
      res.writeHead(409).end(); return;
    }
    res.setHeader('content-type', 'application/json'); res.end(JSON.stringify({
      protocol: 'kdl.fusion.v1', classId: 'fc-fictional-browser', closed: true,
      recordCount: 1, analysisPending: 1 })); return;
  }
  const asset = assets.get(req.url === '/' ? '/local-transcription.html' : req.url);
  if (req.method !== 'GET' || !asset) { res.writeHead(404).end(); return; }
  res.setHeader('content-type', mime[extname(req.url)] ?? 'application/octet-stream');
  res.end(asset.bytes);
});
await new Promise(done => server.listen(0, '127.0.0.1', done));
const origin = `http://127.0.0.1:${server.address().port}`;
const profile = await mkdtemp(join(tmpdir(), 'kdl-m027-formal-panel-'));
const report = { kind: 'real Chrome / fictional gateway stub / no microphone or model',
  checkedAt: new Date().toISOString(), checks: [], screenshots: [], requests: [] };
const check = (name, pass, detail) => { report.checks.push({ name, pass: Boolean(pass), detail });
  if (!pass) throw Error(name + (detail ? ': ' + detail : '')); };
let browser;
try {
  browser = await playwright.chromium.launchPersistentContext(profile, {
    executablePath: process.env.KDL_TEST_BROWSER ?? 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    headless: true, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(origin + '/local-transcription.html');
  await page.waitForFunction(() => document.querySelector('[data-testid="home-shell"]')?.getAttribute('aria-busy') === 'false');
  if (await page.getByTestId('intro-skip').isVisible()) await page.getByTestId('intro-skip').click();
  await page.getByLabel('观察者').fill('虚构测试教师');
  report.afterObserver = await page.evaluate(() => ({ observer: document.querySelector('#observer')?.value,
    target: document.querySelector('#target')?.value,
    phase: document.querySelector('[data-testid="page-viewport"]')?.dataset.phase }));
  await page.getByLabel('观察对象').fill('虚构蓝07');
  report.homeInputs = await page.evaluate(() => ({ observer: document.querySelector('#observer')?.value,
    target: document.querySelector('#target')?.value,
    disabled: document.querySelector('[data-testid="start-button"]')?.disabled,
    busy: document.querySelector('[data-testid="home-shell"]')?.getAttribute('aria-busy') }));
  report.homeBeforeStart = await page.getByTestId('home-shell').innerText();
  report.browserErrors = errors;
  check('home accepts fictional fields', !report.homeInputs.disabled, JSON.stringify(report.homeInputs));
  await page.getByTestId('start-button').click();
  await page.getByTestId('fusion-live-toggle').waitFor();
  check('formal recording page still renders', await page.getByTestId('record-button').count() === 1);
  await page.getByTestId('fusion-live-toggle').click();
  check('phone panel opens with fictional-only activation',
    await page.getByTestId('fusion-enable').isVisible());
  await page.getByTestId('fusion-enable').click();
  check('requires explicit fictional confirmation',
    (await page.getByTestId('fusion-live-panel').innerText()).includes('请先确认只使用虚构测试内容'));
  await page.getByTestId('fusion-fictional-confirm').check();
  await page.getByTestId('fusion-enable').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="fusion-live-panel"]')?.textContent.includes('虚构试点已绑定本课'));
  check('new fictional class binds to original session',
    (await page.getByTestId('fusion-live-panel').innerText()).includes('虚构试点已绑定本课'));
  await page.getByTestId('fusion-grant-member-id').fill('fictional-observer');
  await page.getByTestId('fusion-grant').click();
  check('teacher explicitly grants a second member', observerGranted);
  check('shared class identifier is visible and copyable',
    (await page.getByTestId('fusion-class-id').innerText()).includes('fc-fictional-browser')
      && await page.getByTestId('fusion-copy-class-id').isVisible());
  const seeded = await page.evaluate(async () => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore(), data = createObservationService(store, { schemaVersion: '1.4' });
    const [id] = await data.listSessionIds();
    const first = (await data.execute(id, { type: 'beginCapture', operationId: 'fictional-begin' })).result;
    await data.execute(id, { type: 'captureUnavailable', operationId: 'fictional-missing',
      ...first, endReason: 'start_failed' });
    await data.execute(id, { type: 'manualText', operationId: 'fictional-manual',
      ...first, text: '虚构蓝07传球后继续跑动。', confirmed: true, confirmedAudioMissing: true });
    const snapshot = await data.read(id); store.close();
    return { id, record: snapshot.records[0] };
  });
  check('fictional manual source committed in the original ledger',
    seeded.record?.rawText === '虚构蓝07传球后继续跑动。');
  await page.reload(); await page.getByTestId('fusion-live-toggle').waitFor();
  await page.getByTestId('fusion-live-toggle').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="fusion-live-records"]')?.textContent.includes('分析服务尚未获准调用模型'));
  check('reload submits the committed source and shows honest blocked state',
    committed.size === 1 && await page.getByTestId('fusion-live-records').isVisible());
  await fetch(origin + '/__fixture/publish');
  await page.getByTestId('fusion-refresh').click();
  const unavailable = page.getByTestId('fusion-live-fj-fixture-unavailable');
  await unavailable.waitFor();
  check('separate not-evaluable control dims the teacher slider',
    await unavailable.isChecked() && await page.getByTestId('fusion-live-fj-fixture').isDisabled());
  await unavailable.uncheck();
  const slider = page.getByTestId('fusion-live-fj-fixture');
  await slider.fill('0');
  await page.getByTestId('fusion-refresh').click();
  check('idle refresh preserves an unsaved teacher direction',
    await slider.inputValue() === '0' && !await unavailable.isChecked());
  await fetch(origin + '/__fixture/publish');
  await page.getByTestId('fusion-refresh').click();
  check('same-version server update preserves an unsaved teacher direction',
    await page.getByTestId('fusion-live-fj-fixture').inputValue() === '0'
      && !await page.getByTestId('fusion-live-fj-fixture-unavailable').isChecked());
  await unavailable.check();
  await page.getByRole('button', { name: '采纳', exact: true }).click();
  await page.waitForFunction(() => document.querySelector('[data-testid="fusion-live-records"]')?.textContent.includes('教师已采纳'));
  check('teacher review saves source version and not-evaluable direction',
    fixtureReview?.decision === 'accept' && fixtureReview?.teacher_direction === 'not_evaluable');
  const width = await page.evaluate(() => ({ document: document.documentElement.scrollWidth,
    viewport: innerWidth, panel: document.querySelector('#fusion-live-panel').getBoundingClientRect().width }));
  check('portrait panel fits width', width.document <= width.viewport + 1 && width.panel < width.viewport, JSON.stringify(width));
  await page.waitForTimeout(220);
  const shot = resolve(output, 'phone-390x844.png'); await page.screenshot({ path: shot });
  report.screenshots.push(shot);
  await page.reload(); await page.getByTestId('fusion-live-toggle').waitFor();
  await page.getByTestId('fusion-live-toggle').click();
  check('reload restores bound fictional classroom',
    await page.getByTestId('fusion-refresh').isVisible());
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.waitForTimeout(220);
  const desktop = resolve(output, 'desktop-1280x800.png'); await page.screenshot({ path: desktop });
  report.screenshots.push(desktop);
  await page.evaluate(async ({ id, recordId }) => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore(), data = createObservationService(store, { schemaVersion: '1.4' });
    await data.execute(id, { type: 'edit', operationId: 'fictional-edit', recordId,
      expectedRevisionCount: 0, text: '虚构蓝07传球后回防。' }); store.close();
  }, { id: seeded.id, recordId: seeded.record.recordId });
  await page.reload(); await page.getByTestId('fusion-live-toggle').waitFor();
  await page.getByTestId('fusion-live-toggle').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="fusion-live-records"]')?.textContent.includes('传球后回防'));
  check('revised original hides the prior accepted judgment',
    committed.size === 2 && await page.getByTestId('fusion-live-fj-fixture').count() === 0);
  await page.evaluate(async id => {
    const { openObservationStore } = await import('/data/indexeddb-store.mjs');
    const { createObservationService } = await import('/data/observation-service.mjs');
    const store = await openObservationStore(), data = createObservationService(store, { schemaVersion: '1.4' });
    await data.execute(id, { type: 'end', operationId: 'fictional-end' }); store.close();
  }, seeded.id);
  await page.reload(); await page.getByTestId('export-page').waitFor();
  await page.waitForFunction(() => document.querySelector('.fusion-ended-status')?.textContent.includes('已同步封存'));
  check('ended source ledger closes without waiting for model analysis',
    (await page.locator('.fusion-ended-status').innerText()).includes('1 条分析仍待处理'));
  await fetch(origin + '/__fixture/publish');
  activeMember = 'fictional-observer';
  await page.getByTestId('new-class').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="home-shell"]')?.getAttribute('aria-busy') === 'false');
  if (await page.getByTestId('intro-skip').isVisible()) await page.getByTestId('intro-skip').click();
  await page.getByLabel('观察者').fill('虚构测试观察员');
  await page.getByLabel('观察对象').fill('虚构蓝07');
  report.observerHomeInputs = await page.evaluate(() => ({
    observer: document.querySelector('#observer')?.value,
    target: document.querySelector('#target')?.value,
    disabled: document.querySelector('[data-testid="start-button"]')?.disabled,
    busy: document.querySelector('[data-testid="home-shell"]')?.getAttribute('aria-busy'),
    help: document.querySelector('.home-help')?.textContent }));
  check('observer home accepts new fictional fields', !report.observerHomeInputs.disabled,
    JSON.stringify(report.observerHomeInputs));
  await page.getByTestId('start-button').click();
  await page.getByTestId('fusion-live-toggle').click();
  await page.getByTestId('fusion-fictional-confirm').check();
  await page.getByTestId('fusion-join-class-id').fill('fc-fictional-browser');
  await page.getByTestId('fusion-join').click();
  await page.waitForFunction(() => document.querySelector('[data-testid="fusion-live-records"]')?.textContent.includes('同课其他成员'));
  check('granted observer joins own local session and reads same classroom',
    Boolean(observerSessionId) && observerSessionId !== fixtureClassSessionId
      && (await page.getByTestId('fusion-live-records').innerText()).includes('虚构蓝07传球后回防'));
  check('observer cannot operate teacher review controls',
    await page.getByRole('button', { name: '采纳', exact: true }).count() === 0
      && await page.getByTestId('fusion-live-fj-fixture').isDisabled());
  check('no browser script exception', errors.length === 0, errors.join('; '));
  check('no external requests', requests.every(request => !/^https?:/.test(request.path)));
  report.result = 'PASSED';
} catch (error) { report.result = 'FAILED'; report.failure = error.message; process.exitCode = 1; }
finally {
  report.requests = requests.filter(request => request.path.startsWith('/api/fusion/'));
  await browser?.close(); await new Promise(done => server.close(done));
  await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log(JSON.stringify({ result: report.result, checks: report.checks.length,
    failure: report.failure, report: resolve(output, 'report.json') }));
}
