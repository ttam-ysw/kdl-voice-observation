import { element } from './components.js';
const scenarios = {
  home: [['empty','未填写'],['filled','填写完成'],['error','输入错误'],['busy','开始等待'],['start-error','开始失败']],
  observation: [['empty','空记录'],['filled','已有记录'],['many-records','多条撤销／恢复'],['recording','按住说话'],['saving','保存等待'],['pending','识别队列'],['error','识别失败'],['interrupted','录音中断'],['short','录音过短'],['missing-audio','原音缺失'],['storage-error','空间错误']],
  export: [['ledger-ready','等待账本'],['ledger-busy','账本等待'],['ledger-error','账本失败'],['audio-ready','等待原音'],['audio-busy','原音等待'],['audio-error','原音失败'],['delivered','等待确认'],['confirmed','两份已确认'],['cleanup-due','7天清理提醒']],
};
export function createM009Controls({onPage,onScenario,onReplay,onActivation}) {
  const panel = element('aside',{className:'demo-panel','aria-label':'交互体验控制'});
  const details = element('details',{className:'demo-panel__details'}); details.open = true;
  details.append(element('summary',{text:'M009 · 体验控制'}));
  const body = element('div',{className:'demo-panel__body'});
  const nav = element('nav',{className:'demo-nav','aria-label':'选择体验页面'});
  const navButtons = new Map();
  for(const [name,label] of [['home','首页'],['observation','观察'],['export','导出']]) {
    const b=element('button',{className:'demo-button',type:'button',text:label,testId:`demo-page-${name}`});
    b.onclick=()=>onPage(name); nav.append(b); navButtons.set(name,b);
  }
  const stateText=element('p',{className:'demo-panel__state',role:'status','aria-live':'polite',testId:'demo-state'});
  const choices=element('div',{className:'demo-panel__scenarios'});
  const replay=element('button',{className:'demo-button demo-button--reset',type:'button',text:'重播首页开场',testId:'demo-replay'}); replay.onclick=onReplay;
  const activate=element('button',{className:'demo-button demo-button--reset',type:'button',text:'重播 Go 弹跳与红水花',testId:'demo-activation'}); activate.onclick=onActivation;
  body.append(nav,stateText,element('p',{text:'可完整操作，也可直接选取下方虚构状态。'}),choices,replay,activate,
    element('p',{className:'demo-record-help',text:'观察页：按住蓝色按钮说话，松手结束。此处仅模拟计时及内容。'}),
    element('p',{className:'demo-panel__limits',text:'所有内容均为虚构，刷新后清空。没有真实录音、识别、播放、保存、下载或删除。系统开启“减少动态”时，自动省略弹跳和飞行。'}));
  details.append(body);panel.append(details);
  let current;
  function setPage(name){current=name;navButtons.forEach((b,k)=>b.setAttribute('aria-pressed',String(k===name)));choices.replaceChildren();
    for(const [key,label] of scenarios[name]){const b=element('button',{className:'demo-button',type:'button',text:label,testId:`demo-scenario-${key}`});b.onclick=()=>onScenario(key);choices.append(b);}
    replay.hidden=name!=='home';activate.hidden=name!=='home';stateText.textContent=`当前：${{home:'首页',observation:'观察页',export:'导出页'}[name]}`;
  }
  return {element:panel,setPage,setState(state){if(current==='home')stateText.textContent=`首页 · ${{empty:'等待填写',filled:'可以开始',busy:'模拟等待',error:'请检查输入','start-error':'模拟开始失败'}[state.mode]||'体验中'}`;}};
}
