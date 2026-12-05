import assert from 'node:assert/strict';
import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { createRequire } from 'node:module';
import { homedir } from 'node:os';
import { fetchFixtureRoute } from './fixture-route-fetch.mjs';

// Instrument the actual app without substituting its recorder, audio graph, locks or server.
export function installProbe() {
  if (window.__recordingBench) return;
  let trial;
  const now = () => performance.now();
  const note = name => { if (trial?.t0 != null) trial.events[name] ??= now() - trial.t0; };
  const state = kind => {
    const root = document.querySelector(kind === 'short' ? '[data-testid=recorder]' : '[data-testid=interview-recorder]');
    const button = root?.querySelector(kind === 'short' ? '[data-testid=record-button]' : '[data-testid^=interview-start],[data-testid=interview-resume],[data-testid=interview-pause]');
    return [root?.dataset.phase, button?.innerText, button?.disabled, root?.querySelector('[role=status]')?.textContent].join('|');
  };
  document.addEventListener('pointerdown', e => {
    if (!trial || trial.t0 != null || !e.target.closest(trial.selector)) return;
    trial.t0 = now(); const initial = state(trial.kind);
    const measure = () => { if (!trial?.t0) return; if (state(trial.kind) !== initial) note('firstStateFrame'); else requestAnimationFrame(measure); };
    requestAnimationFrame(measure);
  }, true);
  document.addEventListener('click', e => { if (trial && e.target.closest(trial.selector)) note('click'); }, true);
  const fetchOriginal = window.fetch;
  window.fetch = async function(input, init) {
    const path = new URL(input instanceof Request ? input.url : input, location.href).pathname;
    const body = typeof init?.body === 'string' ? init.body : '{}';
    let action; try { const json = JSON.parse(body); action = json.command || json.action; } catch {}
    const owner = trial?.t0 != null && path.startsWith('/api/online/') ? trial : null;
    const row = owner && { name: action || path.split('/').at(-1), issued: now()-owner.t0 };
    if (owner) owner.network.push(row);
    const response = await Reflect.apply(fetchOriginal, this, arguments);
    if (owner) {
      row.nativeReply = now()-owner.t0;
      row.returned = now()-owner.t0;
    }
    return response;
  };
  const media = navigator.mediaDevices, originalGum = media.getUserMedia;
  media.getUserMedia = async function(...args) {
    note('gumRequested');
    const pending=window.__benchPermission;
    if(pending){pending.requested=true;await pending.wait;}
    const stream = await Reflect.apply(originalGum, this, args);
    note('gumResolved'); return stream;
  };
  const start = MediaRecorder.prototype.start;
  MediaRecorder.prototype.start = function(...args) {
    note('nativeRecorderStart');
    this.addEventListener('start', () => note('nativeStartEvent'), {once:true});
    this.addEventListener('dataavailable', e => { if (e.data.size) note('firstEncodedChunk'); });
    return Reflect.apply(start, this, args);
  };
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function(...args) {
    const result = Reflect.apply(connect,this,args);
    if (typeof AudioWorkletNode !== 'undefined' && args[0] instanceof AudioWorkletNode) note('pcmInputConnected');
    return result;
  };
  const OriginalWorker = Worker;
  window.Worker = class extends OriginalWorker {
    constructor(...args) { super(...args); this.addEventListener('message', e => { if (e.data?.type === 'block' && e.data?.sampleCount) note('firstPcmBlock'); }); }
  };
  window.__recordingBench = {
    arm(kind, selector) { trial = {kind,selector,t0:null,events:{},network:[]}; },
    get() { return trial; },
    finish() { const result=trial; trial=null;return result; }
  };
}

async function measureColdPress(frame) {
  await frame.evaluate(()=>{
    let release;const wait=new Promise(done=>{release=done;});
    window.__benchPermission={requested:false,wait,release};
  });
  await frame.getByTestId('online-go').click();
  await frame.getByTestId('fusion-workspace').waitFor();
  await frame.waitForFunction(()=>window.__benchPermission.requested);
  await frame.waitForFunction(()=>{
    const e=document.querySelector('[data-testid=recorder]');
    return e && getComputedStyle(e).visibility==='visible' && e.getBoundingClientRect().width>0;
  });
  await frame.waitForTimeout(200);
  const button=frame.getByTestId('record-button');
  const result=await button.evaluate(b=>{
    const r=b.getBoundingClientRect();
    return {buttonReachable:!b.disabled&&b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2)),events:null};
  });
  if(result.buttonReachable){
    await frame.evaluate(()=>window.__recordingBench.arm('short','[data-testid=record-button]'));
    const rect=await button.boundingBox(),mouse=frame.page().mouse;
    await mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);await mouse.down();
    await frame.waitForTimeout(350);
    await frame.evaluate(()=>{const x=window.__benchPermission;delete window.__benchPermission;x.release();});
    await frame.waitForFunction(()=>window.__recordingBench.get().events.nativeStartEvent!=null);
    await frame.waitForTimeout(850);await mouse.up();
    result.events=(await frame.evaluate(()=>window.__recordingBench.finish())).events;
  }else await frame.evaluate(()=>{window.__benchPermission.release();delete window.__benchPermission;});
  return result;
}

