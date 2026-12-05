import {readFile,writeFile,mkdir} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {browserDependencies} from '../../../app/tests/m028/online-browser-fixture.mjs';
const out=new URL('./',import.meta.url),snapshot=JSON.parse(await readFile(new URL('evidence/existing-snapshot.json',out),'utf8'));
const {chromium,executablePath}=browserDependencies();const browser=await chromium.launch({executablePath,headless:true});
const page=await browser.newPage({viewport:{width:390,height:844},deviceScaleFactor:2});const errors=[],requests=[];page.on('pageerror',e=>errors.push(e.message));await page.route('**/*',r=>{requests.push(r.request().url());return r.abort();});
const css=`
*{box-sizing:border-box;-webkit-text-fill-color:currentColor!important}html,body{margin:0;width:100%;height:100%;background:#f7f8f6;font-family:Arial,'Microsoft YaHei',sans-serif;color:#18232d}body{overflow:hidden}
.fusion-workspace{width:100%!important;height:100dvh!important;max-height:100dvh!important;min-height:0!important;position:relative!important;padding:0 20px 12px!important;gap:8px!important}
.fusion-header{width:auto!important;height:60px!important;min-height:60px!important;margin:0 -20px!important;padding:0 20px!important;flex:0 0 60px!important}
.fusion-header .online-brand{width:auto!important;flex:1!important}.fusion-header .online-brand strong{font-size:12px!important}.fusion-header .online-brand img{width:45px!important}
.fusion-class{width:100%!important;height:66px!important;min-height:66px!important;flex:0 0 66px!important;gap:12px!important}.fusion-class h1{width:auto!important;font-size:18px!important;flex:1!important}
.observation-player-strip{width:46%!important;max-width:200px!important;flex:0 1 46%!important}.observation-player{flex-shrink:0!important}
.observation-player-strip,.observation-player-strip *{visibility:visible!important;opacity:1!important}
.online-observation-state,.online-guidance{height:60px!important;min-height:60px!important;width:100%!important;flex:0 0 60px!important}
.observation-assistant{height:60px!important;min-height:60px!important;width:100%!important;padding:0!important;gap:8px!important}
.assistant-launch{width:52px!important;min-width:52px!important;height:60px!important;min-height:60px!important;flex:0 0 52px!important;overflow:visible!important}
.assistant-launch .kdl-assistant-figure{transform:scale(.73)!important;transform-origin:center center!important;flex-shrink:0!important}
.assistant-cue{width:auto!important;height:56px!important;min-height:56px!important;flex:1!important;padding:7px 11px!important;overflow:hidden!important}
.assistant-cue strong{width:auto!important;height:auto!important;font-size:12px!important;line-height:18px!important}.assistant-cue p{height:18px!important;min-height:0!important;margin:2px 0 0!important;font-size:12px!important;line-height:18px!important;white-space:nowrap!important;overflow:hidden!important;text-overflow:ellipsis!important;display:block!important}
.fusion-layout,.fusion-content,.fusion-original,.observation-shell{width:100%!important;height:auto!important;min-height:0!important;flex:1 1 0%!important;display:flex!important;flex-direction:column!important;overflow:hidden!important}
.fusion-original,.observation-shell{margin:0!important;padding:0!important;gap:0!important}
.obs-records{width:100%!important;height:auto!important;min-height:0!important;flex:1 1 0%!important;display:flex!important;flex-direction:column!important;gap:12px!important;overflow:auto!important;padding:4px 0 10px!important;scrollbar-width:none!important}
.obs-records{margin:0!important}
.m021-recorder{width:100%!important;height:72px!important;flex:0 0 72px!important;margin:6px 0 0!important;padding:0!important}
.m021-record-button,.m021-record-surface{width:100%!important;height:72px!important;min-height:72px!important;opacity:1!important}.m021-record-button{border:0!important;background:transparent!important}
.m021-record-surface{background:#155eef!important;color:#fff!important;border:0!important;box-shadow:none!important;border-radius:22px!important}.m021-record-label{width:auto!important;color:#fff!important}.m021-record-label *{color:#fff!important}.m021-slide-hint{display:none!important}
.m021-record-icon svg,.m021-record-icon path{stroke:#fff!important;fill:none!important}
.mock-record{flex:none;position:relative;padding:10px 14px 10px;border:1px solid #dce1e5;border-radius:16px;background:#fff;overflow-wrap:anywhere}
.mock-meta{height:32px;display:flex;align-items:center;justify-content:space-between;font-size:11px;color:#63727c}.mock-meta .dots{display:flex;align-items:center;justify-content:center;gap:5px;width:44px;height:44px;background:none;border:0;padding:0}.dots i{width:4px;height:4px;border-radius:50%;background:#248641}.dots i:nth-child(2){background:#155eef}.dots i:nth-child(3){background:#c93430}
.mock-text{margin:6px 0 0;font-size:15px;line-height:1.7;color:#18232d}.mock-edit{display:inline-flex;align-items:center;justify-content:center;width:30px;height:28px;vertical-align:middle;color:#c93430;border:0;background:transparent;padding:3px}
.mock-player{height:40px;display:flex;align-items:center;gap:10px;margin-top:4px;color:#155eef}.mock-play{width:32px;height:36px;display:flex;align-items:center;justify-content:center;border:0;background:transparent;color:#155eef}.mock-track{flex:1;height:3px;border-radius:2px;background:#c9d9fc}.mock-player small{font-size:11px;color:#63727c}
.mock-status{display:flex;align-items:center;gap:5px;font-size:11px;color:#155eef;line-height:18px}.mock-status:before{content:'';width:4px;height:4px;border-radius:50%;background:currentColor}.mock-status.reviewed{color:#248641}
.proposal-alert{flex:none;display:flex;align-items:center;justify-content:space-between;gap:8px;padding:10px 12px;border:1px solid #eed6a4;border-radius:10px;background:#fff8ea;font-size:12px;color:#8b5b13}.proposal-alert button{border:0;background:transparent;color:#155eef;padding:4px;font:inherit}
@media(max-width:350px){.fusion-workspace{padding-inline:16px!important}.fusion-header{padding-inline:16px!important;margin-inline:-16px!important}.fusion-header .online-brand strong{display:none!important}.fusion-class h1{font-size:16px!important}.mock-record{padding-inline:12px}.mock-text{font-size:14px}}
`;
await page.setContent('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>主观察页简化提案 · 静态效果图</title><style>'+css+'</style><body>'+snapshot.html+'</body></html>');
await page.evaluate(()=>{
 document.querySelectorAll('.m021-feedback,.visually-hidden,.capture-recovery-banner,.obs-empty').forEach(n=>n.remove());
 document.querySelector('.assistant-cue strong').firstChild.textContent='练习中';document.querySelector('.assistant-cue p').textContent='留意传球前的观察与同伴配合';
 document.querySelectorAll('.assistant-cue [data-kdl-status]').forEach(n=>n.remove());
 const rec=document.querySelector('.m021-recorder');rec.dataset.phase='ready';const b=rec.querySelector('.m021-record-button');b.removeAttribute('disabled');b.removeAttribute('aria-hidden');b.setAttribute('aria-label','按住录音');rec.querySelector('.m021-record-label>span:last-child').textContent='按住录音';
 document.querySelectorAll('[data-attention]').forEach(n=>n.removeAttribute('data-attention'));
 document.querySelectorAll('.observation-player-face small').forEach(n=>n.textContent=n.textContent.replace('示例',''));
 const records=[['3','10:28','小禾传球前先看向队友，等对方举手后，再把球传过去。','0:12','2 项指标'],['2','10:26','小安主动提醒同伴拉开距离，并跑到空位接球。','0:09','已人工修订'],['1','10:23','小远连续完成三次传接球，失误后主动捡球继续练习。','0:11','分析中']];
 const pencil='<svg viewBox="0 0 24 26" width="19" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16v4h4L20 8l-4-4L4 16Zm9-9 4 4"/></svg>';
 document.querySelector('.obs-records').innerHTML=records.map(([id,time,text,duration,status])=>`<article class="mock-record"><div class="mock-meta"><span>第 ${id} 条 · ${time}</span><button class="dots" aria-label="指标与复核"><i></i><i></i><i></i></button></div><p class="mock-text">${text}<button class="mock-edit" aria-label="修改文字">${pencil}</button></p><div class="mock-player"><button class="mock-play" aria-label="回听原音"><svg width="22" height="24" viewBox="0 0 24 26" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="m8 5 11 7-11 7Z"/></svg></button><span class="mock-track"></span><small>${duration}</small></div><div class="mock-status ${status==='已人工修订'?'reviewed':''}">${status}</div></article>`).join('');
});
const normal=await page.content();await writeFile(new URL('normal.html',out),normal);
const checks=[];for(const [width,height]of [[390,844],[320,568],[430,932]]){await page.setViewportSize({width,height});await page.screenshot({path:fileURLToPath(new URL('proposal-'+width+'.png',out))});checks.push(await page.evaluate(()=>{const root=document.querySelector('.fusion-workspace').getBoundingClientRect(),rec=document.querySelector('.m021-recorder').getBoundingClientRect(),list=document.querySelector('.obs-records').getBoundingClientRect();return{width:innerWidth,height:innerHeight,overflow:document.documentElement.scrollWidth>innerWidth,recorderVisible:rec.bottom<=innerHeight&&rec.top>=0,recordArea:Math.round(list.height),rootHeight:root.height};}));}
await page.setViewportSize({width:390,height:844});await page.evaluate(()=>{const banner=document.createElement('div');banner.className='proposal-alert';banner.innerHTML='<span>2 条待同步 · 本机记录已保存</span><button>查看</button>';document.querySelector('.fusion-layout').before(banner);});await writeFile(new URL('attention.html',out),await page.content());await page.screenshot({path:fileURLToPath(new URL('proposal-attention.png',out))});
await writeFile(new URL('evidence/render-check.json',out),JSON.stringify({checks,errors,requests,staticOnly:true,realBackend:false},null,2));await browser.close();console.log(JSON.stringify({checks,errors,requests}));
