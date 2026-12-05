import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const { chromium, webkit } = createRequire(import.meta.url)(resolve(process.env.KDL_TEST_MODULES ||
  'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules', 'playwright'));

test('explicit interview gesture prepares PCM during admission, saves first samples offline and cleans up denied starts',
  { timeout: 120000 }, async t => {
    const server = await createServer({ configFile:false, root, server:{host:'127.0.0.1',port:0,hmr:false,watch:{ignored:['**']}}, optimizeDeps:{noDiscovery:true,include:[]} });
    await server.listen(); t.after(() => server.close());
    const origin = 'http://127.0.0.1:' + server.httpServer.address().port;
    for (const engine of (process.env.KDL_TEST_WEBKIT ? ['Chromium','WebKit'] : ['Chromium'])) {
      await t.test(engine, async engineTest => {
        const browser = engine === 'Chromium'
          ? await chromium.launch({ executablePath:process.env.KDL_TEST_BROWSER || 'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--no-proxy-server'] })
          : await webkit.launch({ executablePath:process.env.KDL_TEST_WEBKIT, headless:true });
        try {
          const page = await browser.newPage(), errors = [];
          page.on('pageerror', e => errors.push(e.message));
          await page.route('**/*', route => new URL(route.request().url()).origin === origin ? route.continue() : route.abort());
          await page.goto(origin + '/tests/fixtures/interview-stream.html');
          const canCapture = await page.evaluate(() => typeof AudioContext === 'function' &&
            typeof AudioWorkletNode === 'function' && !!navigator.mediaDevices?.getUserMedia);
          if (engine === 'WebKit' && !canCapture) {
            engineTest.skip('This WebKit build lacks native microphone/Web Audio support.');
            return;
          }
          await page.evaluate(async () => {
            const { createLocalInterviewService } = await import('/frontend-pilot/src/local-interview.ts');
            const state = window.rig = { calls:0, contexts:[], admissions:0, starts:0, allow:null, denied:false, marks:{} };
            const NativeContext = window.AudioContext;
            window.AudioContext = class extends NativeContext {
              constructor(options) {
                if (state.unavailable) throw new DOMException('fixture busy', 'NotSupportedError');
                super(options); state.contexts.push(this);
              }
              resume() {
                if (!state.marks.resume) { state.marks.resume = performance.now(); state.gestureResume = navigator.userActivation?.isActive; }
                return super.resume();
              }
            };
            const add = AudioWorklet.prototype.addModule;
            AudioWorklet.prototype.addModule = function(...args) {
              state.marks.worklet = performance.now(); return add.apply(this,args).then(value => { state.marks.workletReady = performance.now(); return value; });
            };
            const klass = {scope:'latency-fixture',classId:'fictional-class',observerId:'fictional-observer',students:[],members:[],indicatorIds:[],canRecord:()=>true,
              async beforeRecord() { state.admissions++; await new Promise(resolve => { state.allow=resolve; }); if(state.denied)throw Error('fictional admission denied'); },
              async streamRequest() { throw Error('fictional offline transport'); } };
            const service = state.service = await createLocalInterviewService({ ...klass, strategy:klass, indicators:[], changed:(_session,cap) => {
              if(cap?.phase === 'recording' && !state.marks.recording)state.marks.recording=performance.now();
            } });
            const tone = new NativeContext(), osc = tone.createOscillator(), dest = tone.createMediaStreamDestination();
            osc.connect(dest); osc.start(); state.tone=tone;
            Object.defineProperty(navigator.mediaDevices,'getUserMedia',{configurable:true,value:async()=>{
              state.calls++; state.marks.microphone=performance.now(); return dest.stream.clone();
            }});
            await service.create();
            const button = document.createElement('button');button.id='capture';button.textContent='开始访谈';
            document.body.appendChild(button);
            button.onclick=()=>{
              void tone.resume(); state.marks.click=performance.now();
              state.work=service.capture(state.starts++ ? 'resume' : 'start').catch(e=>{state.failure=e.message;});
              state.phaseOnClick=service.snapshot().capture.phase;
            };
          });
          await page.click('#capture');
          await page.waitForFunction(() => window.rig.allow && window.rig.marks.workletReady);
          assert.equal(await page.evaluate(() => window.rig.phaseOnClick), 'starting');
          assert.equal(await page.evaluate(() => window.rig.calls), 0);
          await page.evaluate(async () => {
            await window.rig.service.capture('start').then(()=>{throw Error('Accepted duplicate start');},()=>{});
            window.rig.marks.admitted=performance.now(); window.rig.allow(); await window.rig.work;
          });
          await page.waitForFunction(() => window.rig.service.snapshot().capture.savedChunkCount >= 2);
          const timings = await page.evaluate(async () => {
            const r=window.rig; await r.service.capture('pause');
            const [audio]=await r.service.segments(); const data=new Int16Array(await audio.blob.arrayBuffer(),44);
            return { ...r.marks, gestureResume:r.gestureResume, admissions:r.admissions, micRequests:r.calls,
              startsAt:audio.startMs, firstBlockHasTone:data.slice(0,3200).some(x=>Math.abs(x)>100) };
          });
          assert(timings.resume >= timings.click && timings.resume < timings.admitted);
          assert.equal(timings.gestureResume,true);
          assert(timings.workletReady <= timings.admitted && timings.microphone >= timings.admitted && timings.recording >= timings.microphone);
          assert.equal(timings.admissions,1);assert.equal(timings.micRequests,1);
          assert.equal(timings.startsAt,0);assert.equal(timings.firstBlockHasTone,true);
          t.diagnostic(JSON.stringify({engine,clickToFeedback:'same handler',workletMs:timings.workletReady-timings.click,
            admittedToMicMs:timings.microphone-timings.admitted,admittedToCaptureMs:timings.recording-timings.admitted}));
          await page.evaluate(() => { window.rig.denied=true; window.rig.allow=null; });
          await page.click('#capture');
          await page.waitForFunction(() => !!window.rig.allow);
          const denied=await page.evaluate(async()=>{
            const r=window.rig; r.allow(); await r.work;
            const result={mic:r.calls,failure:r.failure,phase:r.service.snapshot().capture.phase,closed:r.contexts.every(c=>c.state==='closed')};
            return result;
          });
          assert.deepEqual(denied,{mic:1,failure:'fictional admission denied',phase:'paused',closed:true});
          await page.evaluate(() => { window.rig.unavailable = true; });
          await page.click('#capture');
          const failedDevice = await page.evaluate(async () => {
            const r = window.rig; await r.work; r.unavailable = false;
            return { error:r.failure, admissions:r.admissions, mic:r.calls };
          });
          assert.match(failedDevice.error, /准备音频设备.*重试/);
          assert.equal(failedDevice.admissions, 2); assert.equal(failedDevice.mic, 1);
          await page.evaluate(() => { window.rig.denied = false; window.rig.allow = null; });
          await page.click('#capture');
          await page.waitForFunction(() => !!window.rig.allow);
          await page.evaluate(async () => {
            const r = window.rig;
            r.allow(); await r.work;
            if (r.service.snapshot().capture.phase !== 'recording' || r.calls !== 2)
              throw Error('Explicit retry after a denied admission did not record.');
            await r.service.capture('pause'); r.allow = null;
          });
          await page.click('#capture');
          await page.waitForFunction(() => !!window.rig.allow);
          const late = await page.evaluate(async () => {
            const r = window.rig;
            await r.service.dispose(); r.allow(); await r.work; await r.tone.close();
            return { microphone: r.calls, contextsClosed: r.contexts.every(c => c.state === 'closed') };
          });
          assert.deepEqual(late, { microphone: 2, contextsClosed: true });
          assert.deepEqual(errors,[]);
        } finally { await browser.close(); }
      });
    }
  });
