// Complete current workbench, isolated fictional account and local databases.
// Cloud authorization is disabled; no deployment configuration or API key is read.
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import assert from 'node:assert/strict';
import { appRoot } from './files.mjs';
import { buildCurrentObservation } from './current-observation.mjs';
import { localAssets } from './m014-local.mjs';
import { rehearsalCertificate } from './m023-certificate.mjs';
import { createTeamServer } from '../backend/m025-server.mjs';
import { changeMember, openMembers } from '../backend/m025-members.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { openEvidenceStore } from '../backend/m028-evidence-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { openClassroomGuidanceStore } from '../backend/m028-guidance-store.mjs';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';
import { browserDependencies } from '../tests/m028/online-browser-fixture.mjs';
import { phonePreviewHtml } from './phone-preview-frame.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';

const verify = process.argv.includes('--verify');
if (process.argv.slice(2).some(arg => arg !== '--verify')) throw Error('UNKNOWN_PREVIEW_ARGUMENT');
const directory = await mkdtemp(join(tmpdir(), 'kdl-workbench-offline-'));
const account = 'fictional-interview-observer';
const peer = 'fictional-card-peer';
const credential = changeMember(directory, 'create', account);
const peerCredential = changeMember(directory, 'create', peer);
const members = openMembers(directory);
const online = openOnlineClassroomStore({ directory, members }); online.initializeAdmin(account);
const materials = openSharedMaterialStore({ directory, onlineClassrooms: online });
const evidence = openEvidenceStore({ directory, onlineClassrooms: online, onlineMaterials: materials });
const interviews = openInterviewStore({ directory, onlineClassrooms: online });
const guidance = openClassroomGuidanceStore({ directory, onlineClassrooms: online, onlineMaterials: materials, onlineEvidence: evidence, onlineInterviews: interviews });
const command = (name, payload) => online.execute(account, { operationId: randomUUID(), expectedRevision: online.workspace(account).revision, command: name, payload }).result;
command('setRole', { memberId: account, role: 'admin', displayName: '体验管理员' });
command('setRole', { memberId: peer, role: 'observer', displayName: '体验观察员' });
const roster = command('saveRoster', { schoolName: '示例学校', className: '体验班', students: Array.from({length:18},(_,i)=>({name:'学生'+String(i+1).padStart(2,'0'),number:i+1})) });
const classroom = command('createClass', { title: '传接球与同伴配合', rosterId: roster.id, studentIds: roster.students.map(item => item.id),
  plannedStartAt: new Date(Date.now() - 300000).toISOString(), plannedEndAt: new Date(Date.now() + 3600000).toISOString(), indicatorIds: ['U001'], visibility: 'public' });
