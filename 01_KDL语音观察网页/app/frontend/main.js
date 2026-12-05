import { element } from './components.js';
import { createHomePage } from './home-page.js';
import { createObservationPage } from './observation-page.js';
import { createExportPage } from './export-page.js';
import { createM009Controls } from './m009-demo-controls.js';
import { installPressMotion, createPageTransition, reducedMotion } from './interaction-motion.js';
import { motionTokens } from './interaction-tokens.js';

const app = document.querySelector('#app');
const frame = element('div', { className: 'preview-frame' });
const notice = element('section', { className: 'preview-notice', 'aria-label': '工程预览说明', testId: 'preview-notice' });
notice.append(
  element('p', { className: 'preview-notice__title', text: 'M009 · 三页面交互 Demo' }),
  element('p', { text: '虚构内容，仅演示交互 · 无真实录音、识别、保存或下载' }),
);
const stage = element('div', { className: 'preview-stage' });
const viewport=element('div',{className:'page-viewport',testId:'page-viewport'});
const transition=createPageTransition(viewport);
const press=installPressMotion(frame);
let page=null,pageName='home',switching=false,revision=0;
let context={observer:'demo',target:'蓝3'},summary={total:3,active:3};
const controls=createM009Controls({onPage:show,onScenario:name=>page?.setScenario(name),
  onReplay:()=>{page?.element.scrollIntoView({block:'start',behavior:'instant'});page?.playIntro?.();},
  onActivation:()=>{page?.setScenario('filled');page?.playActivation?.();}});
function observation(){return createObservationPage({context,onEnd:async snapshot=>{
  summary={total:snapshot.records.length,active:snapshot.records.filter(r=>!r.revoked).length};
  const ticket=++revision, departing=page.element;press.clear();departing.inert=true;
  if(!reducedMotion()&&departing.animate){
    const animation=departing.animate([{transform:'scale(1)',opacity:1},{transform:'scale(.985)',opacity:.6}],{duration:180,easing:motionTokens.glide,fill:'both'});
    await animation.finished.catch(()=>{});animation.cancel();
  }
  if(ticket===revision)show('export');
}});}
function show(name){
  revision++; transition.stop(); press.clear(); switching=false;page?.destroy?.(); pageName=name;
  page=name==='home'?createHomePage({onStateChange:controls.setState,onStart:start}):name==='observation'?observation():createExportPage({context,summary,onPressClear:press.clear});
  viewport.replaceChildren(page.element);viewport.dataset.page=name;controls.setPage(name);
  if(name==='home')page.playIntro();
}
async function start(values){
  if(switching||pageName!=='home')return; press.clear();switching=true;const ticket=++revision;context=values;
  const previous=page,next=observation();
  await transition.toObservation(previous.element,next.element);previous.destroy?.();
  if(ticket!==revision){next.destroy?.();return;}
  page=next;pageName='observation';switching=false;viewport.dataset.page=pageName;controls.setPage(pageName);
}
stage.append(viewport, controls.element);
frame.append(notice, stage);
app.append(frame);
show('home');

// A restored preview must never resemble an active classroom or retained data.
window.addEventListener('pageshow', event => { if (event.persisted) show('home'); });
