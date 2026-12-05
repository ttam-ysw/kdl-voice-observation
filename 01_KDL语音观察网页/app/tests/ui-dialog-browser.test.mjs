import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { createServer } from 'vite';
import vue from '@vitejs/plugin-vue';
import { createRequire } from 'node:module';

const app = resolve(import.meta.dirname, '..');
const modules = process.env.KDL_TEST_MODULES || 'C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules';
const require = createRequire(resolve(modules, 'package.json'));
const { chromium } = require('playwright');

test('single Reka host preserves bounded motion, nested focus and guarded closes', { timeout: 120000 }, async () => {
  const evidence = resolve(app, 'evidence/ui-components-20261018/dialog-check-' + new Date().toISOString().replace(/[:.]/g, '-'));
  await mkdir(evidence, { recursive: true });
  const base = '/' + relative(app, evidence).replaceAll('\\', '/');
  await writeFile(resolve(evidence, 'index.html'), '<!doctype html><meta charset="UTF-8"><div class="phone"><div id="app" data-nuxt-route></div></div><script type="module" src="' + base + '/entry.ts"></script>');
  await writeFile(resolve(evidence, 'entry.ts'), `import {createApp} from 'vue';import {createPinia} from 'pinia';import Fixture from './Fixture.vue';import '/frontend-pilot/app/assets/pilot-entry.css';createApp(Fixture).use(createPinia()).mount('#app');`);
  await writeFile(resolve(evidence, 'Fixture.vue'), `<script setup lang="ts">
import {ref} from 'vue';
import KdlDialog from '/frontend-pilot/src/ui/components/KdlDialog.vue';
import KdlDialogHost from '/frontend-pilot/src/ui/components/KdlDialogHost.vue';
import KdlButton from '/frontend-pilot/src/ui/components/KdlButton.vue';
import {runPageEntry} from '/frontend-pilot/src/ui/motion/page-entry.ts';
import ReviewStudentDeck from '/frontend-pilot/src/components/ReviewStudentDeck.vue';
import StudentCardSurface from '/frontend-pilot/src/components/StudentCardSurface.vue';
import KdlPopover from '/frontend-pilot/src/ui/components/KdlPopover.vue';
import {capturePlayerCards,flyPlayerCards} from '/frontend-pilot/src/motion/player-flight.ts';
import TaskDialog from '/frontend-pilot/src/components/TaskDialog.vue';
import RosterEditor from '/frontend-pilot/src/components/RosterEditor.vue';
import CandidateEditor from '/frontend-pilot/src/components/CandidateEditor.vue';
import ActionDialog from '/frontend-pilot/src/components/ActionDialog.vue';
import {useLocalStore} from '/frontend-pilot/src/stores/local.ts';
import HandoffView from '/frontend-pilot/src/components/HandoffView.vue';
import {useClassroomStore} from '/frontend-pilot/src/stores/classroom.ts';
const trigger=ref<HTMLElement>(),nestedTrigger=ref<HTMLElement>(),outer=ref<InstanceType<typeof KdlDialog>>(),inner=ref<InstanceType<typeof KdlDialog>>();
const shown=ref(false),open=ref(false),nested=ref(false),busy=ref(false),closes=ref(0);
const cardShown=ref(false),cardTrigger=ref<HTMLElement>(),cardDialog=ref<InstanceType<typeof KdlDialog>>(),cardSurface=ref<InstanceType<typeof StudentCardSurface>>();
const popoverShown=ref(false),popoverTrigger=ref<HTMLElement>();
const adapterShown=ref(false),adapterBusy=ref(true),adapter=ref<InstanceType<typeof TaskDialog>>(),adapterTrigger=ref<HTMLElement>(),adapterCloses=ref(0);
window.adapterFixture={start(){adapterBusy.value=true;adapterTrigger.value=document.querySelector('[data-testid="launch"]') as HTMLElement;adapterShown.value=true;},tryComplete(){return adapter.value?.close(false);},release(){adapterBusy.value=false;},count(){return adapterCloses.value;}};
const rosterShown=ref(false),rosterTrigger=ref<HTMLElement>(),roster={id:'fixture-roster',schoolName:'隔离验证学校',className:'组件名单',version:1,students:[{id:'one',number:'01',name:'虚构甲'},{id:'two',number:'02',name:'虚构乙'}]};
window.rosterFixture={start(){rosterTrigger.value=document.querySelector('[data-testid="launch"]') as HTMLElement;rosterShown.value=true;}};
const longList=ref(0),longTrigger=ref<HTMLElement>(),localStore=useLocalStore(),longClass:any={id:'virtual-long-class',members:Array.from({length:20},(_,i)=>({memberId:'虚构观察员'+(i+1)})),captureLeases:[]};
window.longListFixture={start(kind:number){localStore.metadata={candidates:Array.from({length:10},(_,i)=>'虚构候选对象'+(i+1)),classes:[]};longTrigger.value=document.querySelector('[data-testid="launch"]') as HTMLElement;longList.value=kind;}};
const handoffShown=ref(false),classroomStore=useClassroomStore(),handoffMember:any={id:'virtual-observer',displayName:'虚构观察员',role:'observer'},handoffPeer:any={id:'virtual-peer',displayName:'虚构接手者',role:'observer'};
const handoffClass:any={id:'virtual-handoff-class',status:'open',students:[{id:'virtual-student',number:'01',name:'虚构甲'}],assignments:[{studentId:'virtual-student',memberId:handoffMember.id}],members:[{memberId:handoffMember.id,observation:{state:'idle'}},{memberId:handoffPeer.id,observation:{state:'idle'}}],handoffs:[],captureLeases:[]};
window.handoffFixture={start(){let confirmed=handoffClass;window.handoffCalls={send:0,recovery:0};classroomStore.workspace={member:handoffMember,members:[handoffMember,handoffPeer],classes:[],rosters:[],invitations:[],indicators:[]} as any;classroomStore.command=async()=>{window.handoffCalls.send++;throw Object.assign(Error('虚构未知响应'),{uncertain:true});};classroomStore.pendingCommands=async()=>[{classId:handoffClass.id,body:{command:'sendHandoff'}}] as any;classroomStore.recoverCommand=async()=>{window.handoffCalls.recovery++;confirmed={...handoffClass,handoffs:[{id:'virtual-confirmed-handoff',status:'pending',fromMemberId:handoffMember.id,toMemberId:handoffPeer.id,studentIds:['virtual-student']}]};};classroomStore.readWorkspace=async()=>classroomStore.workspace;classroomStore.getClass=async()=>confirmed;handoffShown.value=true;}};
const cards=[{id:'fixture-student',name:'虚构学生',number:'01',tone:'green',caption:'3条记录',testId:'student-card'}];
function cardMotion(context:any){return cardSurface.value!.start(context.panel,context.trigger);}
function launch(event:MouseEvent){trigger.value=event.currentTarget as HTMLElement;shown.value=true;open.value=true;}
window.dialogFixture={open:()=>open.value=true,close:()=>open.value=false,busy:(value:boolean)=>busy.value=value};
let entry:any,target:HTMLElement|undefined;
window.entryFixture={start(delay=500,timeoutMs=3000){
 const host=document.querySelector('[data-kdl-dialog-host]') as HTMLElement,trigger=document.querySelector('[data-testid="launch"]') as HTMLElement;
 const state={coveredAtUpdate:false,finished:false,error:'',aborted:false};
 entry=runPageEntry({host,trigger,timeoutMs,update(){state.coveredAtUpdate=!!host.querySelector('[data-kdl-page-entry-cover]');target=document.createElement('section');target.textContent='新课堂已就绪';target.dataset.pageTarget='';Object.assign(target.style,{position:'absolute',inset:'0',background:'#f7f8f6',padding:'24px'});host.before(target);},page(signal){signal.addEventListener('abort',()=>state.aborted=true,{once:true});return new Promise(resolve=>setTimeout(()=>resolve(target!),delay));}});
 entry.finished.then(()=>state.finished=true,error=>{state.error=error.name;state.finished=true;});return window.entryState=state;
},cancel(){entry?.cancel();},reset(){entry?.cancel();target?.remove();target=undefined;}};
let flight:any,flightZone:HTMLElement|undefined;
window.flightFixture={start(count=5){
 flight?.cancel();flightZone?.remove();const app=document.querySelector('#app') as HTMLElement,host=document.querySelector('[data-kdl-dialog-host]') as HTMLElement;
 const zone=document.createElement('div');flightZone=zone;Object.assign(zone.style,{position:'absolute',inset:'0',background:'#f7f8f6'});host.before(zone);
 const source=document.createElement('div');Object.assign(source.style,{position:'absolute',inset:'220px 12px 20px',display:'grid',gridTemplateColumns:'repeat(5,1fr)',gap:'8px'});zone.append(source);
 const destination=document.createElement('div');Object.assign(destination.style,{position:'absolute',top:'50px',left:'18px',right:'18px',display:'grid',gridTemplateColumns:'repeat('+Math.min(5,count)+',minmax(0,1fr))',gap:'8px'});zone.append(destination);
 const ids=Array.from({length:count},(_,i)=>'flight-'+i);
 ids.forEach((id,i)=>{const node=document.createElement('button');node.className='subject-card';node.dataset.subject=id;Object.assign(node.style,{position:'relative',width:'54px',height:'88px',border:'1px solid #248641',borderRadius:'12px',background:'#edf7ef',transform:'rotate('+((i%5-2)*5)+'deg)'});const face=document.createElement('span');face.className='card-face';face.setAttribute('aria-hidden','false');face.textContent=String(i+1);Object.assign(face.style,{display:'grid',placeItems:'center',width:'100%',height:'100%',font:'bold 28px sans-serif',color:'#248641'});node.append(face);source.append(node);const player=document.createElement('div');player.dataset.player=id;Object.assign(player.style,{height:'42px',background:'#edf7ef',border:'1px solid #248641',boxSizing:'border-box',borderRadius:'8px'});destination.append(player);});
 const sources=capturePlayerCards(source,ids);source.style.visibility='hidden';const state={finished:false,count:sources.length,samples:[] as any[]};window.flightState=state;
 flight=flyPlayerCards({host:zone,sources,destination});const sample=()=>{for(const node of document.querySelectorAll<HTMLElement>('.observation-player-flight')){const target=[...destination.querySelectorAll<HTMLElement>('[data-player]')].find(value=>value.dataset.player===node.dataset.player)!;const from=node.getBoundingClientRect(),to=target.getBoundingClientRect();state.samples.push({id:node.dataset.player,center:Math.hypot(from.x+from.width/2-to.x-to.width/2,from.y+from.height/2-to.y-to.height/2),size:Math.max(Math.abs(from.width-to.width),Math.abs(from.height-to.height))});}if(!state.finished)requestAnimationFrame(sample);};requestAnimationFrame(sample);flight.finished.then(()=>state.finished=true);
},cancel(){flight?.cancel();},reset(){flight?.cancel();flightZone?.remove();flightZone=undefined;}};
</script>
<template><main data-testid="background" data-kdl-ui="page"><h1>隔离组件检查</h1><button data-testid="launch" @click="launch">导出账本与原音</button><button data-testid="background-action">背景操作</button><button data-testid="popover-open" @click="event=>{popoverTrigger=event.currentTarget as HTMLElement;popoverShown=true;}">轻量浮层</button><p data-testid="close-count">{{closes}}</p><ReviewStudentDeck :cards="cards" @select="(_card,trigger)=>{cardTrigger=trigger;cardShown=true;}"/></main>
<KdlDialog v-if="shown" ref="outer" title="保存资料" :open="open" :trigger="trigger" :before-close="()=>!busy" body-class="fixture-body" data-testid="outer" @close="shown=false;closes++">
<h2>保存资料</h2><p data-testid="stable-text">同一个弹窗的文字应当一直保持这个最终宽度，字不会在动画结束时突然跳动。</p><input aria-label="名称" value="虚构检查"/><KdlButton data-testid="nested" @click="event=>{nestedTrigger=event.currentTarget as HTMLElement;nested=true;}">二次确认</KdlButton><KdlButton data-testid="close" @click="outer?.close('back')">返回</KdlButton>
<KdlDialog v-if="nested" ref="inner" title="二次确认" :trigger="nestedTrigger" variant="anchored" body-class="fixture-body" data-testid="inner" @close="nested=false"><h2>二次确认</h2><input aria-label="核对"/><KdlButton data-testid="close-inner" @click="inner?.close('back')">返回上一层</KdlButton></KdlDialog>
</KdlDialog><KdlDialog v-if="cardShown" ref="cardDialog" title="学生记录" variant="custom" :trigger="cardTrigger" :create-motion="cardMotion" class="online-dialog" data-testid="card-dialog" @close="cardShown=false"><StudentCardSurface ref="cardSurface" enabled><header><KdlButton data-action="close-subject" data-testid="card-back" @click="cardDialog?.close('back')">返回</KdlButton><h2>学生记录</h2></header><p data-testid="card-reading">内容保留清楚的阅读留白。原卡片翻转进入，返回后仍是同一张卡片。</p></StudentCardSurface></KdlDialog><KdlPopover v-if="popoverShown&&popoverTrigger" title="轻量浮层" :trigger="popoverTrigger" data-testid="popover" @close="popoverShown=false"><p>非模态不会锁住背景。</p></KdlPopover><TaskDialog v-if="adapterShown" ref="adapter" title="保存保护" test-id="adapter-dialog" :trigger="adapterTrigger" :before-close="()=>!adapterBusy" @close="adapterShown=false;adapterCloses++"><p>保存未决的业务窗口</p></TaskDialog><RosterEditor v-if="rosterShown" :roster="roster" :trigger="rosterTrigger" @close="rosterShown=false"/><CandidateEditor v-if="longList===1" :trigger="longTrigger" @close="longList=0"/><ActionDialog v-if="longList===2" kind="closeClass" :classroom="longClass" :trigger="longTrigger" @close="longList=0"/><div v-if="handoffShown" class="online-classroom-hub" style="position:absolute;inset:0;z-index:2"><HandoffView :classroom="handoffClass" :member="handoffMember"/></div><KdlDialogHost/></template>
<style>.phone{position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);border:4px solid #344654;border-radius:26px;overflow:hidden}#app{position:relative;width:390px;height:744px;overflow:hidden}main{padding:24px}.fixture-body{padding:20px;gap:16px}.fixture-body h2,.fixture-body p{margin:0}.fixture-body input{min-height:44px}</style>`);
  const server = await createServer({ root: app, configFile: false, plugins: [vue()], cacheDir: resolve(evidence, '.vite'), optimizeDeps: { noDiscovery: true, entries: [resolve(evidence, 'entry.ts')], include: ['vue', 'reka-ui', 'pinia'] }, server: { host: '127.0.0.1', port: 0, watch: null }, logLevel: 'error' });
  let browser;
  const results = [], errors = [];
  try {
    await server.listen();
    const address = server.httpServer.address();
    const response = await fetch(`http://127.0.0.1:${address.port}${base}/index.html`, { signal: AbortSignal.timeout(15000) });
    assert.equal(response.status,200); await response.text();
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', headless: true, args: ['--no-proxy-server'] });
    const page = await browser.newPage({ viewport: { width: 1000, height: 900 } });
    page.on('pageerror', error => errors.push(error.stack));
    await page.goto(`http://127.0.0.1:${address.port}${base}/index.html`, { waitUntil: 'domcontentloaded' });
    const waitOpen = id => page.getByTestId(id).waitFor().then(() => page.waitForFunction(value => document.querySelector('[data-testid="' + value + '"]')?.dataset.dialogPhase === 'open', id));
    const launch = async () => { await page.getByTestId('launch').click(); await waitOpen('outer'); };
    await page.evaluate(()=>{window.textSamples=[];const end=performance.now()+800;let focused=false;const sample=()=>{const text=document.querySelector('[data-testid="stable-text"]');if(text)window.textSamples.push({width:text.getBoundingClientRect().width,font:getComputedStyle(text).fontSize});const panel=document.querySelector('[data-testid="outer"]');if(panel?.dataset.dialogPhase==='opening'&&!focused){const input=panel.querySelector('input');if(input){focused=true;input.focus();input.scrollIntoView({block:'nearest',inline:'nearest'});}}if(performance.now()<end)requestAnimationFrame(sample);};requestAnimationFrame(sample);});
    await launch();
    await page.waitForTimeout(150);
    const textSamples=await page.evaluate(()=>window.textSamples);
    assert.ok(textSamples.length>5);assert.ok(Math.max(...textSamples.map(sample=>sample.width))-Math.min(...textSamples.map(sample=>sample.width))<.5);assert.equal(new Set(textSamples.map(sample=>sample.font)).size,1);
    assert.equal(await page.getByTestId('outer').evaluate(node=>node.scrollLeft===0&&node.querySelector('[data-task-motion-body]').scrollLeft===0),true);
    results.push('opening text keeps final width and font size across frames');
    results.push('field focus and scrollIntoView during opening cannot shift the clipping shell');
    assert.equal(await page.locator('[data-kdl-dialog-host]').count(), 1);
    assert.equal(await page.getByTestId('background').evaluate(node => node.inert), true);
    assert.equal(await page.getByTestId('outer').getAttribute('aria-modal'), 'true');
    assert.equal(await page.getByTestId('outer').evaluate(node => node.contains(document.activeElement)), true);
    results.push('single host, aria-modal, inert background, initial focus');
    await page.getByTestId('nested').click(); await waitOpen('inner');
    assert.equal(await page.getByTestId('outer').evaluate(node => node.inert), true);
    await page.keyboard.press('Tab');
    assert.equal(await page.getByTestId('inner').evaluate(node => node.contains(document.activeElement)), true);
    await page.keyboard.press('Escape');
    assert.equal(await page.getByTestId('inner').count(), 1, 'exit retains mounted content');
    await page.getByTestId('inner').waitFor({ state: 'detached' });
    assert.equal(await page.getByTestId('outer').evaluate(node => node.inert), false);
    await page.waitForFunction(() => document.activeElement?.matches('[data-testid="nested"]'));
    results.push('nested inert and focus, only top escape, exit presence');
    await page.evaluate(() => window.dialogFixture.busy(true));
    await page.keyboard.press('Escape');
    await page.waitForTimeout(100);
    assert.equal(await page.getByTestId('outer').count(), 1);
    assert.equal(await page.getByTestId('outer').getAttribute('data-dialog-phase'), 'open');
    await page.evaluate(() => window.dialogFixture.busy(false));
    const phone = await page.locator('#app').boundingBox();
    await page.mouse.click(phone.x + 3, phone.y + 3);
    await page.getByTestId('outer').waitFor({ state: 'detached' });
    assert.equal(await page.getByTestId('background').evaluate(node => node.inert), false);
    assert.equal(await page.getByTestId('launch').evaluate(node => getComputedStyle(node).visibility), 'visible');
    results.push('pending guard, outside close, background and trigger restored');
    await launch();
    await page.evaluate(() => { window.dialogFixture.close(); requestAnimationFrame(() => window.dialogFixture.open()); });
    await waitOpen('outer');
    await page.waitForTimeout(600);
    assert.equal(await page.getByTestId('outer').count(), 1);
    assert.equal(await page.locator('[data-dialog-relay]').count(), 1);
    results.push('rapid close/reopen preserves one panel and one trigger relay');
    for (const width of [320, 390, 430]) {
      await page.locator('#app').evaluate((node, value) => { node.style.width = value + 'px'; node.style.height = '560px'; }, width);
      await page.waitForTimeout(120);
      const layout = await page.getByTestId('outer').evaluate(node => {
        const panel = node.getBoundingClientRect(), host = node.closest('[data-kdl-dialog-host]').getBoundingClientRect(), body = node.querySelector('[data-task-motion-body]');
        return { inside: panel.left >= host.left && panel.top >= host.top && panel.right <= host.right + .5 && panel.bottom <= host.bottom + .5, transform: getComputedStyle(body).transform, filter: getComputedStyle(body).filter, scroll: document.documentElement.scrollHeight <= innerHeight };
      });
      assert.equal(layout.inside, true); assert.equal(layout.transform, 'none'); assert.equal(layout.filter, 'none'); assert.equal(layout.scroll, true);
      await page.screenshot({ path: resolve(evidence, 'dialog-' + width + '.png') });
      results.push('bounded, crisp one-screen ' + width);
    }
    await page.locator('.phone').evaluate(node => { node.style.transform = 'translate(-50%,-50%) scale(.72)'; });
    await page.evaluate(() => window.dispatchEvent(new Event('resize'))); await page.waitForTimeout(120);
    assert.equal(await page.getByTestId('outer').evaluate(node => { const p=node.getBoundingClientRect(),h=node.closest('[data-kdl-dialog-host]').getBoundingClientRect();return p.left>=h.left&&p.right<=h.right+.5&&p.top>=h.top&&p.bottom<=h.bottom+.5; }), true);
    await page.screenshot({ path: resolve(evidence, 'dialog-scaled.png') });
    await page.getByTestId('close').click(); await page.getByTestId('outer').waitFor({ state: 'detached' });
    assert.equal(await page.locator('[data-dialog-relay]').count(), 0);
    await page.emulateMedia({ reducedMotion: 'reduce' }); await launch(); await page.getByTestId('close').click(); await page.getByTestId('outer').waitFor({ state: 'detached' });
    results.push('scaled phone, no relay residue, reduced motion');
    await page.emulateMedia({ reducedMotion:'no-preference' });
    await page.evaluate(()=>window.entryFixture.start(500));
    await page.waitForTimeout(180);
    assert.equal(await page.evaluate(()=>window.entryState.coveredAtUpdate),true);
    assert.equal(await page.locator('[data-kdl-page-entry-cover]').count(),1);
    assert.equal(await page.locator('[data-kdl-page-entry]').count(),0);
    await page.waitForFunction(()=>window.entryState.finished);
    assert.equal(await page.evaluate(()=>window.entryState.error),'');
    assert.equal(await page.locator('[data-kdl-page-entry-cover],[data-kdl-page-entry],[data-dialog-relay]').count(),0);
    assert.equal(await page.locator('[data-page-target]').evaluate(node=>getComputedStyle(node).visibility==='visible'&&!node.inert),true);
    await page.evaluate(()=>window.entryFixture.reset());
    await page.evaluate(()=>{window.entryFixture.start(900);window.entryFixture.cancel();});
    await page.waitForFunction(()=>window.entryState.finished);
    assert.equal(await page.locator('[data-kdl-page-entry-cover],[data-kdl-page-entry]').count(),0);
    assert.equal(await page.getByTestId('background').evaluate(node=>node.inert),false);
    assert.equal(await page.getByTestId('launch').evaluate(node=>getComputedStyle(node).visibility),'visible');
    await page.evaluate(()=>window.entryFixture.reset());
    await page.evaluate(()=>window.entryFixture.start(900,60));
    await page.waitForFunction(()=>window.entryState.finished);
    assert.equal(await page.evaluate(()=>window.entryState.error),'TimeoutError');
    assert.equal(await page.evaluate(()=>window.entryState.aborted),true);
    assert.equal(await page.locator('[data-kdl-page-entry-cover],[data-kdl-page-entry]').count(),0);
    await page.evaluate(()=>window.entryFixture.reset());
    results.push('page entry covers route before update; success, cancellation and timeout release all visual copies');
    await page.evaluate(()=>window.originalStudentCard=document.querySelector('[data-testid="student-card"]'));
    for (const [width,scale] of [[320,1],[390,1],[430,1],[390,.72]]) {
    await page.locator('#app').evaluate((node,value)=>{node.style.width=value+'px';node.style.height='560px';},width);
    await page.locator('.phone').evaluate((node,value)=>{node.style.transform='translate(-50%,-50%) scale('+value+')';},scale);
    await page.evaluate(()=>window.dispatchEvent(new Event('resize')));
    await page.getByTestId('student-card').click(); await waitOpen('card-dialog');
    const cardReading=await page.getByTestId('card-dialog').evaluate(node=>{const box=node.getBoundingClientRect(),host=node.closest('[data-kdl-dialog-host]').getBoundingClientRect(),back=node.querySelector('.online-card-detail-back'),rotor=node.querySelector('.online-card-detail-rotor');return {inside:box.left>=host.left&&box.top>=host.top&&box.right<=host.right+.5&&box.bottom<=host.bottom+.5,padding:parseFloat(getComputedStyle(back).paddingLeft),backTransform:getComputedStyle(back).transform,rotorTransform:getComputedStyle(rotor).transform,flat:node.dataset.detailReading};});
    assert.equal(cardReading.inside,true);assert.ok(cardReading.padding>=16);assert.equal(cardReading.backTransform,'none');assert.equal(cardReading.rotorTransform,'none');assert.equal(cardReading.flat,'flat');
    assert.equal(await page.evaluate(()=>document.querySelector('[data-testid="student-card"]')===window.originalStudentCard),true);
    await page.screenshot({path:resolve(evidence,'student-detail-'+width+'-'+scale+'.png')});
    await page.getByTestId('card-back').click();
    assert.equal(await page.getByTestId('card-dialog').count(),1);
    await page.getByTestId('card-dialog').waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>document.querySelector('[data-testid="student-card"]')===window.originalStudentCard),true);
    assert.equal(await page.getByTestId('student-card').evaluate(node=>!!node.closest('.review-deck')&&!node.disabled),true);
    results.push('actual student card '+width+'@'+scale+' retains DOM identity, host bounds, reading inset, flat text and full reverse exit');
    }
    await page.getByTestId('student-card').click();await page.waitForFunction(()=>document.querySelector('[data-testid="card-dialog"]')?.dataset.motionState==='opening');
    await page.getByTestId('card-dialog').evaluate(node=>{let before;window.quickCardProbe=null;window.addEventListener('keydown',event=>{if(event.key==='Escape')before={box:node.getBoundingClientRect(),rotation:getComputedStyle(node.querySelector('.online-card-detail-rotor')).transform,phase:node.dataset.motionState};},{capture:true,once:true});window.addEventListener('keydown',event=>{if(event.key==='Escape')queueMicrotask(()=>queueMicrotask(()=>{const after=node.getBoundingClientRect();window.quickCardProbe={entry:before.phase,exit:node.dataset.motionState,consumed:event.defaultPrevented,jump:Math.max(...['left','top','width','height'].map(key=>Math.abs(before.box[key]-after[key]))),rotationDelta:Math.max(...Array.from(new DOMMatrixReadOnly(before.rotation).toFloat64Array(),(value,index)=>Math.abs(value-new DOMMatrixReadOnly(getComputedStyle(node.querySelector('.online-card-detail-rotor')).transform).toFloat64Array()[index])))};}));},{once:true});});
    await page.keyboard.press('Escape');await page.waitForFunction(()=>!!window.quickCardProbe);
    const quickCard=await page.evaluate(()=>window.quickCardProbe);assert.equal(quickCard.entry,'opening');assert.equal(quickCard.exit,'closing');assert.equal(quickCard.consumed,true);assert.ok(quickCard.rotationDelta<.001,JSON.stringify(quickCard));assert.ok(quickCard.jump<1.5);
    await page.getByTestId('card-dialog').waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>document.querySelector('[data-testid="student-card"]')===window.originalStudentCard&&document.activeElement===window.originalStudentCard),true);
    results.push('actual student detail accepts keyboard Escape during expansion and restores the same focused card');
    await page.getByTestId('popover-open').click();await waitOpen('popover');
    assert.equal(await page.getByTestId('background').evaluate(node=>node.inert),false);
    assert.notEqual(await page.getByTestId('popover').getAttribute('aria-modal'),'true');
    await page.keyboard.press('Escape');await page.getByTestId('popover').waitFor({state:'detached'});
    assert.equal(await page.locator('[data-dialog-relay]').count(),0);
    results.push('nonmodal popover uses same host and motion without inert background or body lock');
    for (const scale of [1,.72]) for (const count of [1,5,10]) {
      await page.locator('.phone').evaluate((node,value)=>node.style.transform='translate(-50%,-50%) scale('+value+')',scale);
      await page.evaluate(value=>window.flightFixture.start(value),count);
      await page.waitForFunction(()=>window.flightState.finished);
      const flightState=await page.evaluate(()=>window.flightState),last=new Map(),counts=new Map();
      for(const sample of flightState.samples){last.set(sample.id,sample);counts.set(sample.id,(counts.get(sample.id)??0)+1);}
      assert.equal(flightState.count,count);assert.equal(last.size,count);
      assert.ok([...last.values()].every(sample=>sample.center<2&&sample.size<2));assert.ok([...counts.values()].every(value=>value>=5));
      assert.equal(await page.locator('.kdl-player-flight-layer,.observation-player-flight').count(),0);
      assert.equal(await page.locator('[data-player]').evaluateAll((nodes,expected)=>nodes.length===expected&&nodes.every(node=>getComputedStyle(node).visibility==='visible'&&getComputedStyle(node).transform==='none'),count),true);
      await page.evaluate(()=>window.flightFixture.reset());
      results.push('GO player flight '+count+' cards @'+scale+' lands within 2px center/size and removes all temporary transforms/copies');
    }
    await page.evaluate(()=>{window.flightFixture.start(10);window.flightFixture.cancel();});
    await page.waitForFunction(()=>window.flightState.finished);assert.equal(await page.locator('.kdl-player-flight-layer,.observation-player-flight').count(),0);
    await page.evaluate(()=>window.flightFixture.reset());
    await page.evaluate(()=>window.adapterFixture.start());await waitOpen('adapter-dialog');
    await page.evaluate(()=>window.adapterFixture.tryComplete());assert.equal(await page.getByTestId('adapter-dialog').count(),1);
    assert.equal(await page.evaluate(()=>window.adapterFixture.count()),0);
    await page.evaluate(()=>window.adapterFixture.release());await page.keyboard.press('Escape');await page.getByTestId('adapter-dialog').waitFor({state:'detached'});
    assert.equal(await page.evaluate(()=>window.adapterFixture.count()),1);
    results.push('rejected completion keeps task adapter mounted and later explicit dismissal emits exactly once');
    await page.locator('#app').evaluate(node=>{node.style.width='390px';node.style.height='744px';});await page.locator('.phone').evaluate(node=>node.style.transform='translate(-50%,-50%)');
    await page.setViewportSize({width:390,height:844});
    await page.evaluate(()=>window.rosterFixture.start());await page.getByTestId('online-school').fill('Nuxt虚构验证学校');await page.getByTestId('online-class-name').fill('Nuxt第1批验证班');
    await page.getByTestId('online-student-number').first().fill('31');await page.getByTestId('online-student-name').first().fill('虚构新甲');
    await page.getByTestId('online-add-student').click();await page.getByTestId('online-student-number').last().fill('03');await page.getByTestId('online-student-name').last().fill('虚构姓名'.repeat(8));
    for(const width of [320,390,430]){
      await page.locator('#app').evaluate((node,value)=>node.style.width=value+'px',width);await page.setViewportSize({width,height:900});await page.evaluate(()=>window.dispatchEvent(new Event('resize')));await page.waitForTimeout(120);
      const layout=await page.getByTestId('pilot-roster-editor').evaluate(node=>{const host=node.closest('[data-kdl-dialog-host]').getBoundingClientRect(),body=node.querySelector('[data-task-motion-body]'),rect=body.getBoundingClientRect();return{host:{x:host.x,width:host.width},panel:{x:node.getBoundingClientRect().x,width:node.getBoundingClientRect().width,padding:getComputedStyle(node).paddingLeft},body:{x:rect.x,width:rect.width,scroll:body.scrollLeft},panelScroll:node.scrollLeft,controls:[...node.querySelectorAll('[data-testid="online-school"],[data-testid="online-class-name"],[data-testid="online-add-student"],[data-testid="online-dialog-save"],[data-testid="online-student-name"]')].map(control=>{const box=control.getBoundingClientRect();return{id:control.dataset.testid,x:box.x,right:box.right,visible:box.width>0,inside:box.x>=host.x&&box.right<=host.right+.5};})};});
      await writeFile(resolve(evidence,'roster-'+width+'.json'),JSON.stringify(layout,null,2));await page.screenshot({path:resolve(evidence,'roster-'+width+'.png')});
      assert.ok(layout.controls.every(control=>control.visible&&control.inside),JSON.stringify(layout));assert.equal(layout.panelScroll,0);assert.equal(layout.body.scroll,0);assert.ok(Math.abs(layout.body.x-layout.panel.x-1)<.5,JSON.stringify(layout));assert.ok(layout.body.x+layout.body.width<=layout.panel.x+layout.panel.width-1+.5);
      const rowControls=await page.getByTestId('online-remove-student').evaluateAll(nodes=>nodes.map(node=>{const range=document.createRange();range.selectNodeContents(node);const text=range.getBoundingClientRect(),box=node.getBoundingClientRect(),panel=node.closest('[role=dialog]').getBoundingClientRect();return{singleLine:text.height<=parseFloat(getComputedStyle(node).lineHeight)+.5,inside:box.left>=panel.left&&box.right<=panel.right&&box.top>=panel.top&&box.bottom<=panel.bottom};}));
      assert.ok(rowControls.every(control=>control.singleLine&&control.inside),JSON.stringify(rowControls));assert.equal(await page.getByTestId('online-student-name').last().inputValue(),'虚构姓名'.repeat(8));
    }
    await page.keyboard.press('Escape');await page.getByTestId('pilot-roster-editor').waitFor({state:'detached'});
    results.push('actual RosterEditor focused added row resizes 390 to 320/390/430 with aligned body, single-line remove actions and intact 32-character input');
    for (const [kind,label,dialogId,actionId] of [[1,'10 local candidates','pilot-candidate-editor','pilot-candidate-save'],[2,'20 classroom members','pilot-dialog','online-dialog-save']]) {
      await page.locator('#app').evaluate(node=>{node.style.width='320px';node.style.height='560px';});await page.setViewportSize({width:320,height:620});
      await page.evaluate(value=>window.longListFixture.start(value),kind);await waitOpen(dialogId);
      const dialog=page.getByTestId(dialogId),scroller=dialog.locator('.pilot-scroll');
      assert.equal(await scroller.evaluate(node=>node.scrollHeight>node.clientHeight+20),true);
      await scroller.evaluate(node=>node.scrollTop=node.scrollHeight);
      const visible=await dialog.evaluate((node,id)=>{const host=node.closest('[data-kdl-dialog-host]').getBoundingClientRect(),panel=node.getBoundingClientRect(),scroll=node.querySelector('.pilot-scroll'),last=scroll.lastElementChild,control=node.querySelector('[data-testid="'+id+'"]'),lastBox=last.getBoundingClientRect(),scrollBox=scroll.getBoundingClientRect(),button=control.getBoundingClientRect();return{panelInside:panel.top>=host.top&&panel.bottom<=host.bottom+.5,footerInside:button.top>=panel.top&&button.bottom<=panel.bottom&&button.left>=panel.left&&button.right<=panel.right,lastReachable:lastBox.bottom<=scrollBox.bottom+.5&&lastBox.bottom>=scrollBox.top,panelScroll:node.scrollLeft};},actionId);
      assert.equal(visible.panelInside,true);assert.equal(visible.footerInside,true);assert.equal(visible.lastReachable,true);assert.equal(visible.panelScroll,0);
      await page.screenshot({path:resolve(evidence,'long-list-'+kind+'-320.png')});
      if(kind===2){await page.getByTestId(actionId).click();assert.equal(await dialog.locator('article').count(),0);}
      await page.keyboard.press('Escape');await dialog.waitFor({state:'detached'});
      results.push('actual '+label+' scrolls within 320x560 while its footer stays visible and keyboard dismissal works');
    }
    await page.locator('#app').evaluate(node=>{node.style.width='390px';node.style.height='744px';});await page.setViewportSize({width:390,height:844});await page.evaluate(()=>window.handoffFixture.start());
    await page.getByTestId('online-send-virtual-student').evaluate(node=>window.handoffOriginal=node);await page.getByTestId('online-send-virtual-student').click();
    await page.waitForFunction(()=>document.querySelector('[data-testid="online-handoff-staged"] .candidate-card')?.dataset.cardDock==='staged');
    await page.getByTestId('online-handoff-send').click();await page.getByTestId('online-handoff-reconcile').waitFor();assert.equal(await page.getByTestId('online-handoff-send').isDisabled(),true);
    await page.getByTestId('online-handoff-reconcile').click();
    await page.waitForFunction(()=>document.querySelector('[data-testid="online-handoff-stage"]')?.getAttribute('aria-busy')==='false');
    const recovered=await page.getByTestId('online-handoff-card-virtual-confirmed-handoff').evaluate(node=>({same:node.querySelector('.candidate-card')===window.handoffOriginal,dock:window.handoffOriginal.dataset.cardDock,physical:document.querySelectorAll('[data-student-id="virtual-student"]').length}));
    assert.equal(recovered.same,true);assert.equal(recovered.dock,'pending');assert.equal(recovered.physical,1);assert.equal(await page.getByTestId('online-handoff-route').count(),0);assert.equal(await page.getByTestId('online-handoff-send').isDisabled(),true);assert.deepEqual(await page.evaluate(()=>window.handoffCalls),{send:1,recovery:1});
    await page.screenshot({path:resolve(evidence,'handoff-confirmed-recovery.png')});
    results.push('actual HandoffView with isolated command stubs moves the same card from unknown composer to one confirmed pending row without a second send');
    assert.deepEqual(errors, []);
    await writeFile(resolve(evidence, 'report.json'), JSON.stringify({ status: 'PASSED', results, errors }, null, 2));
  } catch (error) {
    await writeFile(resolve(evidence, 'report.json'), JSON.stringify({ status: 'FAILED', results, errors, error: error.stack }, null, 2));
    if (browser) for (const context of browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: resolve(evidence, 'failure.png') }).catch(() => {});
    throw error;
  } finally { await browser?.close(); await server.close(); }
});