command('joinClass', { classId: classroom.id });
online.execute(peer, { operationId: randomUUID(), expectedRevision: online.workspace(peer).revision, command: 'joinClass', payload: { classId: classroom.id } });
command('claimStudents', { classId: classroom.id, studentIds: classroom.students.slice(10).map(s=>s.id) });
command('claimStudents', { classId: classroom.id, studentIds: classroom.students.slice(0,10).map(s=>s.id), memberId: peer });
// Editable fictional examples live only in this temporary preview database.
// The original media is generated silence; all text and associations are manual.
const sampleMime='audio/webm;codecs=opus';
const {chromium: sampleChromium, executablePath: samplePath}=browserDependencies();
const sampleBrowser=await sampleChromium.launch({executablePath:samplePath,headless:true,args:['--autoplay-policy=no-user-gesture-required']});
let sampleAudio;
try { const samplePage=await sampleBrowser.newPage(); sampleAudio=Buffer.from(await samplePage.evaluate(async mime=>{
  const audio=new AudioContext(),destination=audio.createMediaStreamDestination(),oscillator=audio.createOscillator(),volume=audio.createGain();
  volume.gain.value=0;oscillator.connect(volume);volume.connect(destination);oscillator.start();await audio.resume();
  const recorder=new MediaRecorder(destination.stream,{mimeType:mime}),chunks=[];
  recorder.ondataavailable=event=>chunks.push(event.data);const done=new Promise(resolve=>recorder.onstop=resolve);
  recorder.start();await new Promise(resolve=>setTimeout(resolve,600));recorder.stop();await done;
  oscillator.stop();destination.stream.getTracks().forEach(track=>track.stop());await audio.close();
  return Array.from(new Uint8Array(await new Blob(chunks,{type:mime}).arrayBuffer()));
},sampleMime)); } finally {await sampleBrowser.close();}
const sha=value=>createHash('sha256').update(value).digest('hex'), sampleStudent=classroom.students[10].id;
command('observationAction',{classId:classroom.id,action:'start',localSessionId:'preview-example-source'});
for (const [index,text] of ['（示例）学生11完成三组传接球练习，每组结束后回到指定位置。','（示例）学生11主动提醒同伴观察空位，再将球传给接应者。'].entries()) {
  const captureId='preview-short-'+index, at=new Date(Date.now()-120000+index*30000).toISOString();
  command('beginCapture',{classId:classroom.id,captureId,deviceId:'preview-example-device',studentIds:[sampleStudent]});
  command('finishCapture',{classId:classroom.id,captureId,deviceId:'preview-example-device'});
  materials.registerSource(account,captureId,{classId:classroom.id,deviceId:'preview-example-device',source:{localSessionId:'preview-example-source',draftId:captureId,attemptId:captureId+'-attempt',finalizeId:captureId+'-final',sequence:index+1,capturedAt:at,durationMs:600,audio:{sha256:sha(sampleAudio),byteLength:sampleAudio.length,mimeType:sampleMime}}});
  materials.putAudio(account,captureId,sampleAudio,sampleMime); const material=materials.putTranscript(account,captureId,{text,textSource:'manual'});
  if (!index) { const source={materialId:captureId,version:material.version,text,sha256:sha(text)};
    evidence.revise(account,captureId,{operationId:randomUUID(),expectedSourceVersion:material.version,expectedRevision:0,units:[{id:'preview-observation-unit',subjectIds:[sampleStudent],indicatorIds:['U001'],sourceType:'observer_description',source_refs:[makeSourceRef(source,0,[...text].length)],audio:null,status:'human_modified'}]}); }
}
const interviewId='preview-interview-example', captureId='preview-interview-capture', at=new Date().toISOString();
command('beginCapture',{classId:classroom.id,captureId,deviceId:'preview-example-device',studentIds:[sampleStudent]});
const interviewCommand=(action,payload)=>interviews.execute(account,{schema:'kdl.interview.v1',operationId:randomUUID(),action,payload:{classId:classroom.id,interviewId,...payload}});
interviewCommand('create',{deviceId:'preview-example-device',localSessionId:'preview-example-source',captureId,segmentId:'preview-segment',startedAt:at});
interviewCommand('registerChunk',{chunk:{id:'preview-chunk',interviewId,segmentId:'preview-segment',sequence:1,segmentSequence:1,startMs:0,endMs:600,capturedAt:at,mimeType:sampleMime,byteLength:sampleAudio.length,sha256:sha(sampleAudio),durationMethod:'capture_clock'}});
interviews.putAudio(account,classroom.id,interviewId,'preview-chunk',sampleAudio,sampleMime);
const text='（示例访谈）我先看队友有没有准备好，再把球传过去。';
interviewCommand('addManualTurn',{turnId:'preview-turn',text,speakerLabel:'speaker-a',chunkIds:['preview-chunk'],audio:null});
const sampleInterview=interviewCommand('bindSpeaker',{turnIds:['preview-turn'],identity:{kind:'student',id:sampleStudent},expectedIdentityVersions:{'preview-turn':0}}).interview;
const turn=sampleInterview.turns[0];
interviewCommand('saveEvidence',{turnId:turn.id,expectedVersion:turn.version,expectedIdentityVersion:turn.identityVersion,expectedEvidenceRevision:turn.evidence.revision,units:[{id:'preview-interview-unit',subjectIds:[sampleStudent],indicatorIds:['U001'],sourceType:'student_self_report',source_refs:[makeSourceRef(turn.source,0,[...text].length)],audio:null,status:'human_modified'}]});
interviewCommand('setState',{state:'completed',at:new Date().toISOString(),lastSequence:1});
command('finishCapture',{classId:classroom.id,captureId,deviceId:'preview-example-device'});
command('observationAction',{classId:classroom.id,action:'pause'});
for (const student of classroom.students.slice(10,14)) command('sendHandoff',{classId:classroom.id,studentIds:[student.id],toMemberId:peer});
const certificateConfig = JSON.parse(execFileSync('pwsh.exe', ['-NoProfile', '-File', resolve(appRoot, 'scripts/prepare-m023-certificate.ps1')],
  { encoding: 'utf8', windowsHide: true, timeout: 30000 }).trim()).configPath;
