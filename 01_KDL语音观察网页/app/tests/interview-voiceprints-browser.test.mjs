import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve, join } from 'node:path';
import { mkdir, writeFile, readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';
import { interviewWave } from '../frontend-pilot/src/services/interview-pcm.ts';

test('real voiceprint component and ApiClient enforce sample confirmation and safe cloud lifecycle at 390px', { timeout: 90000 }, async t => {
  const evidence = resolve('evidence/interview-speech-20261024/voiceprints-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(evidence, { recursive: true });
  const report = { scope: 'FICTIONAL_HTTP_SUPPLIER_AND_SYNTHETIC_AUDIO_ONLY', checks: [], requests: [], errors: [], external: [] }, output = join(evidence, 'built');
  await build({ configFile: false, plugins: [vue()], logLevel: 'warn', build: { outDir: output, emptyOutDir: false, minify: false, cssCodeSplit: false,
    rollupOptions: { input: resolve('tests/fixtures/interview-voiceprints-browser.ts'), output: { entryFileNames: 'entry.js', assetFileNames: '[name][extname]' } } } });
  const at = '2026-10-24T08:00:00Z', hash = value => createHash('sha256').update(value).digest('hex');
  const audio = Buffer.from(await interviewWave(Int16Array.from({ length: 192000 }, (_, i) => Math.sin(i / 16000 * 440 * Math.PI * 2) * 300)).arrayBuffer());
  const member = { id: 'alice', displayName: '虚构观察员', role: 'observer' };
  const classroom = { id: 'class-voiceprint', title: '虚构声纹组件班级', status: 'open', visibility: 'public', plannedStartAt: at, plannedEndAt: at,
    students: [{ id: 'student-a', name: '虚构学生甲', number: 1 }], members: [{ memberId: 'alice', stage: 'observing', observation: { state: 'observing' } }], assignments: [], handoffs: [], indicatorIds: ['U001'], captureLeases: [] };
  const identity = { kind: 'student', id: 'student-a' }, text = '虚构单人样本：我先观察同伴位置，再将球传给他。';
  const interview = { id: 'interview-voiceprint', classId: classroom.id, authorId: 'alice', createdAt: at, state: 'completed', revision: 1, outlineRevision: 0, outline: [], lastSequence: 1,
    segments: [{ id: 'segment-a', studentIds: ['student-a'], startedAt: at, endedAt: at }], chunks: [{ id: 'chunk-a', interviewId: 'interview-voiceprint', segmentId: 'segment-a', sequence: 1, segmentSequence: 1, startMs: 0, endMs: 12000, mimeType: 'audio/wav', byteLength: audio.length, sha256: hash(audio), audioReady: true }],
    completeAudio: true, missingSequenceCount: 0, pendingAudioChunkIds: [], turns: [{ id: 'turn-a', version: 2, identityVersion: 1, identity, source: { materialId: 'turn-a', version: 2, text, sha256: hash(text) }, speakerLabel: '声音1', effectiveText: text,
      firstFinal: { text, provider: 'iflytek', eventId: 'event-a' }, manualOriginal: null, audio: { startMs: 0, endMs: 12000, method: 'asr' }, chunkIds: ['chunk-a'], history: [{ actor: 'alice', at, action: 'identity', identityVersion: 1 }], evidence: { revision: 0, current: null, history: [] } }] };
  let profile, scenario = 'draft', reconciliation;
  const scenarios = { short_effective:['awaiting_provider',undefined,false], review:['awaiting_provider',undefined,false], draft: ['awaiting_provider', undefined, false], registered: ['registered', 'active', true], waiting: ['registered','active',true], reconciled: ['deleted','deleted',false], unknown: ['registration_unknown', 'unknown', false], deleting: ['delete_pending', 'delete_pending', false], known_delete: ['registered', 'active', true] };
  function setScenario(name) { scenario = name; reconciliation=undefined; if(name==='review')interview.turns[0].quality={clear:null,stable:null,overlap:null,effectiveVoiceMs:10944}; else if(name==='short_effective')interview.turns[0].quality={clear:true,stable:true,overlap:false,effectiveVoiceMs:9999}; else delete interview.turns[0].quality;
    const [state, cloudState, providerRegistered] = scenarios[name]; profile = { id: 'profile-' + name, version: 1, identity, state, providerRegistered, ...(cloudState ? { cloudState } : {}), references: ['draft','review'].includes(name) ? [] : [{ interviewId: interview.id, turnId: 'turn-a' }], history: [{ actor: 'alice', at, operation: 'prepare' }] }; if(name==='waiting')profile.registrationReadyAfter=new Date(Date.now()+120000).toISOString(); if(name==='reconciled') {profile.references=[];profile.cleanupReview={operationId:'cleanup-proof',originalOperationId:'original-unknown',reason:'target_absent',at};profile.history.push({actor:'system-voiceprint',at,operation:'reconcileRemoval'});} }
  setScenario('draft');
  const packet = () => ({ schema: 'kdl.interview.v1', interviews: [interview], profiles: [profile], capabilities: { voiceprintRegistration: true } });
  const operations = new Map(), assets = new Map();
  async function files(path, prefix = '') { for (const entry of await readdir(path, { withFileTypes: true })) { if (entry.isDirectory()) await files(join(path, entry.name), prefix + entry.name + '/'); else assets.set('/' + prefix + entry.name, { bytes: await readFile(join(path, entry.name)), type: entry.name.endsWith('.css') ? 'text/css' : 'text/javascript' }); } }
  await files(output);
  assets.set('/', { bytes: Buffer.from('<!doctype html><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Fictional voiceprint UI</title><link rel="stylesheet" href="/style.css"><style>html,body{margin:0;width:100%;height:100%;}#app{height:100%;}</style><div id="app"></div><script type="module" src="/entry.js"></script>'), type: 'text/html' });
  assets.set('/fixture-config.json', { bytes: Buffer.from(JSON.stringify({ classroom, interviewId: interview.id, workspace: { protocol: 'kdl.online.v1', revision: 1, member, members: [member], classes: [{ ...classroom, joined: true }], rosters: [], invitations: [], indicators: [] },
    materials: { classroom, materials: [], bundles: [], interviews: [interview], serviceNotice: '' } })), type: 'application/json' });
  const server = createServer(async (req, res) => { try {
    const json = value => { res.writeHead(200, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(value)); };
    if (req.url === '/fixture-scenario') { const parts = []; for await (const part of req) parts.push(part); setScenario(JSON.parse(Buffer.concat(parts).toString()).name); return json({ ok: true }); }
    if(req.url==='/fixture-cleanup'){
      const original=[...operations.values()].filter(row=>row.action==='remove'&&row.state==='unknown').at(-1);
      reconciliation={operationId:'cleanup-proof',originalOperationId:original.id,reason:'target_absent',at};
      profile={...profile,state:'deleted',cloudState:'deleted',references:[],cleanupReview:reconciliation};return json({ok:true});
    }
    if (!req.url.startsWith('/api/')) { const asset = assets.get(req.url); res.writeHead(asset ? 200 : 404, { 'Content-Type': asset?.type ?? 'text/plain' }); return res.end(asset?.bytes ?? 'missing'); }
    const parts = []; for await (const part of req) parts.push(part); const bytes = Buffer.concat(parts), body = bytes.length ? JSON.parse(bytes.toString()) : undefined;
    report.requests.push({ path: req.url, method: req.method, body });
    if (req.url.startsWith('/api/online/interviews/audio')) { res.writeHead(200, { 'Content-Type': 'audio/wav' }); return res.end(audio); }
    if (req.method === 'GET') return json(packet());
    assert.equal(req.url, '/api/online/interviews/speech', 'cloud lifecycle must not bypass speech API');
    let state = 'completed';
    if (body.action === 'register') { assert.equal(body.confirmedClean, true); assert.deepEqual(body.turnIds, ['turn-a']); profile = { ...profile, version: profile.version + 1, state: 'registered', cloudState: 'active', providerRegistered: true }; }
    else if (body.action === 'remove') { state = scenario === 'unknown' ? 'unknown' : 'completed'; profile = { ...profile, version: profile.version + 1, providerRegistered: false,
      state: state === 'unknown' ? 'delete_pending' : body.retainProfile ? 'awaiting_recollection' : 'deleted', cloudState: state === 'unknown' ? 'delete_pending' : 'deleted' }; }
    else if (body.action === 'recover') state = operations.get(body.operationId)?.state ?? 'unknown';
    else throw Error('unexpected speech action');
    const operation = body.action==='recover'?{...operations.get(body.operationId),...(reconciliation?{resolution:reconciliation}:{})}:{id:body.operationId,action:body.action,state}; if(body.action!=='recover')operations.set(body.operationId,operation);
    return json({ schema: 'kdl.interview.speech.v1', available: true, voiceprintAvailable: true, operation, interview, profiles: [profile], ...(reconciliation?{notice:'已核对云端不存在；原删除回执仍为未知。'}:{}) });
  } catch (error) { report.errors.push('server: ' + error.message); res.writeHead(500, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ error: { code: 'FIXTURE_FAILED' } })); } });
  await new Promise(done => server.listen(0, '127.0.0.1', done)); t.after(() => new Promise(done => server.close(done)));
  const origin = 'http://127.0.0.1:' + server.address().port, require = createRequire(import.meta.url);
  const { chromium } = require(resolve(process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));
  const browser = await chromium.launch({ executablePath: process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server', '--autoplay-policy=no-user-gesture-required'] }); t.after(() => browser.close());
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, serviceWorkers: 'block' }), page = await context.newPage(); page.on('pageerror', error => report.errors.push(error.message));
  await context.route('**/*', route => { if (new URL(route.request().url()).origin === origin) return route.continue(); report.external.push(route.request().url()); return route.abort(); });
  const check = (name, actual, expected) => { assert.deepEqual(actual, expected, name); report.checks.push(name); }, writes = () => report.requests.filter(row => row.method !== 'GET');
  const ready = () => page.waitForFunction(() => !window.interviewVoiceprintFixture.snapshot().busy);
  const scenarioTo = name => page.evaluate(name => window.interviewVoiceprintFixture.scenario(name), name);
  async function noOverflow(name) { check(name + ' fits 390px without horizontal overflow', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth && document.querySelector('[data-testid="pilot-interview-voiceprints"]').getBoundingClientRect().right <= innerWidth), true); }
  try {
    await page.clock.install();await page.goto(origin); await page.waitForFunction(() => !!window.interviewVoiceprintFixture);
    await page.getByRole('button', { name: '登记样本', exact: true }).click();
    const register = page.getByTestId('voiceprint-register-sample'); check('registration disabled without selected sample and clean confirmation', await register.isDisabled(), true);
    await page.locator('.voiceprint-sample input[type=checkbox]').check(); check('duration alone never confirms clean single speaker', await register.isDisabled(), true);
    await page.getByTestId('online-interview-play-segment-a').click(); await page.getByTestId('online-interview-audio').waitFor();
    await page.waitForFunction(() => { const audio = document.querySelector('audio'); return audio && audio.currentTime > 0 && !audio.paused; });
    check('sample playback fetched actual source audio through real ApiClient', report.requests.some(row => row.path.startsWith('/api/online/interviews/audio')), true);
    await page.locator('audio').evaluate(audio => audio.pause());
    await page.getByTestId('voiceprint-confirm-clean').check(); check('explicit clean confirmation unlocks 12 second sample registration', await register.isEnabled(), true);
    await noOverflow('sample view'); await page.screenshot({ path: join(evidence, 'sample-confirmed.png') });
    await register.click(); await ready(); check('real ApiClient accepts exact speech protocol and registers once', writes().filter(row => row.body.action === 'register').length, 1);
    check('successful registration refreshes profile', (await page.evaluate(() => window.interviewVoiceprintFixture.snapshot())).profile.state, 'registered');
    await page.getByRole('button', { name: '状态', exact: true }).click(); check('registered state label is explicit', (await page.locator('.online-caption').allTextContents()).some(text => text.includes('已登记') && text.includes('云端已登记')), true);
    await scenarioTo('waiting'); const waitWrites=writes().length;
    check('waiting has a distinct registration state',await page.getByText('已登记，等待生效 · 云端已登记',{exact:true}).isVisible(),true);
    check('waiting includes useful next action',await page.getByTestId('voiceprint-readiness').textContent().then(s=>s.includes('可继续访谈')),true);
    await page.reload();await page.waitForFunction(()=>!!window.interviewVoiceprintFixture);
    check('reload retains the server readiness timestamp',await page.getByTestId('voiceprint-readiness').textContent().then(s=>s.includes('初始等待还剩')),true);
    await page.clock.fastForward(121000);
    check('expiry makes no readiness guarantee',await page.getByTestId('voiceprint-readiness').textContent().then(s=>s.includes('仍以服务返回结果为准')),true);
    check('countdown and reload never call a cloud operation',writes().length,waitWrites);
    await noOverflow('readiness');await page.screenshot({path:join(evidence,'readiness.png')});
    await scenarioTo('reconciled');check('resolved absence differs from original unknown receipt',await page.getByTestId('voiceprint-cleanup-review').textContent().then(s=>s.includes('原删除回执仍保留为未知')),true);
    check('resolved profile has no pending recovery button',await page.getByRole('button',{name:'核对原请求',exact:true}).count(),0);
    await page.getByRole('button',{name:'历史',exact:true}).click();check('cleanup history remains visible',await page.getByText(/核对云端声纹不存在/).isVisible(),true);
    await noOverflow('reconciled');await page.screenshot({path:join(evidence,'reconciled.png')});
    await scenarioTo('registered'); await page.getByRole('button', { name: '启停', exact: true }).click(); await page.getByTestId('online-voiceprint-recollect-profile-registered').click(); await ready();
    check('recollection removes cloud feature while retaining profile', writes().at(-1).body.retainProfile, true);
    check('successful recollection retains reusable draft', (await page.evaluate(() => window.interviewVoiceprintFixture.snapshot())).profile.state, 'awaiting_recollection');
    await scenarioTo('unknown'); check('unknown registration stays visibly unresolved', await page.getByText('登记结果待核对 · 云端结果待核对', { exact: true }).isVisible(), true);
    check('unknown cloud state never claims not registered', await page.getByText('尚未在云端登记', { exact: false }).count(), 0);
    const before = writes().length, reads = report.requests.length; await page.getByRole('button', { name: '核对原请求', exact: true }).click(); await ready();
    check('missing original journal only refreshes with GET', writes().length, before); check('missing journal performs a read', report.requests.slice(reads).some(row => row.method === 'GET'), true);
    check('missing journal never fabricates recover operation', writes().some(row => row.body.action === 'recover'), false);
    await page.getByRole('button', { name: '启停', exact: true }).click(); check('unknown state exposes no legacy enable/recollect/disable mutations', await page.locator('[data-testid^="online-voiceprint-enable-"],[data-testid^="online-voiceprint-disable-"],[data-testid^="online-voiceprint-recollect-"]').count(), 0);
    await page.getByRole('button', { name: '状态', exact: true }).click(); await noOverflow('unknown view'); await page.screenshot({ path: join(evidence, 'registration-unknown.png') });
    const deleting = page.getByTestId('online-voiceprint-delete-profile-unknown'); await deleting.click(); check('first delete click requires explicit confirmation', writes().length, before); await deleting.click(); await ready();
    check('unknown cloud registration delete routes only to speech remove', [writes().at(-1).path, writes().at(-1).body.action], ['/api/online/interviews/speech', 'remove']);
    const originalRemoval=writes().at(-1).body.operationId;
    await page.evaluate(()=>fetch('/fixture-cleanup',{method:'POST'}));
    await page.reload();await page.waitForFunction(()=>!!window.interviewVoiceprintFixture);
    // Read the persisted original browser intent, then attach the separately stored evidence.
    await page.evaluate(()=>window.interviewVoiceprintFixture.recover());await ready();
    check('refresh recovery keeps original operation id',writes().at(-1).body.operationId,originalRemoval);
    check('refresh recovery only reads the original request',writes().at(-1).body.action,'recover');
    check('original supplier result remains unknown after reconciliation',operations.get(originalRemoval).state,'unknown');
    check('reconciled browser intent has no unresolved error',(await page.evaluate(()=>window.interviewVoiceprintFixture.snapshot())).error,'');
    check('recovered status explains the retained unknown receipt',(await page.evaluate(()=>window.interviewVoiceprintFixture.snapshot())).notice.includes('原删除回执仍为未知'),true);
    await scenarioTo('deleting'); check('delete pending label never claims completed deletion', await page.getByText('删除结果待核对 · 云端结果待核对', { exact: true }).isVisible(), true);
    check('pending deletion never claims absent cloud registration', await page.getByText('尚未在云端登记', { exact: false }).count(), 0);
    const beforePending = writes().length; await page.getByTestId('online-voiceprint-delete-profile-deleting').click(); await ready(); check('pending deletion click only reads original status', writes().length, beforePending);
    await noOverflow('delete-pending view'); await page.screenshot({ path: join(evidence, 'delete-pending.png') });
    await scenarioTo('known_delete'); const button = page.getByTestId('online-voiceprint-delete-profile-known_delete'); await button.click(); await button.click(); await ready();
    check('confirmed cloud deletion updates final profile', (await page.evaluate(() => window.interviewVoiceprintFixture.snapshot())).profile.state, 'deleted');
    check('no lifecycle request used legacy voiceprint delete or enable', writes().some(row => row.path !== '/api/online/interviews/speech'), false);
    await scenarioTo('review'); await page.getByRole('button',{name:'登记样本',exact:true}).click();
    const review = page.getByRole('checkbox',{name:/我确认这句只有/}), pick=page.locator('.voiceprint-sample input').first();
    check('uncertain turn cannot be selected before listening',await pick.isDisabled(),true);
    check('per-turn attestation requires playback',await review.isDisabled(),true);
    await page.getByTestId('online-interview-play-segment-a').click();
    await page.waitForFunction(()=>document.querySelector('audio')?.currentTime>0);
    await page.locator('audio').evaluate(a=>{a.playbackRate=4;});
    await review.check({timeout:18000});await pick.check();await page.getByTestId('voiceprint-confirm-clean').check();
    check('measured sample labels distinguish audio from effective speech',await page.getByTestId('voiceprint-sample-duration').textContent(),'已选录音 12.00 秒；估算有效人声 10.94 秒（至少10秒有效人声）');
    await register.click();await ready();
    check('listener attestation carries exact identity version, source hashes and range',writes().at(-1).body.reviewedSamples,
      {'turn-a':{identityVersion:1,audio:interview.turns[0].audio,chunks:[{id:'chunk-a',sha256:hash(audio)}]}});
    await scenarioTo('short_effective');await page.getByRole('button',{name:'登记样本',exact:true}).click();
    await page.locator('.voiceprint-sample input[type=checkbox]').check();await page.getByTestId('voiceprint-confirm-clean').check();
    check('twelve-second clean audio cannot bypass measured speech below ten seconds',await register.isDisabled(),true);
    check('below-ten speech does not round up to a displayed pass',await page.getByTestId('voiceprint-sample-duration').textContent(),'已选录音 12.00 秒；估算有效人声 9.99 秒（至少10秒有效人声）');
    await noOverflow('effective duration');
    check('no external requests', report.external, []); check('no browser or mock server errors', report.errors, []); report.status = 'PASSED';
  } finally { if (report.status !== 'PASSED') { report.lastSnapshot = await page.evaluate(() => window.interviewVoiceprintFixture?.snapshot()).catch(String); report.body = await page.locator('body').innerText().catch(String); await page.screenshot({ path: join(evidence, 'failure.png') }).catch(() => {}); } await writeFile(join(evidence, 'report.json'), JSON.stringify(report, null, 2)); }
});
