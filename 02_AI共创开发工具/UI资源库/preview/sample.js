import { element, createCapsuleField } from '/source/components.js';
import { logoUrl } from '/source/brand-asset.js';
import { createHomePage } from '/source/home-page.js';
import { action, glyph, createM021Dialog } from '/source/m021-dialog.js';
import { createM021Recorder } from '/source/m021-recorder.js';
import { createM021PaintCard } from '/source/m021-paint-card.js';
import { createM021RecordExit } from '/source/m021-record-exit.js';
import { revealEditedCard } from '/source/m021-edit-reveal.js';
import { createPageTransition } from '/source/interaction-motion.js';
const root = document.querySelector('#app');
const scene = new URLSearchParams(location.search).get('scene') || 'foundation';
document.body.dataset.scene = scene;
const dispose = [], timers = new Set();
const delay = ms => new Promise(resolve => { const timer=setTimeout(()=>{timers.delete(timer);resolve();},ms);timers.add(timer); });
function text(tag,value,className) { return element(tag,{text:value,className}); }
function body(title, help) {
  const node=element('section',{className:'sample-body'});
  node.append(element('img',{src:logoUrl,alt:'KDL',className:'sample-logo'}),text('h1',title),text('p',help,'sample-help'));
  root.append(node);return node;
}
function card(sequence, content, pending=false) {
  // Structure follows createCard in the archived m021-workspace.js, with fictional text only.
  const node=element('article',{className:`${pending?'obs-pending-card':'obs-record-card'} m021-card`,tabindex:'-1'});
  const meta=element('div',{className:'m021-card-meta'}),info=element('span');
  info.append(text('span',String(sequence),'m021-sequence'),text('span',' 10:30:00'));meta.append(info);
  const more=action('','sample-more',()=>{});more.setAttribute('aria-label','示例记录详情');more.classList.add('m021-icon');more.append(glyph('more'));more.disabled=true;meta.append(more);
  node.append(meta,text('p',content,'obs-record-text-content'));return node;
}
if (['home','intro','transition'].includes(scene)) {
  if(scene==='home')document.body.classList.add('static-only');
  const transition=createPageTransition(root);dispose.push(()=>transition.stop());
  const home=createHomePage({versionText:'资源库 · M025 UI 源码快照 · 无业务功能',informationText:'仅虚构预览，刷新复位，不录音、不转写、不保存。',onStart:()=>{
    if(scene!=='transition')return;
    const next=element('section',{className:'sample-body m021-observation observation-shell'});
    next.append(text('h1','智能观察'),text('p','原版转场完成 · 虚构示例','sample-help'),card(1,'蓝3接球后向前移动。'));
    void transition.toObservation(home.element,next);
  }});root.append(home.element);dispose.push(()=>home.destroy());
  if(scene==='intro')void home.playIntro();
  if(scene==='home')home.setScenario('empty');
} else if(scene==='foundation') {
  document.body.classList.add('static-only');
  const node=body('品牌与基础样式','M025 原版高清 Logo；下列为 M021 页面实际使用的配色，不以旧版基础变量替代。');
  const swatches=element('div',{className:'sample-swatches'});
  for(const [name,color] of [['主蓝','#155eef'],['绿','#248641'],['红','#c93430'],['背景','#f7f8f6'],['文字','#18232d'],['边框','#dce1e5']]){
    const tile=element('div',{className:'sample-swatch'}),patch=element('i');patch.style.setProperty('--swatch',color);tile.append(patch,text('span',`${name} ${color}`));swatches.append(tile);
  }node.append(swatches,text('h2','输入与操作'));
  const field=createCapsuleField({id:'example',name:'example',label:'示例观察者',placeholder:'请输入观察者'});node.append(field.element);
  const row=element('div',{className:'sample-row'});const disabled=action('不可用','disabled',()=>{});disabled.disabled=true;
  row.append(action('主要操作','primary',()=>{},true),action('次要操作','secondary',()=>{}),disabled);node.append(row);
  const icons=element('div',{className:'sample-row'});for(const kind of ['mic','pencil','more','undo','redo','play','pause','close']){const tile=element('span',{className:'sample-icon',title:kind});tile.append(glyph(kind));icons.append(tile);}node.append(icons,text('p','字体使用系统字体；正文 16px，面板圆角 24px。组件应连同其作用域和 CSS 加载顺序复用。','sample-help'));
} else if(scene==='cards') {
  document.body.classList.add('static-only');const node=body('观察记录','原站卡片外观，以下全部为虚构内容。');const list=element('div',{className:'sample-list'});
  list.append(card(1,'蓝3接球后向前移动。'));
  const edited=card(2,'红2传球给同伴。');edited.append(text('span','刚刚修改','m021-edited-marker'));list.append(edited);
  const pending=card(3,'待处理：示例识别未完成。',true);pending.append(action('重试','sample-retry',()=>{},true),action('手动输入','sample-manual',()=>{}));list.append(pending);node.append(list);
} else if(scene==='paint') {
  const node=body('颜料动效','模拟按钮：按住超过 0.8 秒后松开；短按取消。只播放动画，不采集声音。');node.classList.add('sample-paint');
  const list=element('div',{className:'sample-list'}),live=text('p','已准备 · 无麦克风','sample-live');live.setAttribute('role','status');node.append(list,live);let sequence=0;
  const recorder=createM021Recorder({paint:true,onNotice:message=>{live.textContent=message||'已准备 · 无麦克风';},adapter:{
    prepare:async()=>{},begin:async()=>({startedAt:performance.now()}),cancel:async()=>{live.textContent='已取消模拟，不生成卡片';},interrupt:async()=>{},
    finish:async()=>{
      const number=++sequence;const pending=createM021PaintCard({id:`sample-${number}`,sequence:number,paintPhase:'saving',reason:''},recorder.snapshotPaint());dispose.push(()=>pending.destroy());
      list.append(pending.root);await delay(1800);
      const final=card(number,'虚构示例：蓝3接球后向前移动。');list.replaceChild(final,pending.root);pending.completeInto(final);live.textContent='已完成颜料融合与显字 · 未录音、未转写';
      await delay(500);
    }
  }});node.append(recorder.element);recorder.setPrepared();dispose.push(()=>recorder.destroy());
} else if(scene==='dialog') {
  const node=body('弹窗展开与收起','复用原站弹窗与焦点恢复；窗口里只有虚构提示，不触发业务操作。');
  const button=action('打开示例弹窗','open-dialog',trigger=>{
    const modal=createM021Dialog({shell:root,trigger,title:'示例记录详情',build:({body,close})=>{body.append(text('p','这是资源库里的虚构记录。'),action('完成预览','close-example',()=>close(),true));}});dispose.push(()=>modal.destroy());
  },true);node.append(button);
} else if(scene==='exit') {
  const node=body('卡片更新与退出','只改变当前预览中的示例卡片；重置预览即可恢复。');const list=element('div',{className:'sample-list'});const first=card(1,'虚构示例：蓝3接球。'),second=card(2,'虚构示例：红2传球。');list.append(first,second);
  const row=element('div',{className:'sample-row'});const exiting=createM021RecordExit(list,()=>{});dispose.push(()=>exiting.destroy());
  row.append(action('播放更新显字','reveal',()=>{if(!first.hidden)revealEditedCard(first,list);},true),action('播放卡片退出','exit',()=>exiting.queue(first,false)));node.append(row,list);
} else { body('未找到示例','请从资源库首页选择。'); }
window.addEventListener('pagehide',()=>{for(const timer of timers)clearTimeout(timer);for(const cleanup of dispose.reverse())cleanup();},{once:true});
