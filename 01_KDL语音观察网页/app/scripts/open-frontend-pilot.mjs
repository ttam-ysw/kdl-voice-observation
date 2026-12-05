// Complete current workbench, isolated fictional account and local databases.
// Cloud authorization is disabled; no deployment configuration or API key is read.
import { execFileSync } from 'node:child_process';
import { mkdtemp, mkdir, writeFile, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { resolve, join } from 'node:path';
import { createHash, randomBytes, randomUUID, X509Certificate } from 'node:crypto';
import assert from 'node:assert/strict';
import { appRoot } from './files.mjs';
import { buildFrontendPilot } from './frontend-pilot.mjs';
import { buildNuxtFrontend, nuxtAssets, frontendRelease } from './nuxt-frontend.mjs';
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
import { phonePreviewHtml, installNuxtPhonePreview } from './phone-preview-frame.mjs';
import { makeSourceRef } from '../fusion/online-evidence.mjs';
import { seedLocalPreview } from './pilot-local-preview-fixture.mjs';
import { observePreviewPage, capturePreviewFailure } from './verify-nuxt-bootstrap.mjs';
import { timelineFictionalProvider } from './interview-timeline-fictional-provider.mjs';

const nuxtMode=process.argv.includes('--nuxt');
const nuxtTgmd=process.argv.includes('--verify-nuxt-tgmd');
const previewTgmdScore=process.argv.includes('--preview-tgmd-score');
const previewTgmdReport=process.argv.includes('--preview-tgmd-report');
const previewTgmdRosters=process.argv.includes('--preview-tgmd-rosters');
const previewTgmdCollaboration=process.argv.includes('--preview-tgmd-collaboration');
const previewTgmd=process.argv.includes('--preview-tgmd')||previewTgmdScore||previewTgmdReport||previewTgmdRosters||previewTgmdCollaboration;
if(previewTgmdReport&&process.argv.some(arg=>['--preview-tgmd','--preview-tgmd-score','--preview-tgmd-rosters','--preview-tgmd-collaboration'].includes(arg)))throw Error('NUXT_TGMD_PREVIEW_MODES_ARE_EXCLUSIVE');
if(previewTgmd&&(!nuxtMode||process.argv.some(arg=>arg.startsWith('--verify'))))throw Error('NUXT_TGMD_PREVIEW_REQUIRES_MANUAL_NUXT_MODE');
if(previewTgmdRosters&&previewTgmdScore)throw Error('NUXT_TGMD_PREVIEW_MODES_ARE_EXCLUSIVE');
if(previewTgmdCollaboration&&process.argv.some(arg=>['--preview-tgmd','--preview-tgmd-score','--preview-tgmd-rosters'].includes(arg)))throw Error('NUXT_TGMD_PREVIEW_MODES_ARE_EXCLUSIVE');
if(nuxtTgmd && (!nuxtMode || process.argv.some(arg=>arg.startsWith('--verify-') && arg!=='--verify-nuxt-tgmd')))throw Error('NUXT_TGMD_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
const classroomNitroMode=process.argv.includes('--classroom-nitro');
const useBuiltNuxt=process.argv.includes('--use-built-nuxt');
const nuxtFoundation=process.argv.includes('--verify-nuxt-foundation');
const nuxtWorkspace=process.argv.includes('--verify-nuxt-workspace');
const nuxtUiMotion=process.argv.includes('--verify-nuxt-ui-motion');
const recordingStartup = process.argv.includes('--verify-nuxt-recording-startup');
const nuxtPhoneUi = recordingStartup || process.argv.includes('--verify-nuxt-phone-ui');
if(nuxtPhoneUi && (!nuxtMode || process.argv.some(arg=>arg.startsWith('--verify-') && arg!==(recordingStartup ? '--verify-nuxt-recording-startup' : '--verify-nuxt-phone-ui'))))throw Error('NUXT_PHONE_UI_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
const nuxtCapture=process.argv.includes('--verify-nuxt-capture');
const nuxtTranscription=process.argv.includes('--verify-nuxt-transcription');
const nuxtInterview=process.argv.includes('--verify-nuxt-interview');
const nuxtSyncExport=process.argv.includes('--verify-nuxt-sync-export');
const nuxtCommands=process.argv.includes('--verify-nuxt-commands');
const nuxtShells=process.argv.includes('--verify-nuxt-shells');
if(nuxtShells && (!nuxtMode || process.argv.some(arg=>arg.startsWith('--verify-') && arg!=='--verify-nuxt-shells')))throw Error('NUXT_SHELLS_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
const nuxtBootstrap=process.argv.includes('--verify-nuxt-bootstrap');
if(nuxtBootstrap && (!nuxtMode || process.argv.some(arg=>arg.startsWith('--verify-') && arg!=='--verify-nuxt-bootstrap')))throw Error('NUXT_BOOTSTRAP_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
if(nuxtCommands && (!nuxtMode || process.argv.some(arg=>arg.startsWith('--verify-') && arg!=='--verify-nuxt-commands')))throw Error('NUXT_COMMANDS_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
if(nuxtSyncExport && (!nuxtMode || process.argv.some(arg=>arg.startsWith('--verify-') && arg!=='--verify-nuxt-sync-export')))throw Error('NUXT_SYNC_EXPORT_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
if(nuxtInterview && (!nuxtMode || process.argv.some(arg=>arg.startsWith('--verify-') && arg!=='--verify-nuxt-interview')))throw Error('NUXT_INTERVIEW_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
const previewMode = nuxtMode ? previewTgmdCollaboration ? 'NUXT_TGMD_COLLABORATION_PREVIEW' : nuxtTgmd ? 'NUXT_TGMD' : nuxtPhoneUi ? 'NUXT_PHONE_UI' : nuxtShells ? 'NUXT_SHELLS' : nuxtBootstrap ? 'NUXT_BOOTSTRAP' : nuxtCommands ? 'NUXT_COMMANDS' : nuxtSyncExport ? 'NUXT_SYNC_EXPORT' : nuxtInterview ? 'NUXT_INTERVIEW' : nuxtTranscription ? 'NUXT_TRANSCRIPTION' : nuxtCapture ? 'NUXT_CAPTURE_CORE' : nuxtUiMotion ? 'NUXT_UI_REPAIR' : 'NUXT_PHASE1' : 'VUE_FRONTEND_PILOT';
const panelsOnly=process.argv.includes('--verify-local-panels');
const transitionsOnly=process.argv.includes('--verify-transitions');
const contractChecks=process.argv.includes('--verify-contracts');
const contractsOnly=process.argv.includes('--verify-contracts-only');
const completeChecks=process.argv.includes('--verify-complete');
const advancedOnly=process.argv.includes('--verify-advanced-only');
const verify = nuxtTgmd||process.argv.includes('--verify')||panelsOnly||transitionsOnly||contractChecks||contractsOnly||completeChecks||advancedOnly||nuxtFoundation||nuxtWorkspace||nuxtUiMotion||nuxtPhoneUi||nuxtCapture||nuxtTranscription||nuxtInterview||nuxtSyncExport||nuxtCommands||nuxtBootstrap||nuxtShells;
if (nuxtFoundation && !nuxtMode) throw Error('NUXT_MODE_REQUIRED');
if (nuxtWorkspace && !nuxtMode) throw Error('NUXT_MODE_REQUIRED');
if (nuxtUiMotion && !nuxtMode) throw Error('NUXT_MODE_REQUIRED');
if (nuxtCapture && !nuxtMode) throw Error('NUXT_MODE_REQUIRED');
if (nuxtTranscription && !nuxtMode) throw Error('NUXT_MODE_REQUIRED');
if (nuxtTranscription && (nuxtWorkspace || nuxtFoundation || nuxtUiMotion || nuxtCapture)) throw Error('NUXT_TRANSCRIPTION_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
if (nuxtUiMotion && (nuxtWorkspace || nuxtFoundation || nuxtCapture)) throw Error('NUXT_UI_MOTION_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
if (nuxtCapture && (nuxtWorkspace || nuxtFoundation)) throw Error('NUXT_CAPTURE_REQUIRES_ITS_OWN_FICTIONAL_FIXTURE');
if (useBuiltNuxt && !nuxtMode) throw Error('NUXT_MODE_REQUIRED');
if (nuxtMode && process.argv.slice(2).some(arg => !['--classroom-nitro', '--nuxt', '--use-built-nuxt', '--verify-nuxt-foundation', '--verify-nuxt-workspace', '--verify-nuxt-ui-motion', '--verify-nuxt-phone-ui','--verify-nuxt-recording-startup', '--verify-nuxt-capture', '--verify-nuxt-transcription', '--verify-nuxt-interview', '--verify-nuxt-sync-export', '--verify-nuxt-commands', '--verify-nuxt-bootstrap', '--verify-nuxt-shells','--verify-nuxt-tgmd','--preview-tgmd','--preview-tgmd-score','--preview-tgmd-rosters','--preview-tgmd-collaboration','--preview-tgmd-report'].includes(arg)))
  throw Error('NUXT_MODE_SUPPORTS_NUXT_CHECKS_ONLY');
if (process.argv.slice(2).some(arg => !['--classroom-nitro','--nuxt','--use-built-nuxt','--verify-nuxt-foundation','--verify-nuxt-workspace','--verify-nuxt-ui-motion','--verify-nuxt-phone-ui','--verify-nuxt-recording-startup','--verify-nuxt-capture','--verify-nuxt-transcription', '--verify-nuxt-interview', '--verify-nuxt-sync-export','--verify-nuxt-commands','--verify-nuxt-bootstrap','--verify-nuxt-shells','--verify','--verify-local-panels','--verify-transitions','--verify-contracts','--verify-contracts-only','--verify-complete','--verify-advanced-only','--verify-nuxt-tgmd','--preview-tgmd','--preview-tgmd-score','--preview-tgmd-rosters','--preview-tgmd-collaboration','--preview-tgmd-report'].includes(arg))) throw Error('UNKNOWN_PREVIEW_ARGUMENT');
const directory = await mkdtemp(join(tmpdir(), 'kdl-frontend-pilot-'));
const account = 'fictional-interview-observer';
const peer = 'fictional-card-peer';
const credential = changeMember(directory, 'create', account);
const peerCredential = changeMember(directory, 'create', peer);
const members = openMembers(directory);
const online = openOnlineClassroomStore({ directory, members }); online.initializeAdmin(account);
const materials = openSharedMaterialStore({ directory, onlineClassrooms: online });
const evidence = openEvidenceStore({ directory, onlineClassrooms: online, onlineMaterials: materials });
const interviews = openInterviewStore({ directory, onlineClassrooms: online, ...(nuxtInterview?{speechProvider:timelineFictionalProvider()}:{}) });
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
// Trust only this isolated fixture's public key. A broad CDP certificate-error
// bypass can enter a Chromium restart loop with intercepted HTTPS resources.
const previewCertificateArguments = ['--ignore-certificate-errors-spki-list=' + createHash('sha256')
  .update(new X509Certificate(certificate.cert).publicKey.export({ type: 'spki', format: 'der' })).digest('base64')];
const outputDirectory = resolve(appRoot, nuxtMode ? 'dist-current-observation-nuxt' : 'dist-current-observation-frontend-pilot');
let builtNuxt;
if (recordingStartup && process.env.KDL_STARTUP_STAGE) {
  const { loadFrontendStage } = await import('../backend/nuxt-frontend.mjs');
  const stage = await loadFrontendStage({ directory: resolve(process.env.KDL_STARTUP_STAGE) });
  builtNuxt = { assets: stage.assets, manifest: { sha256: stage.manifest.buildSha256 }, frontendStage: stage };
} else builtNuxt = useBuiltNuxt ? await nuxtAssets({ outputDirectory }) : null;
const manifest = builtNuxt?.manifest ?? await (nuxtMode ? buildNuxtFrontend : buildFrontendPilot)({ outputDirectory });
const bundle = nuxtMode ? builtNuxt ?? await nuxtAssets({ outputDirectory }) : await localAssets({ outputDirectory });
let cloudCalls = 0;
const disabled = () => { cloudCalls++; throw Error('OFFLINE_PREVIEW_CLOUD_DISABLED'); };
const authorization = { enabled: false, expiresAt: new Date(Date.now() - 60000).toISOString(), sessionCreatedAfter: Date.now(), remaining: () => 0, allow: disabled };
const transcriptionFixture = nuxtTranscription ? await (await import('./nuxt-transcription-checks.mjs')).createNuxtTranscriptionFixture() : null;
const loadedClassroomNitro = classroomNitroMode ? await (await import('../backend/nitro/load-classroom-nitro.mjs')).loadClassroomNitro() : undefined;
let classroomNitroRequests = 0;
let sharedMaterialNitroRequests = 0;
let interviewNitroRequests = 0;
let evidenceNitroRequests = 0;
let guidanceNitroRequests = 0;
let asrNitroRequests = 0;
const classroomNitro = loadedClassroomNitro && { listener: loadedClassroomNitro.listener,
  capabilities: loadedClassroomNitro.capabilities,
  async invokeClassroomNitro(...args) {
    classroomNitroRequests++;
    if (args[3]?.kind === 'materials') sharedMaterialNitroRequests++;
    if (args[3]?.kind === 'interviews') interviewNitroRequests++;
    if (args[3]?.kind === 'evidence') evidenceNitroRequests++;
    if (args[3]?.kind === 'guidance') guidanceNitroRequests++;
    if (args[3]?.kind === 'asr') asrNitroRequests++;
    return loadedClassroomNitro.invokeClassroomNitro(...args);
  } };
const runtime = await createTeamServer({ ...bundle, certificate, members, authorization: transcriptionFixture?.authorization ?? authorization, configuration: transcriptionFixture?.configuration ?? asrConfiguration({}),
  ...(nuxtMode ? { frontendRelease } : {}),
  onlineClassrooms: online, onlineMaterials: materials, onlineEvidence: evidence, onlineInterviews: interviews, onlineGuidance: guidance, classroomNitro,
  fusionBackend: { host: '127.0.0.1', port: 9, key: randomBytes(32) }, port: 0, entryPath: '/fusion-live.html', dependencies: transcriptionFixture?.dependencies ?? { transcribe: disabled } });
transcriptionFixture?.observeServer(runtime.server);
const { chromium, executablePath } = browserDependencies();
const context = await chromium.launchPersistentContext(join(directory, 'browser-profile'), { executablePath,
  headless: verify, ignoreHTTPSErrors: false, viewport: nuxtMode && verify ? { width: 390, height: 844 } : verify ? { width: 1220, height: 980 } : null,
  ...(verify ? { permissions: ['microphone'], args: [...previewCertificateArguments, '--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] } : { args: [...previewCertificateArguments, '--window-size=680,1000', '--window-position=30,20', '--no-proxy-server'] }) });
const adminContext = await chromium.launchPersistentContext(join(directory, 'admin-browser-profile'), { executablePath, headless: verify, ignoreHTTPSErrors: false, viewport: nuxtMode && verify ? { width: 390, height: 844 } : verify ? { width: 980, height: 980 } : null, args: [...previewCertificateArguments, '--window-size=680,1000', '--window-position=730,20', '--no-proxy-server'] });
const contexts = [context, adminContext];
if (recordingStartup) {
  const { installProbe } = await import('./recording-startup-benchmark.mjs');
  await context.addInitScript(installProbe, {});
}
if (nuxtMode && !verify) {
  await context.addInitScript(installNuxtPhonePreview, 'observer');
  await adminContext.addInitScript(installNuxtPhonePreview, 'administrator');
}
const errors = [], external = [], bindings = new Map(), protocol = 'kdl.fusion.v1', ruleHash = 'f'.repeat(64);
let localSyncAcknowledgements = false;
const indicators = guidanceCatalog.indicators.map(item => item.id);
// The old local observation entry needs class metadata even without analysis.
// These are explicitly preview-only bindings, never simulated model results.
const routePreview = async route => {
  const request = route.request(), url = new URL(request.url()), path = url.pathname;
  if (url.origin !== runtime.origin) { external.push(url.origin + path); await route.abort(); return; }
  if (path === '/__phone-preview') return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: phonePreviewHtml(url.searchParams.get('role')) });
  const asset = bundle.assets.get(path); if (asset && !nuxtMode) { await route.fulfill({ status: 200, contentType: asset.type, body: asset.bytes }); return; }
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
  // Test-only local receipt adapter: no ASR, classification or evidence is generated.
  if (verify && localSyncAcknowledgements && binding && suffix === '/record-events' && request.method() === 'POST') return json({protocol,receipts:request.postDataJSON().events.map(event=>({event_id:event.event_id,accepted:true}))});
  // Derived short-observation synchronization remains visibly unavailable.
  return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'PREVIEW_CLOUD_DISABLED', message: '本机体验未接通转写和分析，原音仍保存在本机。' } }) });
};
for (const browserContext of contexts) await browserContext.route('**/*', routePreview);
let stopping;
const close = () => stopping ??= (async () => {
  transcriptionFixture?.releaseAll();
  await Promise.all(contexts.map(item => item.close().catch(() => {}))); await runtime.stop();
  guidance.close(); interviews.close(); evidence.close(); materials.close(); online.close();
})();
for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => { void close(); });
// The fixture bootstrap above is derived from open-workbench-offline.mjs;
// independent temporary databases, fictitious members, disabled cloud calls.
let observerPage = context.pages()[0] || await context.newPage();
const adminPage = adminContext.pages()[0] || await adminContext.newPage();
for (const page of [observerPage, adminPage]) page.on('pageerror', error => errors.push(error.message));
const previewDiagnostics = new Map([[observerPage, observePreviewPage(observerPage, 'observer')], [adminPage, observePreviewPage(adminPage, 'administrator')]]);
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const output = resolve(appRoot, 'evidence', (nuxtMode ? nuxtShells ? 'nuxt-shells-' : nuxtBootstrap ? 'nuxt-bootstrap-' : nuxtCommands ? 'nuxt-commands-' : nuxtSyncExport ? 'nuxt-sync-export-' : nuxtInterview ? 'nuxt-interview-' : nuxtTranscription ? 'nuxt-transcription-' : nuxtCapture ? 'nuxt-capture-' : nuxtUiMotion ? 'nuxt-ui-motion-' : nuxtWorkspace ? 'nuxt-phase1-' : 'nuxt-preview-' : 'frontend-pilot-') + stamp); await mkdir(output, { recursive: true });
const checks = [];
const check = (name, value) => { checks.push({ name, passed: !!value }); assert.ok(value, name); };
const settled = frame => frame.waitForFunction(() => document.getAnimations().filter(a => a.effect?.getTiming().iterations !== Infinity).every(a => a.playState !== 'running'));
// Measure the rendered publication: a grid-column declaration alone cannot
// prove its parent is a grid (the shared action bar once overrode it with flex).
async function verifyBuiltActionBarLayouts() {
  const originalUrl = adminFrame.url(), originalViewport = adminPage.viewportSize();
  const evidence = [];
  const near = (a, b) => Math.abs(a - b) <= 1;
  const pair = (bar, first, second) => !!first && !!second
    && near(first.top, second.top) && near(first.bottom, second.bottom)
    && near(first.width, second.width) && near(first.left, bar.left) && near(second.right, bar.right)
    && second.left - first.right >= 4 && first.width < bar.width * .6;
  const full = (bar, button) => !!button && near(button.left, bar.left)
    && near(button.right, bar.right) && near(button.width, bar.width);
  const cases = [
    { name: 'management-home', doc: 'DOC-12', path: '/management', ready: 'online-create-class', selector: '.kdl-management-tools', ids: [['online-create-class', 'online-rosters', 'online-accounts']] },
    { name: 'management-detail', doc: 'DOC-15', path: '/classes/' + classroom.id + '/manage', ready: 'online-management-detail', selector: '.kdl-class-management [data-kdl-ui="actions"]', ids: [['', ''], ['online-class-settings', 'online-invite', 'online-assign', 'online-delegated-open', 'online-close-class']] },
    { name: 'materials', doc: 'DOC-16', path: '/classes/' + classroom.id + '/materials', ready: 'pilot-materials', selector: '.pilot-material-actions', ids: [['pilot-material-refresh', 'pilot-sync', 'pilot-material-detail']] },
  ];
  try {
    for (const width of [320, 390, 430]) {
      await adminPage.setViewportSize({ width, height: 844 });
      for (const item of cases) {
        await adminFrame.goto(runtime.origin + '/app' + item.path);
        await adminFrame.getByTestId(item.ready).waitFor({ state: 'visible' }); await settled(adminFrame);
        // The initial material read deliberately disables refresh until it settles.
        // Verify the usable state after that real request, not its loading frame.
        if (item.name === 'materials') await adminFrame.waitForFunction(() => {
          const refresh = document.querySelector('[data-testid="pilot-material-refresh"]');
          return refresh instanceof HTMLButtonElement && !refresh.disabled;
        });
        await adminFrame.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
        const geometry = await adminFrame.evaluate(selector => {
          const rect = node => { const r = node.getBoundingClientRect(); return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, height: r.height }; };
          const screen = rect(document.querySelector('#app'));
          const bars = [...document.querySelectorAll(selector)].map(node => ({ ...rect(node), display: getComputedStyle(node).display,
            buttons: [...node.querySelectorAll('button')].map(button => {
              const box = rect(button), css = getComputedStyle(button), x = (box.left + box.right) / 2, y = (box.top + box.bottom) / 2;
              const ancestors = []; let parent = button.parentElement;
              while (parent) {
                const style = getComputedStyle(parent), clip = rect(parent);
                if (/(?:hidden|clip|auto|scroll)/.test(style.overflowX) || /(?:hidden|clip|auto|scroll)/.test(style.overflowY))
                  ancestors.push({ horizontal: /(?:hidden|clip|auto|scroll)/.test(style.overflowX), vertical: /(?:hidden|clip|auto|scroll)/.test(style.overflowY), ...clip });
                parent = parent.parentElement;
              }
              return { ...box, testId: button.dataset.testid ?? '', text: button.textContent.trim(), disabled: button.disabled,
                reachable: box.width > 0 && box.height >= 40 && css.visibility === 'visible' && Number(css.opacity) > 0
                  && box.left >= screen.left - 1 && box.right <= screen.right + 1 && box.top >= screen.top - 1 && box.bottom <= screen.bottom + 1
                  && box.left >= -1 && box.right <= innerWidth + 1 && box.top >= -1 && box.bottom <= innerHeight + 1
                  && document.elementFromPoint(x, y)?.closest('button') === button
                  && ancestors.every(clip => (!clip.horizontal || box.left >= clip.left - 1 && box.right <= clip.right + 1)
                    && (!clip.vertical || box.top >= clip.top - 1 && box.bottom <= clip.bottom + 1)) };
            }) }));
          return { screen, bars, viewport: { width: innerWidth, height: innerHeight }, page: { width: document.documentElement.scrollWidth, height: document.documentElement.scrollHeight } };
        }, item.selector);
        const label = item.doc + ' ' + item.name + ' at ' + width;
        evidence.push({ width, page: item.name, requirement: item.doc, geometry });
        await writeFile(resolve(output, 'action-layout-' + item.name + '-' + width + '.json'), JSON.stringify(geometry, null, 2));
        await adminPage.screenshot({ path: resolve(output, 'action-layout-' + item.name + '-' + width + '.png') });
        const bars = geometry.bars, bar = bars.at(-1), buttons = bar?.buttons ?? [];
        check(label + ' retains every required action', bars.length === item.ids.length && bars.every((value, index) =>
          value.buttons.length === item.ids[index].length && value.buttons.every((button, position) => button.testId === item.ids[index][position])));
        if (item.name === 'management-home') {
          check(label + ' places the secondary actions in two equal actual columns', pair(bar, buttons[1], buttons[2]));
          check(label + ' places creation alone across the complete row above them', full(bar, buttons[0]) && buttons[0].bottom + 4 <= Math.min(buttons[1].top, buttons[2].top));
        } else if (item.name === 'management-detail') {
          check(label + ' keeps information and management actions in two actual columns', pair(bars[0], ...bars[0].buttons)
            && pair(bar, buttons[0], buttons[1]) && pair(bar, buttons[2], buttons[3])
            && Math.max(buttons[0].bottom, buttons[1].bottom) + 4 <= Math.min(buttons[2].top, buttons[3].top));
          check(label + ' places end-class alone across the final complete row', full(bar, buttons[4])
            && Math.max(...buttons.slice(0, 4).map(button => button.bottom)) + 4 <= buttons[4].top);
        } else {
          check(label + ' keeps refresh and upload in two equal actual columns', pair(bar, buttons[0], buttons[1]));
          check(label + ' places evidence and export alone across the complete row', full(bar, buttons[2])
            && Math.max(buttons[0].bottom, buttons[1].bottom) + 4 <= buttons[2].top);
        }
        check(label + ' keeps every enabled button visible, unclipped and pointer reachable without page scrolling',
          bars.flatMap(value => value.buttons).every(button => button.reachable && !button.disabled)
          && geometry.page.width <= geometry.viewport.width + 1 && geometry.page.height <= geometry.viewport.height + 1);
      }
    }
  } finally {
    await writeFile(resolve(output, 'action-layout-report.json'), JSON.stringify({ buildHash: manifest.sha256, apiHash: loadedClassroomNitro?.manifest.sha256, evidence,
      boundary: 'Actual frozen Nuxt pages and geometry, read-only navigation after the fictional workspace journey; no real-device or user acceptance.' }, null, 2));
    if (originalViewport) await adminPage.setViewportSize(originalViewport);
    await adminFrame.goto(originalUrl); await adminFrame.getByTestId('pilot-shell').waitFor({ state: 'visible' }); await settled(adminFrame);
  }
}
// The settled back intentionally leaves its 3D reading plane. Sample opening
// and closing separately, so a flat back is never mistaken for an early front.
async function verifyBuiltStudentDetailReading(framed = false) {
  const evidence = [];
  for (const width of framed ? [null] : [320, 390, 430]) {
    if (width) {
      await observerPage.setViewportSize({ width, height: 844 });
      // The UI-motion journey has also exercised desktop preview. For these
      // measurements restore the ordinary physical mobile layout; the next
      // framed pass explicitly reinstalls the existing preview presentation.
      await page.evaluate(() => { const root = document.documentElement; delete root.dataset.kdlPreview; for (const name of ['--kdl-viewport-width', '--kdl-viewport-height', '--kdl-preview-scale']) root.style.removeProperty(name); });
      await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))));
    }
    await page.getByTestId('online-own-deck').waitFor(); await settled(page);
    const card = page.locator('[data-testid="online-own-deck"] .candidate-card:not([hidden])').first();
    const point = await card.evaluate(node => {
      window.__readingOriginalCard = node; window.__readingFrames = []; window.__readingOpenDone = false;
      node.addEventListener('click', () => {
        const sample = () => { const dialog = document.querySelector('[data-testid="online-materials-dialog"]');
          if (dialog) { const rotor = dialog.querySelector('.online-card-detail-rotor'), front = dialog.querySelector('.online-card-detail-front>.candidate-card'), box = dialog.getBoundingClientRect(), frontBox = front.getBoundingClientRect(), css = getComputedStyle(front), m = new DOMMatrix(getComputedStyle(rotor).transform);
            window.__readingFrames.push({ phase: dialog.dataset.motionState, reading: dialog.dataset.detailReading, same: front === node, rotation: Math.atan2(-m.m13, m.m11) * 180 / Math.PI,
              width: box.width, height: box.height, frontWidth: frontBox.width, frontHeight: frontBox.height, display: css.display, visibility: css.visibility, opacity: css.opacity,
              sourceWidth: front.offsetWidth, parentWidth: front.parentElement.clientWidth,
              duration: dialog.getAnimations().find(a => a.effect?.getTiming().duration > 600)?.effect.getTiming().duration });
            if (dialog.dataset.motionState === 'open') { window.__readingOpenDone = true; return; }
          } requestAnimationFrame(sample);
        }; requestAnimationFrame(sample);
      }, { once: true });
      const box = node.getBoundingClientRect(), points = [];
      for (let row = 0; row < 15; row++) for (let col = 0; col < 11; col++) points.push({ x: box.left + box.width * (col + .5) / 11, y: box.top + box.height * (row + .5) / 15 });
      return points.find(p => p.x >= 0 && p.y >= 0 && p.x < innerWidth && p.y < innerHeight && document.elementFromPoint(p.x, p.y)?.closest('button') === node);
    });
    const label = framed ? 'phone-framed' : String(width);
    check('built student detail has an exposed real pointer target at ' + label, !!point); await observerPage.mouse.click(point.x, point.y);
    await page.waitForFunction(() => window.__readingOpenDone);
    const reading = await page.getByTestId('online-materials-dialog').evaluate(node => {
      const rotor = node.querySelector('.online-card-detail-rotor'), back = node.querySelector('.online-card-detail-back'), header = back.querySelector('.online-material-header'), main = back.querySelector('[data-testid="pilot-material-reader"]'), box = node.getBoundingClientRect(), b = back.getBoundingClientRect(), h = header.getBoundingClientRect(), content = main.getBoundingClientRect(), screen = document.querySelector('#app').getBoundingClientRect(), css = getComputedStyle(back), scale = b.width / back.offsetWidth;
      return { frames: window.__readingFrames, flat: node.dataset.detailReading, rotor: getComputedStyle(rotor).transform, rotorStyle: getComputedStyle(rotor).transformStyle,
        back: css.transform, filter: css.filter, headerInset: (h.left - b.left) / scale, mainInset: (content.left - b.left) / scale, rightInset: (b.right - h.right) / scale,
        same: node.querySelector('.candidate-card') === window.__readingOriginalCard, box: { left: box.left, right: box.right, top: box.top, bottom: box.bottom },
        screen: { left: screen.left, right: screen.right, top: screen.top, bottom: screen.bottom }, pageHeight: document.documentElement.scrollHeight, height: innerHeight };
    });
    const opening = reading.frames.filter(s => s.phase === 'opening' && s.reading !== 'flat'), fronts = opening.filter(s => Math.abs(s.rotation) < 70);
    await writeFile(resolve(output, 'student-detail-reading-' + label + '-opening.json'), JSON.stringify(reading, null, 2));
    check('built detail preserves a complete original-node flip and expansion at ' + label, opening.length > 5 && opening.every(s => s.same && s.sourceWidth > 80 && Math.abs(s.sourceWidth - s.parentWidth) <= 1)
      && opening.some(s => Math.abs(s.rotation) > 120) && Math.max(...opening.map(s => s.width)) - Math.min(...opening.map(s => s.width)) > 30
      && opening.some(s => Math.abs(s.duration - 850 / 1.15) < 1));
    check('built detail front stays painted before turning to the back at ' + label, fronts.length > 0 && fronts.every(s => s.frontWidth > 30 && s.frontHeight > 80 && s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > .99));
    check('built detail settled text has deliberate insets and a flat unfiltered plane at ' + label, reading.same && reading.flat === 'flat' && reading.rotor === 'none' && reading.rotorStyle === 'flat' && reading.back === 'none' && reading.filter === 'none' && reading.headerInset >= 15 && reading.mainInset >= 15 && reading.rightInset >= 15);
    check('built detail stays within its actual phone screen at ' + label, reading.box.left >= reading.screen.left - 1 && reading.box.right <= reading.screen.right + 1 && reading.box.top >= reading.screen.top - 1 && reading.box.bottom <= reading.screen.bottom + 1 && reading.pageHeight <= reading.height + 1);
    // Use the real explicit filter to include the fictional source rows too;
    // an empty student list alone would not exercise the reported text edge.
    await page.getByTestId('pilot-filter-student').selectOption(''); await page.locator('.online-record-excerpt').first().waitFor({ state: 'visible' });
    reading.sourceText = await page.locator('.online-record-excerpt').first().evaluate(node => { const back = node.closest('.online-card-detail-back'), box = back.getBoundingClientRect(), text = node.getBoundingClientRect(), scale = box.width / back.offsetWidth; return { leftInset: (text.left - box.left) / scale, rightInset: (box.right - text.right) / scale, text: node.textContent }; });
    await writeFile(resolve(output, 'student-detail-reading-' + label + '-source-text.json'), JSON.stringify(reading.sourceText, null, 2));
    check('built detail source text retains its actual row inset at ' + label, reading.sourceText.leftInset >= 24 && reading.sourceText.rightInset >= 24 && !!reading.sourceText.text.trim());
    await observerPage.screenshot({ path: resolve(output, 'student-detail-reading-' + label + '.png') });
    const closing = await page.getByTestId('online-materials-dialog').evaluate(async node => {
      const back = node.querySelector('.online-card-detail-back'), before = back.getBoundingClientRect(); node.querySelector('[data-testid="online-materials-close"]').click();
      await Promise.resolve(); const after = back.getBoundingClientRect(), samples = []; let duration;
      while (node.isConnected) { duration ??= node.getAnimations().find(a => a.effect?.getTiming().duration > 400)?.effect.getTiming().duration; const rotor = node.querySelector('.online-card-detail-rotor'), m = new DOMMatrix(getComputedStyle(rotor).transform), box = node.getBoundingClientRect(); samples.push({ rotation: Math.atan2(-m.m13, m.m11) * 180 / Math.PI, width: box.width, same: node.querySelector('.candidate-card') === window.__readingOriginalCard }); await new Promise(requestAnimationFrame); }
      return { jump: Math.max(...['left', 'top', 'width', 'height'].map(k => Math.abs(before[k] - after[k]))), duration, samples, originalReturned: window.__readingOriginalCard.isConnected && window.__readingOriginalCard.parentElement.classList.contains('online-student-fan'), focused: document.activeElement === window.__readingOriginalCard };
    });
    await writeFile(resolve(output, 'student-detail-reading-' + label + '-closing.json'), JSON.stringify(closing, null, 2));
    check('built detail reverse flip remains visually continuous and restores its exact original card at ' + label, closing.jump < 1.5 && Math.abs(closing.duration - 480 / 1.15) < 1 && closing.samples.length > 5 && closing.samples.every(s => s.same) && closing.samples.some(s => Math.abs(s.rotation) > 120) && closing.samples.some(s => Math.abs(s.rotation) < 70) && closing.originalReturned && closing.focused);
    evidence.push({ label, reading, closing });
  }
  await writeFile(resolve(output, framed ? 'student-detail-reading-phone-frame.json' : 'student-detail-reading-mobile.json'), JSON.stringify({ evidence, boundary: 'Actual fixed Nuxt publication and original card node; isolated fictional data; no real-device visual acceptance.' }, null, 2));
  if (!framed) await observerPage.setViewportSize({ width: 390, height: 844 });
}
let page, adminFrame;const reviewLocals=new Map();
try {
  for (const [outer, role, token] of [[observerPage, 'observer', peerCredential.token], [adminPage, 'administrator', credential.token]]) {
    if (!nuxtMode) await outer.goto(runtime.origin + '/__phone-preview?role=' + role);
    // Real security headers intentionally forbid framing. Nuxt checks use two
    // top-level pages, so CSP and X-Frame-Options are actually enforced.
    const frame = nuxtMode ? outer.mainFrame() : outer.frame({ name: 'kdl-phone' });
    await frame.goto(runtime.origin + '/m027-connect.html#member=' + token);
    await frame.getByTestId('pilot-class-list').waitFor();
    await frame.getByTestId('online-card-' + classroom.id).waitFor({ state: 'visible' });
    await frame.evaluate(({role,nuxtMode}) => { document.title = 'KDL · ' + (role === 'administrator' ? '管理端' : '观察端') + (nuxtMode ? '｜Nuxt工作台与卡牌' : '｜Vue试迁移'); }, {role,nuxtMode});
  }
  page = nuxtMode ? observerPage.mainFrame() : observerPage.frame({ name: 'kdl-phone' }); adminFrame = nuxtMode ? adminPage.mainFrame() : adminPage.frame({ name: 'kdl-phone' });
  if (!verify || transitionsOnly) for (const [frame, owner, title] of [[page,peer,'本地课堂 · 传接球练习'],[adminFrame,account,'本地课堂 · 个人准备']]) {
    reviewLocals.set(owner,await frame.evaluate(seedLocalPreview,{owner,title:title==='本地课堂 · 个人准备'?'本地课堂 · 管理员检查':title,sampleAudioBytes:Array.from(sampleAudio),ruleHash}));
    await frame.getByTestId('online-refresh-home').click();await frame.waitForFunction(()=>document.querySelector('[data-source="local"]'));
  }
  if (!nuxtTgmd && !previewTgmd) {
    await page.getByTestId('online-card-' + classroom.id).click();
    await page.getByTestId('online-own-deck').waitFor();
  }
  if (verify && !nuxtTgmd && !transitionsOnly && !contractsOnly && !advancedOnly && !nuxtFoundation && !nuxtWorkspace && !nuxtUiMotion && !nuxtPhoneUi && !nuxtCapture && !nuxtTranscription && !nuxtInterview && !nuxtSyncExport && !nuxtCommands && !nuxtBootstrap && !nuxtShells) {
    if(!panelsOnly){
    check('administrator starts in original workbench with two destinations', await adminFrame.getByTestId('online-tab-local').getAttribute('aria-current') === 'page' && await adminFrame.getByTestId('online-tab-classes').isVisible());
    check('workbench offers local creation and candidate objects',await adminFrame.getByTestId('pilot-create-local').isVisible() && await adminFrame.getByTestId('pilot-candidates').isVisible() && await adminFrame.getByTestId('online-create-class').count()===0);
    await adminFrame.getByTestId('pilot-candidates').click();await adminFrame.getByTestId('pilot-candidate-names').fill('蓝07、红03、绿12');await adminFrame.getByTestId('pilot-candidate-save').click();await adminFrame.getByTestId('pilot-candidate-editor').waitFor({state:'detached'});
    check('Vue workbench objects save to original account metadata',await adminFrame.evaluate(async owner=>{const repo=await(await import('/fusion-portal-store.js')).openFusionPortalStore(owner);try{return(await repo.read()).candidates.join('、')==='蓝07、红03、绿12';}finally{repo.close();}},account));
    await adminFrame.getByTestId('online-tab-classes').click();await adminFrame.getByTestId('online-create-class').waitFor();
    check('administrator has separate actual Vue management entry', await adminFrame.getByTestId('online-create-class').isVisible() && await adminFrame.getByTestId('pilot-create-local').count()===0);
    check('observer has no management action', await page.getByTestId('online-create-class').count() === 0);
    await adminFrame.getByTestId('online-rosters').click(); await adminFrame.getByTestId('online-new-roster').click();
    await adminFrame.getByTestId('online-school').fill('Vue虚构验证学校'); await adminFrame.getByTestId('online-class-name').fill('Vue验证班');
    await adminFrame.getByTestId('online-student-number').first().fill('21'); await adminFrame.getByTestId('online-student-name').first().fill('虚构新甲');
    await adminFrame.getByTestId('online-add-student').click();
    await adminFrame.getByTestId('online-student-number').nth(1).fill('22'); await adminFrame.getByTestId('online-student-name').nth(1).fill('虚构新乙');
    check('Vue roster adds rows on the same form', await adminFrame.getByTestId('online-roster-rows').locator('.online-roster-row').count() === 2);
    await adminFrame.getByTestId('online-dialog-save').click(); await adminFrame.getByTestId('pilot-roster-editor').waitFor({ state: 'detached' });
    const newRoster = online.workspace(account).rosters.find(r => r.schoolName === 'Vue虚构验证学校');
    check('Vue roster saves student names and numbers to backend', newRoster?.students.length === 2 && newRoster.students[1].number === '22');
    await adminFrame.getByTestId('online-back-list').click(); await adminFrame.getByTestId('online-create-class').click();
    await adminFrame.getByTestId('online-class-title').fill('Vue新建试验课堂'); await adminFrame.getByTestId('online-dialog-save').click();
    await adminFrame.getByTestId('online-dialog-save').click();
    await adminFrame.getByTestId('online-roster-select').selectOption(newRoster.id);
    check('new class selects all students from chosen roster', await adminFrame.locator('.pilot-checks input:checked').count() === 2);
    await adminFrame.getByTestId('online-dialog-save').click();
    check('Vue class editor defaults all plan indicators on', await adminFrame.getByTestId('online-indicators').locator('input:checked').count() === online.workspace(account).indicators.length);
    await adminFrame.getByTestId('online-dialog-save').click(); await adminFrame.getByTestId('pilot-class-editor').waitFor({ state: 'detached' });
    check('Vue create-class flow persists the complete classroom', online.workspace(account).classes.some(c => c.title === 'Vue新建试验课堂' && c.studentCount === 2));
    await adminFrame.getByTestId('online-back-list').click();
    await adminFrame.getByTestId('online-open-' + classroom.id).click();
    await adminFrame.getByTestId('online-management-detail').waitFor({ state: 'visible' });
    for (const [width, height] of [[320, 844], [390, 844], [430, 844], [390, 480]]) {
      await adminFrame.evaluate(({width,height}) => { window.frameElement.style.width = width + 'px'; window.frameElement.style.height = height + 'px'; }, {width,height});
      const geometry = await adminFrame.getByTestId('online-management-detail').evaluate(node => ({ overflow: document.documentElement.scrollHeight > innerHeight + 1,
        buttonsFit: [...node.querySelectorAll('button')].filter(b => b.getBoundingClientRect().width > 0).every(b => { const r = b.getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1 && r.top >= 0 && r.bottom <= innerHeight + 1; }) }));
      check('admin single-screen controls at ' + width + 'x' + height, !geometry.overflow && geometry.buttonsFit);
    }
    await adminFrame.evaluate(() => { window.frameElement.style.width = '390px'; window.frameElement.style.height = '844px'; });
    await adminFrame.getByTestId('online-class-settings').click();
    await adminFrame.getByTestId('online-class-title').fill('传接球与同伴配合（Vue已保存）');
    await adminFrame.getByTestId('online-dialog-save').click();
    await adminFrame.getByTestId('online-dialog-save').click();
    await adminFrame.getByTestId('online-dialog-save').click();
    await adminFrame.getByTestId('pilot-class-editor').waitFor({ state: 'detached' });
    check('Vue management writes to actual SQLite server', online.classDetails(account, classroom.id).classroom.title.includes('Vue已保存'));
    await page.getByTestId('online-refresh').click();
    await page.waitForFunction(() => document.querySelector('h1')?.textContent.includes('Vue已保存'));
    check('observer refresh receives administrator update', await page.locator('h1').textContent().then(v => v.includes('Vue已保存')));
    await page.getByTestId('online-section-materials').click();
    await page.getByTestId('pilot-material-preview-short-0').waitFor();
    check('Vue materials read shared originals', await page.getByTestId('pilot-material-preview-short-0').textContent().then(v => v.includes('传接球')));
    await page.getByTestId('pilot-material-preview-short-0').click();
    await page.getByTestId('online-material-text-preview-short-0').waitFor();
    check('Vue detail reads the exact selected original source', await page.getByTestId('online-material-text-preview-short-0').textContent().then(v => v.includes('传接球')) && await page.locator('[data-pilot-detail="vue"]').count() === 1);
    check('another observer has no text-revision control', await page.getByTestId('online-material-edit-preview-short-0').count() === 0);
    check('opening Vue detail does not automatically play or fetch audio', await page.locator('[data-testid="online-materials-dialog"] audio').count() === 0);
    await adminFrame.getByTestId('online-section-materials').click(); await adminFrame.getByTestId('pilot-material-preview-short-0').click();
    await adminFrame.getByTestId('online-material-text-preview-short-0').waitFor();
    const firstMaterial = materials.list(account, classroom.id).materials.find(m => m.id === 'preview-short-0');
    await adminFrame.getByTestId('online-material-play-preview-short-0').click();
    await adminFrame.getByTestId('online-material-audio-preview-short-0').waitFor();
    check('Vue detail plays verified original audio only on explicit request', await adminFrame.getByTestId('online-material-audio-preview-short-0').evaluate(async node => {
      const bytes = await (await fetch(node.src)).arrayBuffer(); return { bytes: bytes.byteLength, hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))).map(v => v.toString(16).padStart(2, '0')).join('') };
    }).then(value => value.bytes === firstMaterial.source.audio.byteLength && value.hash === firstMaterial.source.audio.sha256));
    await adminFrame.getByTestId('online-material-edit-preview-short-0').click();
    const revisedText = firstMaterial.firstTranscript.text + '（Vue版本化修订验证）';
    await adminFrame.getByTestId('online-material-edit-text').fill(revisedText); await adminFrame.getByTestId('online-material-edit-save').click();
    await adminFrame.getByTestId('online-material-edit-text').waitFor({state:'detached'});
    const revisedMaterial = materials.list(account, classroom.id).materials.find(m => m.id === 'preview-short-0');
    check('Vue revision preserves first transcript, audio hash and version history', revisedMaterial.effectiveText === revisedText && revisedMaterial.firstTranscript.text === firstMaterial.firstTranscript.text && revisedMaterial.source.audio.sha256 === firstMaterial.source.audio.sha256 && revisedMaterial.version === firstMaterial.version + 1 && revisedMaterial.revisions.length === 1);
    await adminFrame.getByRole('button', {name:'来源与历史',exact:true}).click();
    check('Vue source view shows immutable first text and actor history', await adminFrame.getByTestId('online-material-source-preview-short-0').textContent().then(v => v.includes(firstMaterial.firstTranscript.text) && v.includes('Vue版本化修订验证')));
    await adminFrame.getByRole('button', {name:'当前文字',exact:true}).click(); await adminFrame.getByTestId('online-material-edit-preview-short-0').click();
    await adminFrame.getByTestId('online-material-edit-text').fill('（待保存草稿）这份输入需要在并发冲突后保留。');
    materials.revise(account, 'preview-short-0', {operationId:randomUUID(),expectedVersion:revisedMaterial.version,text:revisedText+'（另一页面修改）'});
    await adminFrame.getByTestId('online-material-edit-save').click();
    await adminFrame.waitForFunction(() => document.querySelector('[data-pilot-detail="vue"] [role=alert]')?.textContent.includes('其他人'));
    check('concurrent text revision retains draft and does not overwrite newer version', await adminFrame.getByTestId('online-material-edit-text').inputValue().then(v=>v.includes('待保存草稿')) && materials.list(account,classroom.id).materials.find(m=>m.id==='preview-short-0').effectiveText.endsWith('另一页面修改）'));
    await adminPage.screenshot({path:resolve(output,'vue-detail-conflict.png')});
    await adminFrame.getByTestId('online-material-edit-cancel').click();
    for(const width of [320,390,430]) {
      await adminFrame.evaluate(width=>{window.frameElement.style.width=width+'px';},width);
      check('Vue detail controls fit at '+width,await adminFrame.locator('[data-pilot-detail="vue"]').evaluate(node=>document.documentElement.scrollHeight<=innerHeight+1 && [...node.querySelectorAll('button')].every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1;})));
    }
    await adminFrame.evaluate(()=>{window.frameElement.style.width='390px';});
    await adminPage.screenshot({path:resolve(output,'vue-material-detail.png')});
    await adminFrame.getByTestId('online-materials-close').click(); await adminFrame.getByTestId('online-materials-dialog').waitFor({state:'detached'});
    await adminFrame.getByTestId('online-section-materials').click(); await adminFrame.getByTestId('pilot-material-preview-interview-example').click();
    await adminFrame.getByTestId('pilot-interview-detail').waitFor();
    check('Vue interview row opens that interview directly',await adminFrame.getByTestId('pilot-interview-preview-interview-example').textContent().then(v=>v.includes('队友')));
    await adminFrame.getByTestId('pilot-interview-edit-preview-turn').click();
    await adminFrame.getByTestId('pilot-interview-edit-text').fill(text+'（Vue访谈原话修订）');
    await adminFrame.getByTestId('pilot-interview-edit-save').click(); await adminFrame.getByTestId('pilot-interview-edit-text').waitFor({state:'detached'});
    const interviewRevision = interviews.list(account,classroom.id).interviews.find(i=>i.id==='preview-interview-example');
    check('Vue interview revision keeps first words, audio and stale evidence history',interviewRevision.turns[0].effectiveText.endsWith('Vue访谈原话修订）')&&interviewRevision.turns[0].manualOriginal.text===text&&interviewRevision.turns[0].history.some(h=>h.action==='reviseTurn')&&interviewRevision.turns[0].evidence.current.stale===true&&interviewRevision.chunks[0].sha256===sha(sampleAudio));
    await adminFrame.getByRole('button',{name:'来源与历史',exact:true}).click();
    check('Vue interview source shows first text and revision actor',await adminFrame.getByTestId('pilot-interview-preview-interview-example').textContent().then(v=>v.includes(text)&&v.includes('体验管理员')));
    await adminFrame.getByRole('button',{name:'当前原话',exact:true}).click();
    await adminFrame.getByTestId('pilot-interview-tools').click(); await adminFrame.getByTestId('online-interviews-view').waitFor();
    await adminFrame.waitForFunction(()=>document.querySelector('[data-testid="online-interviews-view"]')?.textContent.includes('先看队友'));
    check('Vue interview keeps original audio/source/revision tools reachable',await adminFrame.getByTestId('online-interviews-view').textContent().then(v=>v.includes('原音')||v.includes('回听')));
    await adminFrame.getByTestId('online-materials-close').click(); await adminFrame.getByTestId('online-materials-dialog').waitFor({state:'detached'});
    await page.getByTestId('online-materials-close').click();
    await page.getByTestId('online-materials-dialog').waitFor({ state: 'detached' });
    await page.getByTestId('online-section-handoff').click();
    await page.getByTestId('online-handoff-stage').waitFor({ state: 'visible' });
    const receiving = online.classDetails(peer, classroom.id).classroom.handoffs.find(h => h.status === 'pending' && h.toMemberId === peer);
    check('waiting handoff retains original owner', online.classDetails(peer, classroom.id).classroom.assignments.some(a => a.studentId === receiving.studentIds[0] && a.memberId === account));
    await page.getByTestId('online-handoff-accept-' + receiving.id).click();
    await page.waitForFunction(id => !document.querySelector('[data-testid="online-handoff-card-' + id + '"]'), receiving.id);
    check('original handoff accepts through Pinia command adapter', online.classDetails(peer, classroom.id).classroom.assignments.some(a => a.studentId === receiving.studentIds[0] && a.memberId === peer));
    await page.getByTestId('online-section-observe').click();
    for (const width of [320, 390, 430]) {
      await page.evaluate(width => { const frame = window.frameElement; frame.style.width = width + 'px'; }, width);
      const fit = await page.evaluate(() => ({ width: innerWidth, pageScroll: document.documentElement.scrollHeight > innerHeight + 1,
        controls: [...document.querySelectorAll('[data-testid="pilot-materials"] footer button')].every(n => { const r = n.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight + 1 && r.left >= 0 && r.right <= innerWidth + 1; }) }));
      check('materials single-screen controls at ' + width, !fit.pageScroll && fit.controls);
    }
    await page.evaluate(() => { window.frameElement.style.width = '390px'; });
    await page.getByTestId('online-section-observe').click();
    const card = page.locator('[data-testid="online-own-deck"] .candidate-card').first();
    await card.evaluate(n => { n.__pilotIdentity = 'original-card'; });
    await page.getByTestId('online-refresh').click();
    await page.waitForFunction(() => !document.querySelector('[data-testid="online-refresh"]')?.disabled);
    check('shared-state refresh preserves card node', await card.evaluate(n => n.__pilotIdentity === 'original-card'));
    // Check the actual front face throughout expansion, not just an open dialog.
    await page.locator('[data-testid="online-own-deck"] .candidate-card').last().evaluate(card => { window.__pilotDetailCard = card; });
    await page.locator('[data-testid="online-own-deck"] .candidate-card').last().click();
    await page.getByTestId('online-materials-dialog').waitFor({ state: 'attached' });
    const detailMotion = await page.evaluate(async () => {
      const node = document.querySelector('[data-testid="online-materials-dialog"]'), samples = [];
      const duration = node.getAnimations().find(a => a.effect?.getTiming().duration > 600)?.effect.getTiming().duration;
      while (node.isConnected && node.dataset.motionState !== 'open') {
        const rotor = node.querySelector('.online-card-detail-rotor'), source = node.querySelector('.online-card-detail-front>.candidate-card');
        const matrix = new DOMMatrix(getComputedStyle(rotor).transform), style = getComputedStyle(source), box = source.getBoundingClientRect();
        samples.push({ phase: node.dataset.motionState, reading: node.dataset.detailReading, same: source === window.__pilotDetailCard, rotation: Math.atan2(-matrix.m13, matrix.m11) * 180 / Math.PI,
          width: box.width, height: box.height, display: style.display, opacity: style.opacity, position: style.position,
          parentWidth: source.parentElement.clientWidth, sourceWidth: source.offsetWidth, sourceHeight: source.offsetHeight });
        await new Promise(requestAnimationFrame);
      }
      return { duration, samples, open: node.dataset.motionState === 'open', scope: !!node.closest('.online-classroom-hub') };
    });
    check('student detail retains original card and styling during the full flip', detailMotion.scope && detailMotion.samples.length > 5
      && detailMotion.samples.every(s => s.same && s.position === 'absolute' && s.sourceWidth > 80 && s.sourceHeight > 100 && Math.abs(s.sourceWidth - s.parentWidth) <= 1));
    check('student detail plays complete accepted expansion timing', Math.abs(detailMotion.duration - 850 / 1.15) < 1 && detailMotion.open);
    const frontSamples = detailMotion.samples.filter(s => s.phase === 'opening' && s.reading !== 'flat' && Math.abs(s.rotation) < 70);
    check('student card front is visible before turning to the back', frontSamples.length > 0 && frontSamples.every(s => s.width > 30 && s.height > 80 && s.display !== 'none' && Number(s.opacity) > .99));
    await writeFile(resolve(output, 'student-card-motion.json'), JSON.stringify(detailMotion, null, 2));
    await observerPage.screenshot({ path: resolve(output, 'student-card-detail.png') });
    await page.getByTestId('online-materials-close').click();
    await page.getByTestId('online-materials-dialog').waitFor({ state: 'detached' });
    check('detail return restores the same student card and focus', await page.evaluate(() => window.__pilotDetailCard.isConnected && window.__pilotDetailCard.parentElement.classList.contains('online-student-fan') && document.activeElement === window.__pilotDetailCard));
    await page.locator('[data-testid="online-own-deck"] .candidate-card').last().click();
    await page.getByTestId('online-materials-dialog').waitFor({ state: 'attached' });
    await page.waitForTimeout(90);
    await page.getByTestId('online-materials-dialog').evaluate(node => { for (const effect of node.getAnimations({subtree:true})) { if (effect.effect?.getTiming().duration > 600) { effect.pause(); effect.currentTime = 110; } } });
    await observerPage.screenshot({ path: resolve(output, 'student-card-front-during-flip.png') });
    await page.getByTestId('online-materials-dialog').evaluate(node => { for (const effect of node.getAnimations({subtree:true})) if (effect.playState === 'paused') effect.play(); });
    const interrupted = await page.getByTestId('online-materials-dialog').evaluate(node => {
      const before = node.getBoundingClientRect(), rotor = node.querySelector('.online-card-detail-rotor'), from = getComputedStyle(rotor).transform;
      node.dispatchEvent(new Event('cancel', {cancelable:true})); const after = node.getBoundingClientRect();
      return { jump: Math.max(...['left','top','width','height'].map(k => Math.abs(before[k] - after[k]))), sameRotation: from === getComputedStyle(rotor).transform,
        closeDuration: node.getAnimations().find(a => a.effect?.getTiming().duration > 400)?.effect.getTiming().duration };
    });
    check('early return continues from the current pose with original close timing', interrupted.jump < 1.5 && interrupted.sameRotation && Math.abs(interrupted.closeDuration - 480 / 1.15) < 1);
    await page.getByTestId('online-materials-dialog').waitFor({ state: 'detached' });
    await observerPage.emulateMedia({reducedMotion:'reduce'});
    await page.locator('[data-testid="online-own-deck"] .candidate-card').last().click();
    await page.waitForFunction(() => document.querySelector('[data-testid="online-materials-dialog"]')?.dataset.motionState === 'open');
    check('reduced-motion detail remains readable without a running flip', await page.getByTestId('online-materials-dialog').evaluate(node => node.getBoundingClientRect().height > 400 && node.getAnimations({subtree:true}).every(a => a.playState !== 'running')));
    await page.getByTestId('online-materials-close').click(); await page.getByTestId('online-materials-dialog').waitFor({ state:'detached' });
    await observerPage.emulateMedia({reducedMotion:'no-preference'});
    await page.getByTestId('online-go').click();
    await page.getByTestId('fusion-workspace').waitFor();
    check('Vue GO opens established recorder', await page.getByTestId('record-button').isVisible());
    await page.getByTestId('observation-messages').click(); await page.getByTestId('pilot-messages').waitFor();
    check('existing recorder opens Vue message navigation', await page.getByTestId('pilot-messages').isVisible());
    await page.getByTestId('pilot-messages').getByRole('button', { name: '返回', exact: true }).click(); await page.getByTestId('pilot-messages').waitFor({ state: 'detached' });
    await page.getByTestId('record-button').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
    await page.getByTestId('record-button').focus(); await observerPage.keyboard.down(' ');
    await page.waitForFunction(() => document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed') === 'true');
    await page.waitForTimeout(1200); await observerPage.keyboard.up(' ');
    await page.locator('[data-testid^="manual-"]').filter({ hasText: '手动输入' }).last().click();
    await page.getByTestId('record-text-input').fill('（试迁移合成录音）学生01主动提醒同伴接应。这是人工输入的示例，未调用转写。');
    await page.getByTestId('save-record-text').click();
    const readOriginals = () => page.evaluate(async () => {
      const store = await (await import('/data/indexeddb-store.mjs')).openObservationStore();
      try { const rows = [];
        for (const id of (await store.listSessionIds()).filter(id => id.startsWith('online-'))) {
          const saved = await store.read(id); rows.push({ id, records: saved.envelope.snapshot.records,
            blobs: await Promise.all([...saved.blobs].filter(([key]) => key.startsWith('audio/')).map(async ([key, blob]) => ({ key, bytes: blob.bytes.byteLength,
              hash: Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', blob.bytes))).map(v => v.toString(16).padStart(2, '0')).join('') }))) });
        } return rows;
      } finally { store.close(); }
    });
    await page.waitForFunction(() => document.querySelector('.obs-records .record-card') || document.querySelector('[data-testid="back-workbench"]')?.disabled === false);
    const originals = await readOriginals();
    check('short capture commits original bytes and manual first text', originals.some(row => row.blobs.some(b => b.bytes > 0) && row.records.length > 0));
    await observerPage.screenshot({ path: resolve(output, 'short-record-saved.png') });
    await page.getByTestId('interview-entry').locator('summary').click();
    await page.getByTestId('interview-more-open').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-dialog"]')?.dataset.morph === 'open');
    await page.getByTestId('interview-start').click();
    await page.waitForFunction(() => /正在录音/.test(document.querySelector('[data-testid="interview-status"]')?.textContent));
    await page.waitForFunction(() => Number(document.querySelector('[data-testid="interview-status"]')?.dataset.savedChunks) > 0);
    await page.getByTestId('interview-stop').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-dialog"]')?.dataset.recordingPhase === 'stopped' && !document.querySelector('[data-testid="interview-new"]')?.disabled);
    await page.getByTestId('interview-task-audio').click();
    await page.getByTestId('interview-recordings').locator('audio').waitFor();
    check('original synthetic recorder persists playable browser audio', await page.getByTestId('interview-recordings').locator('audio').count() > 0);
    await observerPage.screenshot({ path: resolve(output, 'saved-interview.png') });
    await page.getByTestId('interview-close').click();
    await page.getByTestId('interview-dialog').waitFor({ state: 'detached' });
    await page.getByTestId('back-workbench').click();
    await page.getByTestId('online-go').waitFor({ state: 'visible' });
    check('leaving Vue observation only pauses that observer', online.classDetails(peer, classroom.id).classroom.members.find(m => m.memberId === peer).observation.state === 'paused' && online.classDetails(peer, classroom.id).classroom.status === 'open');
    await page.getByTestId('online-section-materials').click();
    await page.getByTestId('pilot-material-refresh').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="pilot-material-list"]')?.textContent.includes('试迁移合成录音'));
    await settled(page);
    check('materials transition leaves no clickable or visible old task', await page.evaluate(() => document.querySelector('[data-testid="pilot-observe"]').hidden && !document.querySelector('[data-page-ghost]') && !document.querySelector('.press-copy')));
    check('return to Vue materials automatically includes saved capture', await page.getByTestId('pilot-material-list').textContent().then(v => v.includes('试迁移合成录音')));
    await observerPage.screenshot({ path: resolve(output, 'materials-after-capture.png') });
    await page.goto(runtime.origin + '/fusion-live.html');
    await page.getByTestId('online-card-' + classroom.id).click();
    await page.getByTestId('online-go').waitFor();
    const restored = await readOriginals();
    check('page reload retains identical audio hashes and first records', JSON.stringify(restored) === JSON.stringify(originals));
    await page.getByTestId('online-go').click(); await page.getByTestId('fusion-workspace').waitFor();
    await page.getByTestId('interview-entry').locator('summary').click(); await page.getByTestId('interview-more-open').click();
    await page.waitForFunction(() => document.querySelector('[data-testid="interview-dialog"]')?.dataset.morph === 'open');
    await page.getByTestId('interview-task-audio').click(); await page.getByTestId('interview-recordings').locator('audio').waitFor();
    check('saved interview can be reopened after full Vue reload', await page.getByTestId('interview-recordings').locator('audio').count() > 0);
    await page.getByTestId('interview-close').click(); await page.getByTestId('interview-dialog').waitFor({ state: 'detached' });
    await page.getByTestId('back-workbench').click(); await page.getByTestId('online-go').waitFor();
    }else{await adminFrame.getByTestId('pilot-candidates').click();await adminFrame.getByTestId('pilot-candidate-names').fill('蓝07、红03、绿12');await adminFrame.getByTestId('pilot-candidate-save').click();await adminFrame.getByTestId('pilot-candidate-editor').waitFor({state:'detached'});await adminFrame.getByTestId('online-tab-classes').click();await adminFrame.getByTestId('online-open-'+classroom.id).click();await adminFrame.getByTestId('online-management-detail').waitFor();}
    await page.goto(runtime.origin + '/legacy.html'); await page.locator('.m027-card-portal').waitFor();
    check('preserved original workbench is operable beside pilot', await page.locator('.m027-card-portal').count() === 1);
    await page.locator('[data-action="create"]:visible').click(); await page.locator('#class-name').fill('原版创建的本地课堂'); await page.locator('[data-panel-ok]').click();
    await page.waitForFunction(()=>document.querySelector('.class-heading h2')?.textContent==='原版创建的本地课堂');
    const legacyLocal = await page.evaluate(async owner=>{const metadata=await(await import('/fusion-portal-store.js')).openFusionPortalStore(owner);try{return(await metadata.read()).classes.find(c=>c.title==='原版创建的本地课堂');}finally{metadata.close();}},peer);
    await page.goto(runtime.origin+'/fusion-live.html'); await page.getByTestId('pilot-local-'+legacyLocal.id).waitFor();
    check('unified Vue list reads original account-local metadata without conversion',await page.getByTestId('pilot-local-'+legacyLocal.id).isVisible());
    check('public online class precedes red mobile local class',await page.getByTestId('pilot-class-list').locator('.pilot-class-tile').evaluateAll(nodes=>nodes[0].dataset.source==='online'&&nodes.some(n=>n.dataset.source==='local'&&n.querySelector('svg rect'))));
    for(const width of [320,390,430]){await page.evaluate(w=>{window.frameElement.style.width=w+'px';},width);check('unified list stays within one screen at '+width,await page.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1));}
    await page.evaluate(()=>{window.frameElement.style.width='390px';}); await observerPage.screenshot({path:resolve(output,'unified-class-list.png')});
    await page.getByTestId('pilot-local-'+legacyLocal.id).click(); await page.locator('.class-heading h2').waitFor();
    await settled(page);
    check('original local class opens its correct existing identity',await page.locator('.class-heading h2').textContent()==='原版创建的本地课堂');
    await page.getByTestId('pilot-local-back').click(); await page.getByTestId('pilot-class-list').waitFor({state:'visible'});
    check('local browse returns to unified Vue list',await page.getByTestId('pilot-local-'+legacyLocal.id).isVisible());
    await page.getByTestId('pilot-create-local').click(); await page.getByTestId('pilot-local-title').fill('新版本地观察验证'); await page.getByTestId('pilot-local-save').click();
    await page.getByTestId('pilot-local-editor').waitFor({state:'detached'}); await page.waitForFunction(()=>document.querySelector('.class-heading h2')?.textContent==='新版本地观察验证');
    check('Vue creates local class and navigates to original card preparation',await page.locator('[data-action="objects"]:visible').count()>0);
    await page.locator('[data-action="objects"]:visible').first().click(); await page.locator('#candidate-names').fill('蓝01、红02'); await page.locator('[data-panel-ok]').click();
    await page.locator('#panel').waitFor({state:'hidden'}); await settled(page);
    await page.locator('.candidate-card[data-mode="select"]').first().click(); await page.locator('[data-action="go"]').waitFor({state:'visible'});
    await page.waitForFunction(()=>document.querySelector('[data-action="go"]')?.disabled===false); await page.locator('[data-action="go"]').click(); await page.getByTestId('fusion-workspace').waitFor();
    check('local GO retains original recorder and selected-card animation',await page.getByTestId('record-button').isVisible()&&await page.locator('.observation-player').count()===1);
    await page.getByTestId('record-button').click(); await page.waitForFunction(()=>document.querySelector('[data-testid="record-button"]')?.textContent.includes('按住'));
    await page.getByTestId('record-button').focus(); await observerPage.keyboard.down(' '); await page.waitForFunction(()=>document.querySelector('[data-testid="record-button"]')?.getAttribute('aria-pressed')==='true');await page.waitForTimeout(1200);await observerPage.keyboard.up(' ');
    await page.locator('[data-testid^="manual-"]').filter({hasText:'手动输入'}).last().click(); await page.getByTestId('record-text-input').fill('（本地合成录音首次文字）蓝01观察同伴位置后传球。'); await page.getByTestId('save-record-text').click();
    await page.locator('[data-testid^="details-"]').first().waitFor();
    const savedLocal = await page.evaluate(async owner=>{const metadata=await(await import('/fusion-portal-store.js')).openFusionPortalStore(owner);try{return(await metadata.read()).classes.find(c=>c.title==='新版本地观察验证');}finally{metadata.close();}},peer);
    const readLocalOriginal = ()=>page.evaluate(async id=>{const store=await(await import('/data/indexeddb-store.mjs')).openObservationStore();try{const saved=await store.read(id);return{records:saved.envelope.snapshot.records,blobs:await Promise.all([...saved.blobs].filter(([key])=>key.startsWith('audio/')).map(async([key,row])=>({key,hash:Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',row.bytes))).map(v=>v.toString(16).padStart(2,'0')).join('')})))};}finally{store.close();}},savedLocal.id);
    const localBefore=await readLocalOriginal();check('local original storage retains audio and manual first transcript',localBefore.records.length===1&&localBefore.blobs.length>0&&localBefore.records[0].rawText.includes('本地合成录音首次文字'));
    await page.locator('[data-testid^="details-"]').first().click();await page.getByTestId('pilot-local-record-review').waitFor();check('record menu enters Vue indicators and review directly',await page.getByTestId('pilot-local-current-text').count()===0);
    await page.getByRole('button',{name:'返回观察记录',exact:true}).click();await page.getByTestId('pilot-local-record-detail').waitFor({state:'detached'});
    await page.locator('[data-testid^="edit-"]').first().click();await page.getByTestId('pilot-local-record-detail').waitFor();check('pencil opens the Vue editor directly',await page.getByTestId('pilot-local-edit-text').inputValue().then(t=>t.includes('首次文字'))&&await page.getByTestId('pilot-local-current-text').count()===0);
    await page.getByTestId('pilot-local-edit-text').fill('（本地Vue修订）蓝01主动传球，首次文字仍保留。');await page.getByTestId('pilot-local-edit-save').click();await page.getByTestId('pilot-local-edit-text').waitFor({state:'detached'});
    let localAfter=await readLocalOriginal();check('local Vue detail delegates revision to original controller without changing raw audio',localAfter.records[0].rawText===localBefore.records[0].rawText&&localAfter.records[0].editedText.includes('本地Vue修订')&&JSON.stringify(localAfter.blobs)===JSON.stringify(localBefore.blobs));
    await page.getByTestId('pilot-local-record-detail').waitFor({state:'detached'});await observerPage.screenshot({path:resolve(output,'vue-local-detail.png')});
    await page.getByTestId('demo-settings').click();await page.locator('[data-pilot-surface="local-settings"]').waitFor();
    check('local classroom settings are actual Vue content',await page.locator('[data-pilot-surface="local-settings"]').isVisible()&&await page.getByTestId('fusion-refresh').isVisible());
    await page.getByTestId('fusion-refresh').click();await page.waitForFunction(()=>!document.querySelector('[data-testid="fusion-refresh"]')?.disabled);
    check('Vue settings failed refresh preserves originals and displays failure',JSON.stringify(await readLocalOriginal())===JSON.stringify(localAfter)&&await page.getByTestId('fusion-dialog').textContent().then(t=>t.includes('FUSION_SERVER_UNAVAILABLE')));
    localSyncAcknowledgements=true;
    const download=observerPage.waitForEvent('download');await page.getByTestId('fusion-review-export').click();const reviewFile=await download;await reviewFile.saveAs(resolve(output,'fictional-local-review.xlsx'));const workbookBytes=await readFile(resolve(output,'fictional-local-review.xlsx'));
    check('Vue settings downloads original XLSX writer with current revision',reviewFile.suggestedFilename()==='KDL-观察复核与拆分.xlsx'&&workbookBytes.subarray(0,2).toString()==='PK'&&workbookBytes.toString('utf8').includes('本地Vue修订'));
    await page.evaluate(async id=>{const controller=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('localPanel').selection.controller;await controller.revoke(id,controller.snapshot().records.find(r=>r.id===id).version);},localAfter.records[0].recordId);
    await page.getByTestId('pilot-local-recovery').locator('summary').click();await page.getByTestId('restore-'+localAfter.records[0].recordId).click();await page.getByTestId('pilot-local-recovery').waitFor({state:'detached'});
    const restoredLocal=await readLocalOriginal();check('Vue settings restores revoked record through original controller',!restoredLocal.records[0].revoked&&restoredLocal.records[0].rawText===localAfter.records[0].rawText&&JSON.stringify(restoredLocal.blobs)===JSON.stringify(localAfter.blobs));localAfter=restoredLocal;
    await observerPage.screenshot({path:resolve(output,'vue-local-settings.png')});await page.getByTestId('detail-close').click();await page.getByTestId('fusion-dialog').waitFor({state:'detached'});
    check('closing Vue settings releases original recorder lock',await page.getByTestId('record-button').isEnabled());
    await page.getByTestId('back-workbench').click();await page.locator('.review-deck').waitFor({state:'visible'});
    check('local review and processing/export controls remain reachable',await page.locator('[data-action="coverage"]:visible').count()===1&&await page.locator('[data-action="progress"]:visible').count()===1&&await page.locator('[data-action="export"]:visible').count()===1);
    await page.locator('[data-action="progress"]:visible').click();await page.locator('[data-pilot-surface="local-progress"]').waitFor();check('local processing is actual Vue content with original counts',await page.getByTestId('processing-summary').textContent().then(t=>t.includes('1 条原始记录')));
    await page.getByTestId('processing-filter-done').click();check('Vue progress distinguishes no finished items from no records',await page.getByTestId('processing-list').textContent().then(t=>t.includes('暂时没有已处理项')));await page.getByTestId('processing-filter-all').click();
    await page.getByTestId('processing-list').locator('button').first().click();await page.getByTestId('pilot-local-record-detail').waitFor();await settled(page);
    check('nested progress detail suspends only parent modal focus trap',await page.getByTestId('processing-dialog').evaluate(node=>node.inert===true));await page.getByTestId('pilot-local-play').focus();const beforeTab=await page.evaluate(()=>({active:document.activeElement?.outerHTML?.slice(0,250),hasFocus:document.hasFocus(),edit:document.querySelector('[data-testid="pilot-local-edit"]')?.disabled}));await page.evaluate(()=>{window.__pilotTabTraces=[];const original=Event.prototype.preventDefault;window.__pilotRestoreTabTrace=()=>{Event.prototype.preventDefault=original;};Event.prototype.preventDefault=function(){if(this.type==='keydown'&&this.key==='Tab')window.__pilotTabTraces.push(new Error().stack);return original.call(this);};});await observerPage.keyboard.press('Tab');await writeFile(resolve(output,'focus-diagnostic.json'),JSON.stringify({beforeTab,afterTab:await page.evaluate(()=>{window.__pilotRestoreTabTrace();return{active:document.activeElement?.outerHTML?.slice(0,250),hasFocus:document.hasFocus(),traces:window.__pilotTabTraces,dialogs:[...document.querySelectorAll('dialog')].map(d=>({test:d.dataset.testid,open:d.open,inert:d.inert})),inside:document.querySelector('[data-testid="pilot-local-record-detail"]')?.contains(document.activeElement)};})},null,2));check('nested detail Tab reaches next child control',await page.getByTestId('pilot-local-edit').evaluate(node=>node===document.activeElement));await observerPage.keyboard.press('Shift+Tab');check('nested detail Shift-Tab returns within child',await page.getByTestId('pilot-local-play').evaluate(node=>node===document.activeElement));
    await page.getByRole('button',{name:'返回学生记录',exact:true}).click();await page.getByTestId('pilot-local-record-detail').waitFor({state:'detached'});check('progress detail return retains filter and releases parent focus',await page.getByTestId('processing-filter-all').getAttribute('aria-pressed')==='true'&&await page.getByTestId('processing-dialog').evaluate(node=>!node.inert));
    for(const width of [320,390,430]){await page.evaluate(w=>{window.frameElement.style.width=w+'px';},width);check('Vue progress stays single screen at '+width,await page.getByTestId('processing-dialog').evaluate(node=>{const r=node.getBoundingClientRect();return document.documentElement.scrollHeight<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;}));}await page.evaluate(()=>{window.frameElement.style.width='390px';});await observerPage.screenshot({path:resolve(output,'vue-local-progress.png')});await page.getByTestId('processing-close').click();await page.getByTestId('processing-dialog').waitFor({state:'detached'});
    await page.locator('[data-action="coverage"]:visible').click();await page.locator('[data-pilot-surface="local-review"]').waitFor();check('local observation review is actual Vue with original indicator catalog',await page.locator('[data-testid^="coverage-cell-"]').count()===guidanceCatalog.indicators.length);
    const focusSection=page.locator('.coverage-disclosure').filter({has:page.locator('summary',{hasText:'本课关注'})});await focusSection.locator('summary').click();await page.getByTestId('guidance-focus-U001').check();
    await page.evaluate(async()=>{const controller=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('localPanel').selection.controller;await controller.updateGuidance({type:'focus',codes:['U002'],expectedRevision:controller.snapshot().guidanceState.revision});});
    await page.getByTestId('guidance-focus-save').click();await page.getByTestId('coverage-error').waitFor();check('Vue review rejects concurrent settings while retaining checkbox draft',await page.getByTestId('coverage-error').textContent().then(t=>t.includes('其他页面'))&&await page.getByTestId('guidance-focus-U001').isChecked());
    await page.getByTestId('guidance-focus-save').click();await page.getByTestId('coverage-error').waitFor({state:'detached'});check('Vue review saves only after explicit conflict retry',await page.evaluate(()=>document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('localPanel').selection.controller.snapshot().guidanceState.focus.join(',')==='U001'));
    await page.getByTestId('coverage-filter').selectOption('focus');check('Vue review focus filter reads saved original guidance',await page.locator('[data-testid^="coverage-cell-"]').count()===1);await page.getByTestId('coverage-cell-U001').click();
    check('Vue review preserves uncertain state and guards sufficiency',await page.getByTestId('confirm-sufficient').isDisabled()&&await page.locator('[data-pilot-surface="local-review"]').textContent().then(t=>t.includes('不能据此认定没有相关观察')||t.includes('尚待确认')));
    await page.evaluate(async()=>{const controller=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('localPanel').selection.controller;await controller.updateGuidance({type:'phase',phase:'P2',expectedRevision:controller.snapshot().guidanceState.revision});});
    await page.locator('.coverage-disclosure').filter({has:page.locator('summary',{hasText:'观察机会'})}).locator('summary').click();await page.getByTestId('opportunity-status').selectOption('NO_OPPORTUNITY_YET');await page.getByTestId('opportunity-reason').fill('虚构检查：当前练习尚无对应观察机会。');await page.getByTestId('save-opportunity').click();await page.waitForFunction(()=>!document.querySelector('[data-testid="save-opportunity"]')?.disabled);
    check('Vue review opportunity uses original state names and durable revision',await page.evaluate(()=>{const s=document.querySelector('#app').__vue_app__.config.globalProperties.$pinia._s.get('localPanel').selection.controller.snapshot().guidanceState;return Object.values(s.opportunities).some(x=>x.status==='NO_OPPORTUNITY_YET'&&x.reason.includes('虚构检查'));}));
    for(const width of [320,390,430]){await page.evaluate(w=>{window.frameElement.style.width=w+'px';},width);check('Vue review stays single screen at '+width,await page.getByTestId('coverage-dialog').evaluate(node=>{const r=node.getBoundingClientRect();return document.documentElement.scrollHeight<=innerHeight+1&&r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;}));}await page.evaluate(()=>{window.frameElement.style.width='390px';});await observerPage.screenshot({path:resolve(output,'vue-local-review.png')});await page.getByTestId('coverage-back').click();check('Vue review cell return preserves subject and filter',await page.getByTestId('coverage-filter').inputValue()==='focus');await page.getByTestId('coverage-close').click();await page.getByTestId('coverage-dialog').waitFor({state:'detached'});
    check('settings and review change no original audio or first text',JSON.stringify(await readLocalOriginal())===JSON.stringify(localAfter));
    await page.evaluate(async id=>{const runtime=await(await import('/local-transcription-service.js')).openTranscriptionServices().get();await runtime.data.execute(id,{type:'end',operationId:id+'-ended-settings-fixture'});},savedLocal.id);
    await page.getByTestId('pilot-local-back').click();await page.getByTestId('pilot-local-'+savedLocal.id).click();await page.locator('.review-deck').waitFor({state:'visible'});await settled(page);await page.locator('[data-action="export"]:visible').click();await page.locator('[data-pilot-surface="local-settings"]').waitFor();check('ended local settings retains original ledger and audio export entry',await page.getByTestId('fusion-exports').isVisible());await page.getByTestId('fusion-exports').click();await page.locator('.fusion-export-screen').waitFor({state:'visible'});check('Vue settings delegates ledger and audio export to original workspace',await page.getByTestId('export-back-workbench').isVisible()&&await page.locator('.fusion-export-screen .m021-workspace').count()===1);await page.getByTestId('export-back-workbench').click();await page.locator('.fusion-export-screen').waitFor({state:'detached'});await page.locator('.review-deck').waitFor({state:'visible'});check('original export returns to same local classroom without changing source records',JSON.stringify(await readLocalOriginal())===JSON.stringify(localAfter));
    await page.getByTestId('pilot-local-back').click();await page.getByTestId('pilot-local-'+savedLocal.id).waitFor();
    await page.goto(runtime.origin+'/fusion-live.html');await page.getByTestId('pilot-local-'+savedLocal.id).waitFor();check('full reload preserves local original audio and revisions',JSON.stringify(await readLocalOriginal())===JSON.stringify(localAfter));
    await page.getByTestId('pilot-candidates').click();await page.getByRole('button',{name:'移除候选蓝01',exact:true}).click();await page.getByTestId('pilot-candidate-save').click();await page.getByTestId('pilot-candidate-editor').waitFor({state:'detached'});
    check('removing a candidate retains started class objects and original records',await page.evaluate(async({owner,id})=>{const repo=await(await import('/fusion-portal-store.js')).openFusionPortalStore(owner);try{const value=await repo.read();return !value.candidates.includes('蓝01')&&value.classes.find(c=>c.id===id).selected.includes('蓝01');}finally{repo.close();}},{owner:peer,id:savedLocal.id})&&JSON.stringify(await readLocalOriginal())===JSON.stringify(localAfter));
    await adminFrame.getByTestId('online-back-list').click();await adminFrame.getByTestId('online-tab-local').click();await adminFrame.getByTestId('pilot-create-local').waitFor();await adminFrame.getByTestId('online-refresh-home').click();
    check('administrator workbench cannot see observer-local classroom',await adminFrame.getByTestId('pilot-local-'+savedLocal.id).count()===0);
    await adminFrame.getByTestId('pilot-create-local').click();await adminFrame.getByTestId('pilot-local-title').fill('管理员本地准备');await adminFrame.getByTestId('pilot-local-save').click();await adminFrame.getByTestId('pilot-local-editor').waitFor({state:'detached'});await adminFrame.locator('.class-heading h2').waitFor();await settled(adminFrame);
    check('administrator creates local classroom from workbench with saved candidates',await adminFrame.locator('.candidate-card[data-mode="select"]').count()===3);
    await adminFrame.getByTestId('pilot-local-back').click();await adminFrame.getByTestId('pilot-class-list').waitFor({state:'visible'});
    for(const width of [320,390,430]){await adminFrame.evaluate(w=>{window.frameElement.style.width=w+'px';},width);check('administrator original workbench fits '+width,await adminFrame.evaluate(()=>document.documentElement.scrollHeight<=innerHeight+1&&[...document.querySelectorAll('.pilot-destinations button,.pilot-workbench-actions button')].every(b=>{const r=b.getBoundingClientRect();return r.left>=0&&r.right<=innerWidth+1&&r.bottom<=innerHeight+1;})));}await adminFrame.evaluate(()=>{window.frameElement.style.width='390px';});
    check('workbench preserves green online and solid red local cards',await adminFrame.getByTestId('pilot-class-list').evaluate(node=>getComputedStyle(node.querySelector('[data-source="local"]')).backgroundColor==='rgb(201, 52, 48)'&&getComputedStyle(node.querySelector('[data-source="online"]')).backgroundColor!== 'rgb(201, 52, 48)'));
    await page.goto(runtime.origin+'/legacy.html');await page.locator('[data-class="'+savedLocal.id+'"]').click();await page.locator('.review-deck').waitFor({state:'visible'});check('original page reads local classroom created in Vue with same identity',await page.locator('.class-heading h2').textContent()==='新版本地观察验证');
    await page.goto(runtime.origin + '/fusion-live.html'); await page.getByTestId('online-card-' + classroom.id).click(); await page.getByTestId('online-go').waitFor();
    check('no external requests', external.length === 0); check('no cloud calls', cloudCalls === 0); check('no page script errors', errors.length === 0);
  }
  for (const frame of [page, adminFrame]) await settled(frame);
  if (verify && !nuxtTgmd && !transitionsOnly) check('final observer card fan is visible without leftover press copies', await page.evaluate(() => {
    const cards = [...document.querySelectorAll('[data-testid="online-own-deck"] .candidate-card')];
    return cards.length > 0 && cards.every(c => c.getBoundingClientRect().width > 50 && getComputedStyle(c).opacity === '1') && !document.querySelector('[data-page-ghost],.press-copy');
  }));
  else if (nuxtMode) { await adminFrame.getByTestId('online-tab-classes').click(); await adminFrame.getByTestId('pilot-class-list').waitFor({state:'visible'}); }
  else { await page.getByTestId('online-back-list').click(); await page.getByTestId('pilot-class-list').waitFor({state:'visible'}); check('both review windows show unified local and online lists',await Promise.all([page,adminFrame].map(frame=>frame.getByTestId('pilot-class-list').locator('[data-source="local"]').count())).then(counts=>counts.every(n=>n>0)));await page.getByTestId('pilot-local-'+reviewLocals.get(peer)).click();await page.locator('.review-deck').waitFor({state:'visible'});await page.locator('[data-action="coverage"]:visible').click();await page.locator('[data-pilot-surface="local-review"]').waitFor();await settled(page);check('observer review window opens operable migrated local review',await page.getByTestId('coverage-subject').isVisible()); }
  if (nuxtCapture) {
    const { runNuxtCaptureCoreChecks } = await import('./nuxt-capture-core-checks.mjs');
    const capture = await runNuxtCaptureCoreChecks({ frame: page, adminFrame, output, check });
    const { runNuxtChunkRecoveryChecks } = await import('./nuxt-chunk-recovery-checks.mjs');
    await runNuxtChunkRecoveryChecks({ frame: page, output, check, classId: capture.classId,
      onPageReplaced(next) { observerPage = next; page = next.mainFrame(); next.on('pageerror', error => errors.push(error.message)); previewDiagnostics.set(next, observePreviewPage(next, 'observer-replacement')); } });
    const { runNuxtFoundationChecks } = await import('./nuxt-foundation-checks.mjs');
    await runNuxtFoundationChecks({ frame: page, adminFrame, output, check });
    check('Nuxt capture core has no script errors, external requests or cloud calls', errors.length === 0 && external.length === 0 && cloudCalls === 0);
  }
  if (nuxtShells) {
    const {runNuxtShellChecks}=await import('./nuxt-shells-checks.mjs');
    await runNuxtShellChecks({frame:page,adminFrame,output,check,fixture:{online,account,peer,classroom}});
    check('Nuxt shell migration has no page errors external requests or cloud calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (nuxtCommands) {
    const { runNuxtCommandChecks } = await import('./verify-nuxt-commands.mjs');
    await runNuxtCommandChecks({ frame: page, adminFrame, output, check, fixture: { online, materials, interviews, account, peer, classroom } });
    const { runNuxtLeaseCommandChecks } = await import('./nuxt-lease-command-checks.mjs');
    await runNuxtLeaseCommandChecks({ frame: page, output, check, fixture: { online, peer, classroom } });
    check('Nuxt durable commands have no script errors, external requests or cloud calls', errors.length === 0 && external.length === 0 && cloudCalls === 0);
  }
  if (nuxtBootstrap) {
    const { runNuxtBootstrapChecks } = await import('./verify-nuxt-bootstrap.mjs');
    await runNuxtBootstrapChecks({ frame: page, adminFrame, output, check });
    check('Nuxt repeated bootstrap has no script errors, external requests or cloud calls', errors.length === 0 && external.length === 0 && cloudCalls === 0);
  }
  if (nuxtSyncExport) {
    const { runNuxtSyncExportChecks } = await import('./nuxt-sync-export-checks.mjs');
    await runNuxtSyncExportChecks({ frame: page, adminFrame, output, check, fixture: { online, account, peer, classroom,
      async openPermissionReader() {
        // This account and browser are new, isolated test artifacts. Explicit
        // membership grants the normal reader rights; revocation tests the
        // real authentication boundary without changing the main two actors.
        const id = 'fictional-export-permission-reader', access = changeMember(directory, 'create', id);
        command('setRole', { memberId: id, role: 'observer', displayName: '虚构权限核对员' });
        online.execute(id, { operationId: randomUUID(), expectedRevision: online.workspace(id).revision, command: 'joinClass', payload: { classId: classroom.id } });
        const browser = await chromium.launch({ executablePath, headless: true, args: [...previewCertificateArguments, '--no-proxy-server'] });
        let readerContext;
        try {
          readerContext = await browser.newContext({ ignoreHTTPSErrors: false, viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
          await readerContext.route('**/*', routePreview);
          const readerPage = await readerContext.newPage(); await readerPage.goto(runtime.origin + '/m027-connect.html#member=' + access.token);
          await readerPage.getByTestId('pilot-class-list').waitFor();
          return { frame: readerPage.mainFrame(), withdraw() { changeMember(directory, 'revoke', id); },
            async close() { await readerContext.close(); await browser.close(); } };
        } catch (failure) { await readerContext?.close(); await browser.close(); throw failure; }
      } } });
    check('Nuxt sync/export has no script errors, external requests or cloud calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (nuxtInterview) {
    const { runNuxtInterviewChecks } = await import('./nuxt-interview-stream-checks.mjs');
    await runNuxtInterviewChecks({ frame: page, adminFrame, output, check, fixture: { online, interviews, account, peer, classroom } });
    check('Nuxt interview has no script errors, external requests or cloud calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (nuxtTranscription) {
    const { runNuxtTranscriptionChecks } = await import('./nuxt-transcription-checks.mjs');
    await runNuxtTranscriptionChecks({ frame: page, adminFrame, output, check, fixture: transcriptionFixture,
      classroom, peer });
    check('Nuxt transcription has no script errors, external requests or cloud calls', errors.length === 0 && external.length === 0 && cloudCalls === 0);
  }
  if (recordingStartup) {
    const { runRecordingStartupBenchmark } = await import('./recording-startup-benchmark.mjs');
    await runRecordingStartupBenchmark({ frame: page, output, build: manifest.sha256, classroom, credential: peerCredential });
    check('recording startup benchmark has no external requests or provider calls', !external.length && !cloudCalls);
  } else if (nuxtPhoneUi) {
    const { runNuxtPhoneUiChecks } = await import('./nuxt-phone-ui-checks.mjs');
    await runNuxtPhoneUiChecks({ frame: page, adminFrame, output, check, fixture: { classroom, peer,
      seedLocal: () => page.evaluate(seedLocalPreview, { owner: peer, title: '手机留白与动效检查', sampleAudioBytes: Array.from(sampleAudio), ruleHash }) } });
    check('Nuxt phone UI has no script errors, external requests or cloud calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (nuxtUiMotion) {
    const { runNuxtUiMotionChecks } = await import('./nuxt-ui-motion-checks.mjs');
    await runNuxtUiMotionChecks({ frame: page, adminFrame, output, check, fixture: { online, account, peer, classroom,
      reconnectPeer: async () => { await page.goto(runtime.origin+'/m027-connect.html#member='+peerCredential.token); await page.getByTestId('pilot-class-list').waitFor(); } } });
    check('Nuxt UI repair has no script errors, external requests or cloud calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (nuxtFoundation) {
    const {runNuxtFoundationChecks}=await import('./nuxt-foundation-checks.mjs');
    await runNuxtFoundationChecks({frame:page,adminFrame,output,check});
    check('Nuxt foundation has no script errors, external requests or cloud calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (nuxtTgmd) {
    const {runNuxtTgmdChecks}=await import('./nuxt-tgmd-checks.mjs');
    await runNuxtTgmdChecks({frame:page,adminFrame,output,check,fixture:{online,account,peer,classroom}});
    const {runNuxtTgmdCollaborationChecks}=await import('./nuxt-tgmd-collaboration-checks.mjs');
    await runNuxtTgmdCollaborationChecks({frame:page,adminFrame,output,check,fixture:{online,account,peer,classroom}});
    check('TGMD uses no cloud or external service',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (nuxtWorkspace) {
    const {runNuxtWorkspaceChecks}=await import('./nuxt-workspace-checks.mjs');
    await runNuxtWorkspaceChecks({frame:page,adminFrame,output,check,fixture:{online,account,peer,classroom,
      reconnectPeer:async()=>{
        await page.goto(runtime.origin+'/m027-connect.html#member='+peerCredential.token);
        await page.getByTestId('pilot-class-list').waitFor();
      }}});
    await verifyBuiltActionBarLayouts();
    check('Nuxt workspace has no script errors, external requests or cloud calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (nuxtMode && verify && (nuxtWorkspace || nuxtUiMotion)) await verifyBuiltStudentDetailReading();
  if (nuxtMode) {
    if (nuxtPhoneUi || nuxtUiMotion || nuxtCapture || nuxtTranscription || nuxtInterview || nuxtSyncExport || nuxtCommands || nuxtBootstrap || nuxtShells || nuxtTgmd) {
      await adminFrame.goto(runtime.origin + '/app/management');
      await adminFrame.getByTestId('online-rosters').waitFor();
    }
    // Check the exact same publication in its desktop review presentation too.
    for (const [outer, role] of [[observerPage,'observer'],[adminPage,'administrator']]) {
      if (verify) { await outer.setViewportSize({width:680,height:900}); await outer.evaluate(installNuxtPhonePreview, role); }
      await outer.getByTestId('preview-phone').waitFor({state:'visible'});
      await outer.waitForFunction(()=>{const node=document.querySelector('[data-testid=preview-phone]');return node&&getComputedStyle(node).position==='relative'&&getComputedStyle(node).borderTopWidth==='3px';});
      check('centered phone frame '+role,await outer.getByTestId('preview-phone').evaluate(node=>{
        const box=node.getBoundingClientRect();return Math.abs(box.left+box.width/2-innerWidth/2)<2&&Math.abs(box.top+box.height/2-innerHeight/2)<2&&box.width<innerWidth&&box.height<innerHeight;
      }));
      if (verify) {
        await outer.setViewportSize({width:380,height:620});
        await outer.evaluate(()=>window.dispatchEvent(new Event('resize')));
        check('phone frame resizes within a small browser window '+role,await outer.getByTestId('preview-phone').evaluate(node=>{
          const box=node.getBoundingClientRect();return Math.abs(box.left+box.width/2-innerWidth/2)<2&&Math.abs(box.top+box.height/2-innerHeight/2)<2&&box.left>=15&&box.top>=15&&box.right<=innerWidth-15&&box.bottom<=innerHeight-15;
        }));
        await outer.setViewportSize({width:680,height:900});
        await outer.evaluate(()=>window.dispatchEvent(new Event('resize')));
      }
    }
    if (verify) {
      if (nuxtWorkspace || nuxtUiMotion) await verifyBuiltStudentDetailReading(true);
      if (nuxtWorkspace) {
        const {runNuxtStudentCardPreviewChecks}=await import('./nuxt-student-card-checks.mjs');
        await runNuxtStudentCardPreviewChecks({frame:page,output,check,fixture:{online,account,peer,classroom}});
      }
      await adminFrame.getByTestId('online-tab-classes').click();
      await adminFrame.getByTestId('online-rosters').click();
      await adminFrame.getByTestId('online-new-roster').click();
      await settled(adminFrame);
      check('phone-framed management dialog remains inside its phone screen',await adminFrame.getByTestId('pilot-roster-editor').evaluate(node=>{
        const screen=document.querySelector('#app').getBoundingClientRect(),box=node.getBoundingClientRect();
        return box.left>=screen.left-1&&box.right<=screen.right+1&&box.top>=screen.top-1&&box.bottom<=screen.bottom+1;
      }));
      await adminPage.screenshot({path:resolve(output,'phone-framed-management-dialog.png')});
      await adminFrame.getByTestId('pilot-roster-editor').getByRole('button',{name:'返回',exact:true}).click();
      await adminFrame.getByTestId('pilot-roster-editor').waitFor({state:'detached'});
      await adminFrame.getByTestId('online-back-list').click();
      await adminFrame.getByTestId('pilot-class-list').waitFor();
    }
  }
  if (transitionsOnly) {
    const {runCompleteTransitionsChecks}=await import('../tests/frontend-complete-transitions-browser.mjs');
    const transitionChecks=await runCompleteTransitionsChecks({adminFrame,observerFrame:page,output});
    checks.push(...transitionChecks);
    check('transition checks have no script errors or external calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (contractChecks || contractsOnly || completeChecks) {
    const {runContractBrowserChecks}=await import('./legacy-frontend-contract-checks.mjs');
    checks.push(...await runContractBrowserChecks({adminFrame,observerFrame:page,output}));
    check('contract journey has no page errors, external or cloud calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if(completeChecks){
    const {runLocalWorkspaceMigrationChecks}=await import('../tests/frontend-local-workspace-browser.mjs');
    checks.push(...await runLocalWorkspaceMigrationChecks({frame:page,output,seedLocalPreview,owner:peer,sampleAudioBytes:Array.from(sampleAudio),ruleHash:'f'.repeat(64)}));
    const {runLocalInterviewMigrationChecks}=await import('../tests/frontend-local-interview-browser.mjs');
    checks.push(...await runLocalInterviewMigrationChecks({frame:page,output}));
  }
  if(completeChecks||advancedOnly){
    const {runAdvancedToolsMigrationChecks}=await import('../tests/frontend-advanced-tools-browser.mjs');
    await page.goto(runtime.origin+'/fusion-live.html');await page.getByTestId('online-card-'+classroom.id).click();await page.getByTestId('online-own-deck').waitFor();await settled(page);
    checks.push(...await runAdvancedToolsMigrationChecks({adminFrame,observerFrame:page,output}));
    check('complete migration checks have no script errors, external requests or cloud calls',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if(completeChecks){
    await page.goto(runtime.origin+'/fusion-live.html');const transitionClass=await page.evaluate(seedLocalPreview,{owner:peer,title:'迁移后按钮切换复核',sampleAudioBytes:Array.from(sampleAudio),ruleHash});await page.getByTestId('online-refresh-home').click();await page.getByTestId('pilot-local-'+transitionClass).click();await page.locator('.review-deck').waitFor();await page.locator('[data-action="coverage"]:visible').click();await page.getByTestId('coverage-dialog').waitFor();await settled(page);
    const {runCompleteTransitionsChecks}=await import('../tests/frontend-complete-transitions-browser.mjs');
    checks.push(...await runCompleteTransitionsChecks({adminFrame,observerFrame:page,output}));
    check('all migration and transition checks keep original service containment',errors.length===0&&external.length===0&&cloudCalls===0);
  }
  if (classroomNitroMode) check('actual Nitro classroom artifact handled authenticated requests', classroomNitroRequests > 0);
  if (classroomNitroMode && nuxtTranscription) check('actual Nitro ASR artifact handled the transcription journey', asrNitroRequests > 0);
  if(previewTgmdCollaboration){
    // Seed only this existing fictional fixture through its authenticated HTTPS
    // API. No live account, second workspace, frontend-store injection or cloud
    // service is involved. The final destinations are entered by real UI clicks.
    const sharedId='tgmd-assessment-'+randomUUID(),rosterId='tgmd-roster-'+randomUUID();
    const students=Array.from({length:3},(_,index)=>({id:'tgmd-student-'+randomUUID(),name:['示例学生一','示例学生二','示例学生三'][index],number:String(index+1).padStart(3,'0'),sex:'unknown',birthDate:''}));
    async function previewCommand(frame,owner,path,body){return frame.evaluate(async({owner,path,body})=>{
      const sessionResponse=await fetch('/api/online/session',{credentials:'same-origin',cache:'no-store',headers:{'x-kdl-request':'1'}}),session=await sessionResponse.json();
      if(!sessionResponse.ok||session.member?.id!==owner||typeof session.csrfToken!=='string'||!session.csrfToken)throw Error('TGMD_COLLAB_PREVIEW_SESSION_MISMATCH');
      const response=await fetch(path,{method:'POST',credentials:'same-origin',redirect:'error',cache:'no-store',headers:{'x-kdl-request':'1','content-type':'application/json','x-csrf-token':session.csrfToken},body:JSON.stringify(body)}),receipt=await response.json();
      if(!response.ok||receipt.ok!==true||receipt.operationId!==body.operationId)throw Error('TGMD_COLLAB_PREVIEW_COMMAND_REJECTED:'+String(receipt.code||response.status));
      return receipt;
    },{owner,path,body});}
    const collaborative=(frame,owner,command,payload)=>previewCommand(frame,owner,'/api/tgmd/collaboration/commands',{operationId:randomUUID(),command,payload});
    await previewCommand(page,peer,'/api/tgmd/commands',{operationId:randomUUID(),expectedRevision:online.tgmd.workspace(peer).revision,command:'saveRoster',payload:{roster:{id:rosterId,ownerId:peer,version:0,schoolName:'示例学校',className:'TGMD双老师协作示例班',students,archived:false}}});
    await collaborative(page,peer,'createAssessment',{assessmentId:sharedId,rosterId,studentIds:students.map(row=>row.id),name:'TGMD双老师协作预览（虚构）',date:'2026-10-20'});
    await collaborative(page,peer,'invite',{assessmentId:sharedId,toMemberId:account});
    const invitation=online.tgmd.collaborationWorkspace(account).invitations.find(row=>row.assessmentId===sharedId&&row.toMemberId===account&&row.status==='pending');assert.ok(invitation);
    await collaborative(adminFrame,account,'respondInvitation',{invitationId:invitation.id,action:'accept'});
    await collaborative(page,peer,'claimStudent',{assessmentId:sharedId,studentId:students[0].id,expectedAssignmentEpoch:0});
    await collaborative(adminFrame,account,'claimStudent',{assessmentId:sharedId,studentId:students[1].id,expectedAssignmentEpoch:0});
    for(const [frame,owner,index,examples] of [[page,peer,0,[1,0]],[adminFrame,account,1,[0,1]]]){
      const assessment=online.tgmd.collaborationWorkspace(owner).assessments.find(row=>row.id===sharedId),studentId=students[index].id,student=assessment.students.find(row=>row.id===studentId);
      await collaborative(frame,owner,'saveStudent',{assessmentId:sharedId,studentId,expectedVersion:assessment.studentVersions[studentId],assignmentEpoch:assessment.assignments[studentId].epoch,student:{scores:student.scores.map((value,cell)=>cell<examples.length?examples[cell]:value),attendance:student.attendance,note:student.note,cursor:student.cursor}});
    }
    for(const [frame,role,tab] of [[page,'观察端','mine'],[adminFrame,'管理端','all']]){
      await frame.goto(runtime.origin+'/app/');await frame.getByTestId('pilot-tgmd').click();await frame.getByTestId('tgmd-personal-tab').waitFor();await frame.getByTestId('tgmd-collaboration-tab').click();
      await frame.getByTestId('tgmd-collab-open-'+sharedId).click();await frame.getByTestId('tgmd-collaboration-panel').waitFor();await frame.getByTestId('tgmd-collab-'+tab+'-tab').click();
      await frame.getByTestId('tgmd-save-status').filter({hasText:'已同步'}).waitFor();await settled(frame);
      await frame.evaluate(label=>{document.title='KDL · '+label+'｜TGMD协作预览';},role);
      check('manual TGMD collaboration preview is confirmed and usable for '+role,await frame.getByTestId('tgmd-collab-'+tab+'-tab').getAttribute('data-active')==='true'&&await frame.locator('[data-testid^="tgmd-collab-student-"]').count()===(tab==='mine'?1:3));
    }
    const shared=online.tgmd.collaborationWorkspace(peer).assessments.find(row=>row.id===sharedId);
    check('manual shared preview keeps two independent teachers, one unassigned student and original grades',shared.members.length===2&&shared.assignments[students[0].id].memberId===peer&&shared.assignments[students[1].id].memberId===account&&shared.assignments[students[2].id].memberId===''&&shared.students[0].scores[0]===1&&shared.students[0].scores[1]===0&&shared.students[1].scores[0]===0&&shared.students[1].scores[1]===1&&shared.students[2].scores.every(value=>value===null));
    await writeFile(resolve(output,'manual-tgmd-collaboration.json'),JSON.stringify({assessmentId:sharedId,rosterId,students:students.map(row=>row.id),observerTab:'mine',administratorTab:'all',boundary:'Fictional temporary fixture only; real authenticated HTTPS commands and UI navigation, no live recipients, production cutover, external services or physical-phone/user acceptance.'},null,2));
  }
  if (previewTgmd&&!previewTgmdCollaboration) for(const [frame,role,owner] of [[page,'观察端',peer],[adminFrame,'管理端',account]]) {
    let previewAssessment;
    if(previewTgmdScore||previewTgmdReport||previewTgmdRosters){
      const id='tgmd-roster-'+randomUUID(),students=[{id:'tgmd-student-'+randomUUID(),name:'示例学生一',number:'001',sex:'unknown',birthDate:''},{id:'tgmd-student-'+randomUUID(),name:'示例学生二',number:'002',sex:'unknown',birthDate:''}];
      if(previewTgmdReport)students.forEach((student,index)=>Object.assign(student,{name:index?'陈星言（虚构）':'林小禾（虚构）',sex:index?'male':'female',birthDate:'2016-01-02'}));
      if(previewTgmdRosters)students.push({id:'tgmd-student-'+randomUUID(),name:'示例学生三',number:'003',sex:'unknown',birthDate:''});
      const saved=online.tgmd.execute(owner,{operationId:randomUUID(),expectedRevision:online.tgmd.workspace(owner).revision,command:'saveRoster',payload:{roster:{id,ownerId:owner,version:0,schoolName:'示例学校',className:'TGMD示例班',students,archived:false}}});
      if(previewTgmdScore||previewTgmdReport){
      const roster=saved.workspace.rosters.find(row=>row.id===id),now=new Date().toISOString();previewAssessment='tgmd-assessment-'+randomUUID();
      const reportScores=[];
      if(previewTgmdReport){const {TGMD_SKILLS}=await import('../frontend-pilot/src/tgmd/domain.ts'),vector=[7,6,4,4,4,8,10,7,6,6,8,4,6];for(const [i,skill]of TGMD_SKILLS.entries())for(let cell=0;cell<skill.max;cell++)reportScores.push(cell<vector[i]?1:0);}
      online.tgmd.execute(owner,{operationId:randomUUID(),expectedRevision:saved.workspace.revision,command:'saveAssessment',payload:{assessment:{id:previewAssessment,ownerId:owner,version:0,name:previewTgmdReport?'TGMD报告示例（虚构）':'TGMD现场评分示例',date:'2026-10-20',rosterId:id,rosterVersion:roster.version,students:students.map((row,index)=>({...row,scores:previewTgmdReport?reportScores.map((score,cell)=>index&&cell<46?(cell<38?1:0):score):Array.from({length:100},(_,cell)=>index===0&&cell<4?[1,0,1,1][cell]:null),attendance:'present',note:'',cursor:{skill:0,trial:0}})),status:'ongoing',archived:false,ruleVersion:'tgmd3-cn-record-20261019',createdAt:now,updatedAt:now,schoolName:roster.schoolName,className:roster.className,teacherName:role==='管理端'?'体验管理员':'体验观察员'}}});
      }
    }
    await frame.goto(runtime.origin+'/app/');await frame.getByTestId('pilot-tgmd').click();await frame.getByTestId('tgmd-create-assessment').waitFor();
    if(previewAssessment){await frame.getByTestId('tgmd-open-'+previewAssessment).click();if(previewTgmdReport){await frame.getByTestId('tgmd-report').click();const select=frame.getByTestId('tgmd-report-select');await select.waitFor();if(role==='观察端'){const student=online.tgmd.workspace(owner).assessments.find(row=>row.id===previewAssessment).students[0];await select.selectOption(student.id);await frame.getByTestId('tgmd-supplementary-results').scrollIntoViewIfNeeded();}else await frame.getByTestId('tgmd-pending-results').scrollIntoViewIfNeeded();}else{await frame.getByTestId('tgmd-score-001').click();await frame.getByTestId('tgmd-scoring').waitFor();}}
    if(previewTgmdRosters){
      await frame.getByTestId('tgmd-rosters').click();await frame.getByTestId('tgmd-new-roster').waitFor();
      const card=frame.locator('.tgmd-class-card').first(),menu=card.getByRole('button',{name:'TGMD示例班的更多操作',exact:true});
      const fit=await menu.evaluate(node=>{const r=node.getBoundingClientRect(),card=node.closest('.tgmd-class-card').getBoundingClientRect(),style=getComputedStyle(node);return{width:parseFloat(style.width),height:parseFloat(style.height),top:r.top-card.top,right:card.right-r.right};});
      check('class card uses an accessible top-right three-dot control for '+role,fit.width>=44&&fit.height>=44&&fit.top>=0&&fit.top<=18&&fit.right>=0&&fit.right<=18&&await card.locator('.tgmd-class-secondary,.tgmd-class-more').count()===0);
      const before=JSON.stringify(online.tgmd.workspace(owner));await menu.click();const dialog=frame.getByRole('dialog',{name:'班级操作',exact:true});await dialog.waitFor();await dialog.locator('[data-testid="tgmd-roster-archive"]').waitFor();
      check('three-dot menu exposes the existing archive action without a write for '+role,await dialog.getByRole('button',{name:'归档班级',exact:true}).isEnabled()&&JSON.stringify(online.tgmd.workspace(owner))===before);
      await frame.locator('[role="dialog"][data-motion-state="open"]').waitFor();await frame.page().screenshot({path:resolve(output,role==='管理端'?'tgmd-class-menu-admin.png':'tgmd-class-menu-observer.png')});
      await frame.page().keyboard.press('Escape');await dialog.waitFor({state:'detached'});
      check('class menu dismisses and restores its collapsed state for '+role,await menu.getAttribute('aria-expanded')==='false'&&JSON.stringify(online.tgmd.workspace(owner))===before);
      if(role==='管理端'){await frame.getByRole('button',{name:'查看学生',exact:true}).click();await frame.getByTestId('tgmd-roster-detail').waitFor();}
    }
    await frame.evaluate(({label,scoring,rosters})=>{document.title='KDL · '+label+(rosters?(label==='管理端'?'｜TGMD学生名单预览':'｜TGMD班级管理预览'):scoring?'｜TGMD简化评分预览':'｜TGMD测评');},{label:role,scoring:previewTgmdScore,rosters:previewTgmdRosters});
    if(previewTgmdReport)await frame.evaluate(label=>{document.title='KDL · '+label+'｜TGMD报告预览';},role);
    check('manual TGMD preview is usable for '+role,previewTgmdReport?await frame.getByTestId('tgmd-report-select').isEnabled():previewTgmdRosters?(role==='管理端'?await frame.getByTestId('tgmd-roster-detail').isVisible():await frame.getByTestId('tgmd-new-roster').isEnabled())&&online.tgmd.workspace(owner).assessments.length===0:previewTgmdScore?await frame.getByTestId('tgmd-locate-missing').isEnabled():await frame.getByTestId('tgmd-create-assessment').isEnabled());
  }
  await observerPage.screenshot({ path: resolve(output, 'observer.png') });
  await adminPage.screenshot({ path: resolve(output, 'administrator.png') });
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ mode: previewMode, scope:verify?(recordingStartup?'NUXT_RECORDING_STARTUP':nuxtTgmd?'NUXT_TGMD':nuxtShells?'NUXT_SHELLS':nuxtBootstrap?'NUXT_BOOTSTRAP':nuxtCommands?'NUXT_COMMANDS':nuxtSyncExport?'NUXT_SYNC_EXPORT':nuxtInterview?'NUXT_INTERVIEW':nuxtTranscription?'NUXT_TRANSCRIPTION':nuxtCapture?'NUXT_CAPTURE_CORE':nuxtPhoneUi?'NUXT_PHONE_UI':nuxtUiMotion?'NUXT_UI_MOTION':nuxtWorkspace?'NUXT_WORKSPACE':nuxtFoundation?'NUXT_FOUNDATION':completeChecks?'FULL_FRONTEND_MIGRATION':advancedOnly?'ADVANCED_TOOLS_ONLY':contractsOnly?'FRONTEND_CONTRACT_BOUNDARIES_ONLY':contractChecks?'FRONTEND_CONTRACT_JOURNEY':transitionsOnly?'BUTTON_TRANSITIONS_ONLY':panelsOnly?'LOCAL_PANELS_ONLY':'FULL_PILOT_JOURNEY'):'MANUAL_REVIEW', verified: verify, checks, buildHash: manifest.sha256,
    classroomApi: { runtime: classroomNitroMode ? 'nitro' : 'node', requests: classroomNitroRequests, materialRequests: sharedMaterialNitroRequests,
      interviewRequests: interviewNitroRequests,
      evidenceRequests: evidenceNitroRequests, guidanceRequests: guidanceNitroRequests,
      asrRequests: asrNitroRequests,
      sha256: loadedClassroomNitro?.manifest.sha256, sourceInputsHash: loadedClassroomNitro?.manifest.sourceInputsHash },
    errors, external, cloudCalls, microphone: verify ? 'synthetic test only' : 'automatic preparation after entering observation; capture only after explicit recording control', pages: ['observer', 'administrator'],
    localFusionReceipts: verify && localSyncAcknowledgements ? 'browser test-only receipt adapter; no analysis or evidence results' : 'disabled',
    environment: 'Actual isolated Node/SQLite server; real browser IndexedDB; fictional members; cloud disabled. Local analysis bindings and optional receipt adapter are browser mocks. No real phone or human acceptance.',
    transcription: nuxtTranscription ? 'local fake provider; actual source audio validation; no external service or fees' : 'disabled' }, null, 2));
  console.log(JSON.stringify({ ready: true, mode: previewMode, verified: verify, evidence: output, pid: process.pid, observer: nuxtMode ? observerPage.url() : runtime.origin + '/__phone-preview?role=observer', administrator: nuxtMode ? adminPage.url() : runtime.origin + '/__phone-preview?role=administrator', cloud: 'disabled' }));
  if (verify) await close(); else { await observerPage.bringToFront(); await adminPage.bringToFront(); let remaining = 2; for (const item of contexts) item.once('close', () => { if (--remaining === 0) void close(); }); }
} catch (failure) {
  const message = String(failure.message).replace(/#member=[A-Za-z0-9_-]+/g, '#member=[redacted]');
  const stack = String(failure.stack ?? '').replace(/#member=[A-Za-z0-9_-]+/g, '#member=[redacted]');
  await writeFile(resolve(output, 'report.json'), JSON.stringify({ mode: previewMode, verified: false, failed: true, checks, error: message, stack, errors, external, cloudCalls, buildHash: manifest.sha256 }, null, 2));
  await observerPage.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {});
  await Promise.all([[observerPage, 'observer-failure'], [adminPage, 'administrator-failure']].map(([current, name]) => capturePreviewFailure({ page: current, observer: previewDiagnostics.get(current), output, name }).catch(() => {})));
  console.error(JSON.stringify({ evidence: output, failure: message, errors })); await close();
  throw Object.assign(Error(message), { code: failure.code });
}