async function measure(frame, options) {
  const page = frame.page();
  await frame.evaluate(installProbe, options);
  let active = '';
  const delayed = [];
  await page.route('**/api/online/commands', async route => {
    const body = route.request().postDataJSON();
    if (body?.command !== 'reportPresence' || !active || !options.delay) return route.continue();
    const response = await fetchFixtureRoute(route, new URL(frame.url()).origin);
    delayed.push(body.command);
    await new Promise(done=>setTimeout(done,options.delay));
    await route.fulfill({response});
  });
  let delayedClassReads = 0;
  await page.route(/\/api\/online\/classes\/[^/?.]+$/,async route=>{
    if(active!=='short'||!options.readDelay||route.request().method()!=='GET')return route.continue();
    delayedClassReads++;
    await new Promise(done=>setTimeout(done,options.readDelay));
    return route.continue();
  });
  await frame.getByTestId('online-go').click();
  await frame.getByTestId('fusion-workspace').waitFor();
  const short = frame.getByTestId('record-button');
  await frame.waitForFunction(()=>document.querySelector('[data-testid=recorder]')?.dataset.phase==='ready');
  await short.scrollIntoViewIfNeeded();
  active = 'short';
  await frame.evaluate(()=>window.__recordingBench.arm('short','[data-testid=record-button]'));
  const box=await short.boundingBox(); assert.ok(box);
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();
  await frame.waitForFunction(()=>window.__recordingBench.get().events.nativeRecorderStart!=null);
  await frame.waitForTimeout(1050);
  await page.mouse.up();
  const shortResult=await frame.evaluate(()=>window.__recordingBench.finish());
  active = '';
  await frame.waitForFunction(()=>!['starting','recording','saving'].includes(document.querySelector('[data-testid=recorder]')?.dataset.phase));
  await frame.getByTestId('online-guidance-interview').click();
  const dialog=frame.getByTestId('interview-dialog');await dialog.waitFor();
  await frame.waitForFunction(()=>!!document.querySelector('[data-testid=interview-dialog]')?.dataset.interviewId);
  const own=await dialog.getAttribute('data-interview-id'), session=frame.getByTestId('interview-session-'+own);
  await session.waitFor({state:'visible'}); await session.click();
  const start=frame.getByTestId('interview-start');await start.waitFor();
  active = 'interview';
  await frame.evaluate(()=>window.__recordingBench.arm('interview','[data-testid=interview-start]'));
  await start.click();
  await frame.waitForFunction(()=>{const e=window.__recordingBench.get().events;return e.firstPcmBlock!=null||e.firstEncodedChunk!=null;},null,{timeout:12000});
  const interviewResult=await frame.evaluate(()=>window.__recordingBench.finish());
  active = '';
  await frame.getByTestId('interview-pause').click();
  await frame.waitForFunction(()=>document.querySelector('[data-testid=interview-dialog]')?.dataset.recordingPhase==='paused');
  return {short:shortResult,interview:interviewResult,delayedPresenceReplies:delayed.length,delayedClassReads};
}