const certificate = await rehearsalCertificate(certificateConfig);
const outputDirectory = resolve(appRoot, 'dist-current-observation-workbench-offline');
const manifest = await buildCurrentObservation({ outputDirectory });
const bundle = await localAssets({ outputDirectory });
let cloudCalls = 0;
const disabled = () => { cloudCalls++; throw Error('OFFLINE_PREVIEW_CLOUD_DISABLED'); };
const authorization = { enabled: false, expiresAt: new Date(Date.now() - 60000).toISOString(), sessionCreatedAfter: Date.now(), remaining: () => 0, allow: disabled };
const runtime = await createTeamServer({ ...bundle, certificate, members, authorization, configuration: asrConfiguration({}),
  onlineClassrooms: online, onlineMaterials: materials, onlineEvidence: evidence, onlineInterviews: interviews, onlineGuidance: guidance,
  fusionBackend: { host: '127.0.0.1', port: 9, key: randomBytes(32) }, port: 0, entryPath: '/fusion-live.html', dependencies: { transcribe: disabled } });
const { chromium, executablePath } = browserDependencies();
const context = await chromium.launchPersistentContext(join(directory, 'browser-profile'), { executablePath,
  headless: verify, ignoreHTTPSErrors: true, viewport: verify ? { width: 1220, height: 980 } : null,
  ...(verify ? { permissions: ['microphone'], args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } : { args: ['--window-size=680,1000', '--window-position=30,20', '--no-proxy-server'] }) });
const adminContext = await chromium.launchPersistentContext(join(directory, 'admin-browser-profile'), { executablePath, headless: verify, ignoreHTTPSErrors: true, viewport: verify ? { width: 980, height: 980 } : null, args: ['--window-size=680,1000', '--window-position=730,20', '--no-proxy-server'] });
const contexts = [context, adminContext];
const errors = [], external = [], bindings = new Map(), protocol = 'kdl.fusion.v1', ruleHash = 'f'.repeat(64);
const indicators = guidanceCatalog.indicators.map(item => item.id);
// The old local observation entry needs class metadata even without analysis.
// These are explicitly preview-only bindings, never simulated model results.
const routePreview = async route => {
  const request = route.request(), url = new URL(request.url()), path = url.pathname;
  if (url.origin !== runtime.origin) { external.push(url.origin + path); await route.abort(); return; }
  if (path === '/__phone-preview') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: phonePreviewHtml(url.searchParams.get('role')) });
  const asset = bundle.assets.get(path); if (asset) { await route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes }); return; }
  if (!path.startsWith('/api/fusion/') || path === '/api/fusion/session') { await route.continue(); return; }
  const json = value => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(value) });
  if (path === '/api/fusion/config') return json({ protocol, ruleHash, dataClass: 'fictional', supportedIndicators: indicators,
    modelRoute: 'disabled', features: { recordSplit: false, autoPreparation: false } });
  if (path === '/api/fusion/classes' && request.method() === 'POST') {
    const { localSessionId } = request.postDataJSON(), classId = 'offline-' + randomUUID();
    const binding = { enabled: true, dataClass: 'fictional', localSessionId, ruleHash, classId, contextVersion: 'offline-preview-v1' };
    bindings.set(classId, binding); return json(binding);
  }
  const [, classId, suffix] = path.match(/^\/api\/fusion\/classes\/([^/]+)(.*)$/) || [], binding = bindings.get(classId);
  if (binding && !suffix) return json({ protocol, ...binding, role: 'teacher', closed: false, observerCount: 0, supportedIndicators: indicators });
  if (binding && suffix === '/changes') return json({ protocol, changes: [], next_cursor: 0, has_more: false });
  if (binding && suffix === '/sources') return json({ protocol, classId, sources: [] });
  // Derived short-observation synchronization remains visibly unavailable.
  return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'PREVIEW_CLOUD_DISABLED', message: '本机体验未接通转写和分析，原音仍保存在本机。' } }) });
};
for (const browserContext of contexts) await browserContext.route('**/*', routePreview);
let stopping;
const close = () => stopping ??= (async () => {
  await Promise.all(contexts.map(item => item.close().catch(() => {}))); await runtime.stop();
  guidance.close(); interviews.close(); evidence.close(); materials.close(); online.close();
})();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void close(); });
const observerPage = context.pages()[0] || await context.newPage();
observerPage.on('pageerror', error => errors.push(error.message));
try {
  await observerPage.goto(runtime.origin + '/__phone-preview?role=observer');
  const page = observerPage.frame({ name: 'kdl-phone' });
  await page.goto(runtime.origin + '/m027-connect.html#member=' + peerCredential.token);
  const settled = () => page.waitForFunction(() => document.querySelector('.m027-card-portal')?.dataset.entry === 'settled');
  await page.locator('[data-action="create"]').first().waitFor(); await settled();
  await page.locator('[data-action="create"]').first().click();
  await page.locator('#class-name').fill('访谈体验课（本机）'); await page.locator('[data-panel-ok]').click(); await settled();
  await page.locator('[data-action="objects"]:visible').first().click(); await page.locator('#candidate-names').fill('虚构小甲、虚构小乙');
  await page.locator('[data-panel-ok]').click(); await settled();
  assert.equal(await page.locator('.candidate-card').count(), 2);
  await page.locator('.candidate-card').first().click();
  if (!verify) {
    await page.getByTestId('online-local-switch').click();
    await page.getByTestId('online-card-' + classroom.id).click();
    await page.getByTestId('online-go').waitFor();
    await page.getByTestId('online-own-deck').waitFor();
  }
  await page.evaluate(() => { document.title = 'KDL · 观察端｜单屏测试'; });
  const adminPage = adminContext.pages()[0] || await adminContext.newPage();
  adminPage.on('pageerror', error => errors.push(error.message));
  await adminPage.goto(runtime.origin + '/__phone-preview?role=administrator');
  const adminFrame = adminPage.frame({ name: 'kdl-phone' });
  await adminFrame.goto(runtime.origin + '/m027-connect.html#member=' + credential.token);
  await adminFrame.getByTestId('online-tab-classes').click();
  await adminFrame.getByTestId('online-create-class').waitFor();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const output = resolve(appRoot, 'evidence', 'm028-workbench-offline-' + stamp); await mkdir(output, { recursive: true });
  const phoneLayouts = [];
  if (verify) for (const outer of [observerPage, adminPage]) {
    const original = outer.viewportSize();
    for (const viewport of [{ width: 1220, height: 980 }, { width: 1920, height: 1080 }, { width: 680, height: 700 }]) {
      await outer.setViewportSize(viewport);
      await outer.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
      const layout = await outer.evaluate(() => {
        const device = document.querySelector('.device').getBoundingClientRect(), frame = document.querySelector('iframe');
        return { width: innerWidth, height: innerHeight, center: device.x + device.width / 2,
          fits: device.top >= 0 && device.bottom <= innerHeight && device.left >= 0 && device.right <= innerWidth,
          border: parseFloat(getComputedStyle(document.querySelector('.phone')).borderWidth), phoneWidth: frame.contentWindow.innerWidth, phoneHeight: frame.contentWindow.innerHeight };
      });
      assert.ok(Math.abs(layout.center - layout.width / 2) < 1 && layout.fits && layout.border >= 3);
      assert.equal(layout.phoneWidth, 390); assert.equal(layout.phoneHeight, 844); phoneLayouts.push(layout);
    }
    await outer.setViewportSize(original);
  }
  for(const frame of [page,adminFrame]) await frame.waitForFunction(()=>document.getAnimations().filter(animation=>animation.effect?.getTiming().iterations!==Infinity).every(animation=>animation.playState!=='running'));
  await observerPage.screenshot({ path: resolve(output, 'workbench.png') });
  await adminPage.screenshot({ path: resolve(output, 'administrator.png') });
  if (verify) {
    await page.locator('[data-action="go"]').click();
    await page.getByTestId('fusion-workspace').waitFor();
    await page.getByTestId('observation-messages').click(); await page.getByTestId('online-message-panel').waitFor();
    assert.equal(await page.locator('[data-kind="handoff"]').count(),4);
    await page.getByTestId('online-message-close').click(); await page.getByTestId('online-message-panel').waitFor({state:'detached'});
    await page.getByTestId('interview-entry').locator('summary').click();
    await page.getByTestId('interview-more-open').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-dialog"]')?.dataset.morph === 'open');
    const interviewLayout = await page.getByTestId('interview-dialog').evaluate(dialog => {
      const body = dialog.querySelector('.interview-body'), heading = dialog.querySelector('.interview-heading');
      const rect = dialog.getBoundingClientRect(), headRect = heading.getBoundingClientRect();
      return { contentFits: body.clientWidth <= dialog.clientWidth + 1 && headRect.left >= rect.left - 1 && headRect.right <= rect.right + 1,
        padding: getComputedStyle(dialog).padding, timerSize: parseFloat(getComputedStyle(dialog.querySelector('.interview-timer')).fontSize),
        recorderHeight: dialog.querySelector('.interview-recorder-card').getBoundingClientRect().height,
        readingHeight: dialog.querySelector('.interview-content').getBoundingClientRect().height };
    });
    assert.equal(interviewLayout.contentFits, true); assert.equal(interviewLayout.padding, '0px'); assert.ok(interviewLayout.timerSize >= 28);
    assert.ok(interviewLayout.recorderHeight > 100 && interviewLayout.readingHeight > 200);
    await observerPage.screenshot({ path: resolve(output, 'interview-ready.png') });
    await page.getByTestId('interview-start').click();
    await page.waitForFunction(() => /正在录音/.test(document.querySelector('[data-testid="interview-status"]')?.textContent));
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="interview-status"]')?.dataset.savedChunks) > 0);
    await page.getByTestId('interview-stop').click();
    await page.getByTestId('interview-task-audio').click();
    await page.getByTestId('interview-recordings').locator('audio').waitFor();
    await observerPage.screenshot({ path: resolve(output, 'interview-from-classroom.png') });
    assert.equal(cloudCalls, 0); assert.deepEqual(external, []); assert.deepEqual(errors, []);
  }
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ mode: 'COMPLETE_WORKBENCH_OFFLINE', verified: verify,
    buildHash: manifest.sha256, errors, external, cloudCalls, microphone: verify ? 'synthetic test only' : 'requested only after user clicks GO/start',
    reviewPages: ['observer', 'administrator'], phoneLayouts, state: 'separate temporary observer/admin accounts, isolated database and browser profiles; no deployment credentials; profiles retained' }, null, 2));
  console.log(JSON.stringify({ ready: true, mode: 'COMPLETE_WORKBENCH_OFFLINE', cloud: 'disabled', evidence: output, pages: ['observer', 'administrator'], pid: process.pid }));
  if (verify) await close();
  else { await observerPage.bringToFront(); await adminPage.bringToFront(); let remaining = contexts.length; for (const item of contexts) item.once('close', () => { if (--remaining === 0) void close(); }); }
} catch (error) {
  console.error(JSON.stringify({errors, previewFailure:error.message, ui:await observerPage.frame({name:'kdl-phone'})?.evaluate(()=>({
    messages:document.querySelector('[data-testid="observation-messages"]')?.disabled,
    back:document.querySelector('[data-testid="back-workbench"]')?.disabled,
    panels:[...document.querySelectorAll('dialog')].map(node=>({id:node.dataset.testid,open:node.open,hidden:node.hidden,display:getComputedStyle(node).display})),
  })).catch(()=>null)}));
  await close(); throw error;
}