export async function runRecordingStartupBenchmark({frame, output, build, classroom, credential}) {
  const delay=Number(process.env.KDL_STARTUP_DELAY_MS || 0);
  assert(Number.isInteger(delay)&&delay>=0&&delay<=1000);
  const engine=process.env.KDL_STARTUP_BROWSER || 'chromium';
  assert(['chromium','webkit'].includes(engine));
  const readDelay=Number(process.env.KDL_STARTUP_READ_MS || 0);
  assert(Number.isInteger(readDelay)&&readDelay>=0&&readDelay<=1000);
  const options={delay,readDelay};
  let browser;
  try {
    if (engine==='webkit') {
      const require=createRequire(import.meta.url);
      const {webkit}=require(resolve(process.env.KDL_TEST_MODULES || resolve(homedir(),'.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules'),'playwright'));
      browser=await webkit.launch({headless:true});
      const ctx=await browser.newContext({ignoreHTTPSErrors:true, isMobile:true,hasTouch:true,viewport:{width:390,height:844}});
      const origin=new URL(frame.url()).origin;
      await ctx.route('**/*',r=>new URL(r.request().url()).origin===origin?r.continue():r.abort());
      const p=await ctx.newPage();
      // Windows Playwright WebKit has no audio subsystem. Exercise only the real
      // page's touch handling / pending permission state, never claim audio timing.
      await p.addInitScript(() => {
        const report={native:{gum:typeof navigator.mediaDevices?.getUserMedia,recorder:typeof MediaRecorder,context:typeof AudioContext},
          taps:[],permissionCalls:0,resumeCalls:[]};
        window.__gestureCheck=report;
        document.addEventListener('pointerdown', e => {
          const button=e.target.closest('[data-testid=record-button],[data-testid=interview-start]');
          if(button) report.taps.push({id:button.dataset.testid,pointer:e.pointerType,trusted:e.isTrusted,time:performance.now()});
        },true);
        const devices=Object.assign(new EventTarget(),{
          enumerateDevices:async()=>[],
          getUserMedia:()=>{report.permissionCalls++;return new Promise((_,reject)=>setTimeout(()=>reject(new DOMException('Bench denied microphone','NotAllowedError')),2400));}
        });
        Object.defineProperty(navigator,'mediaDevices',{value:devices});
        window.MediaRecorder=class { static isTypeSupported(){return true;} };
        window.AudioContext=class {
          state='suspended'; audioWorklet={addModule:async()=>{}};
          async resume(){report.resumeCalls.push({time:performance.now(),activation:navigator.userActivation?.isActive});this.state='running';}
          async close(){this.state='closed';}
        };
      });
      await p.goto(origin+'/m027-connect.html#member='+credential.token);
      await p.getByTestId('online-card-'+classroom.id).click();
      await p.getByTestId('online-own-deck').waitFor();
      await p.getByTestId('online-go').tap();
      await p.getByTestId('fusion-workspace').waitFor();
      await p.waitForFunction(()=>window.__gestureCheck.permissionCalls>0);
      const short=await p.getByTestId('record-button').evaluate(b=>{
        const r=b.getBoundingClientRect();return {visible:getComputedStyle(b).visibility==='visible',enabled:!b.disabled,
          hit:b.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2))};
      });
      if(short.visible && short.enabled && short.hit)await p.getByTestId('record-button').tap();
      await p.waitForTimeout(2500);
      await p.getByTestId('online-guidance-interview').tap();
      await p.waitForFunction(()=>!!document.querySelector('[data-testid=interview-dialog]')?.dataset.interviewId);
      const id=await p.getByTestId('interview-dialog').getAttribute('data-interview-id');
      await p.getByTestId('interview-session-'+id).tap();
      await p.getByTestId('interview-start').tap();
      const feedback=await p.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>r({
        time:performance.now(),phase:document.querySelector('[data-testid=interview-recorder]')?.dataset.phase,
        status:document.querySelector('[data-testid=interview-status]')?.textContent,
        button:document.querySelector('[data-testid=interview-start]')?.textContent,
      }))));
      await p.waitForTimeout(2600);
      const result=await p.evaluate(()=>window.__gestureCheck);
      assert(result.taps.some(x=>x.id==='interview-start'&&x.pointer==='touch'&&x.trusted));
      const report={build,engine,mediaMode:'Controlled pending then rejected permission; touch and UI only, no recorded samples',short,feedback,...result};
      await writeFile(resolve(output,'recording-startup.json'),JSON.stringify(report,null,2)+'\n');
      console.log('WEBKIT_RECORDING_GESTURE '+JSON.stringify(report));
      return;
    }
    if(process.env.KDL_STARTUP_COLD_PRESS==='1'){
      const sample=await measureColdPress(frame);
      const report={build,engine,syntheticMicrophone:true,scenario:'held press while native input permission promise is still pending',...sample};
      await writeFile(resolve(output,'recording-startup.json'),JSON.stringify(report,null,2)+'\n');
      console.log('COLD_FIRST_PRESS '+JSON.stringify(report));return;
    }
    const samples=await measure(frame,options);
    const report={build,engine,syntheticMicrophone:true,extraMsPerPresenceResponse:delay,extraMsPerShortClassRead:readDelay,...samples};
    await writeFile(resolve(output,'recording-startup.json'), JSON.stringify(report,null,2)+'\n');
    console.log('RECORDING_STARTUP '+JSON.stringify({build,engine,delay,short:samples.short.events,interview:samples.interview.events}));
  } finally { await browser?.close(); }
}
