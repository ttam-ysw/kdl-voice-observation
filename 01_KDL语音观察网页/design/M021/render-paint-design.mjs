import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const { chromium } = createRequire(import.meta.url)('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/playwright');
const colors = ['#248641','#155eef','#c93430'];
const names = ['01  整齐就绪','02  按下 · 向上飞溅','03  松手 · 保存回收','04  保存完成 · 归位'];
const captions = ['绿、蓝、红整齐排列，中央是唯一录音入口。','平面色斑晕开、交叠，圆液滴保留粘连长尾。','色斑与液滴收拢，白卡片从底部回填三色。','保存成功时收齐，恢复绿—蓝—红的次序。'];
// Authored, asymmetric liquid strands. Each head stays connected to a tapered tail.
const strands = [
  [0,45,95,7,90,-35],[1,163,35,9,155,45],[2,299,55,6,233,-55],
  [0,115,66,10,64,37],[2,209,114,8,300,-46],[1,282,142,9,180,49],
  [0,233,92,6,112,70],[1,89,135,5,236,-80],[2,167,158,7,275,-60]
];
const droplets = [[0,22,136,4],[2,79,33,3],[1,273,27,3],[1,317,126,5],[2,190,80,4],[0,127,121,4],[2,299,176,4],[1,62,167,3],[0,140,12,3],[2,336,70,3],[1,25,61,2]];
const patches=[[0,112,118,21,11],[1,148,107,25,36],[2,184,132,24,-19],[0,170,159,16,64],[1,254,155,14,-30],[2,64,147,12,18]];
function spread(seed,r){
  let value=seed*719; const rand=()=>{value=(value*1664525+1013904223)>>>0;return value/4294967296;};
  const n=12,points=Array.from({length:n},(_,i)=>{const a=(i+(rand()-.5)*.3)*Math.PI*2/n;const radius=r*(.78+rand()*.31);return [Math.cos(a)*radius,Math.sin(a)*radius];});
  const fmt=p=>p.map(x=>x.toFixed(2)).join(' '),mid=(a,b)=>a.map((v,k)=>(v+b[k])/2);let d=`M${fmt(mid(points[n-1],points[0]))}`;
  for(let i=0;i<n;i++){d+=` Q${fmt(points[i])} ${fmt(mid(points[i],points[(i+1)%n]))}`;}
  const arms=Array.from({length:8},(_,i)=>{const angle=i*45+(rand()-.5)*24,end=r*(1.12+rand()*.65),start=r*.54,tip=r*(.065+rand()*.1),base=r*(.14+rand()*.12);return `<path transform="rotate(${angle})" d="M${start} ${-base} Q${r*.97} ${-tip*.65} ${end} ${-tip} A${tip} ${tip} 0 0 1 ${end} ${tip} Q${r*.97} ${tip*.65} ${start} ${base} Z"/>`;}).join('');
  return `<path d="${d}Z"/>${arms}`;
}
function paintDefs(){return '';}
function tail(root,x,y,r,bend){
  const a=[root,203],b=[root+bend,174],c=[x-bend*.15,y+48],d=[x,y];
  const at=t=>[0,1].map(k=>(1-t)**3*a[k]+3*(1-t)**2*t*b[k]+3*(1-t)*t*t*c[k]+t**3*d[k]);
  const left=[],right=[],center=[];
  for(let i=0;i<=36;i++){const t=i/36,p=at(t),before=at(Math.max(0,t-.001)),after=at(Math.min(1,t+.001)),dx=after[0]-before[0],dy=after[1]-before[1],length=Math.hypot(dx,dy)||1,width=.85+3.7*(1-t)**7+r*.72*t**7;left.push([p[0]-dy/length*width,p[1]+dx/length*width]);right.push([p[0]+dy/length*width,p[1]-dx/length*width]);center.push(p);}
  const path=ps=>ps.map(p=>p.map(v=>v.toFixed(2)).join(' ')).join(' L');
  return {outline:`M${path(left)} L${path(right.reverse())} Z`,shine:`M${path(center)}`};
}
function bead(id,color,x,y,r){return `<ellipse cx="${x}" cy="${y}" rx="${r}" ry="${r*1.08}" fill="${colors[color]}"/>`;}
function paint(id,saving=false) {
  const trails=strands.map(([color,x,y,r,root,bend],n)=>{const p=saving?.4+(n%3)*.09:0,home=67+color*110; x+=(home-x)*p; y+=(207-y)*p; r*=1-p*.22;root+=(home-root)*p; const shape=tail(root,x,y,r,bend*(1-p));return `<path d="${shape.outline}" fill="${colors[color]}"/>${bead(id,color,x,y,r)}`;}).join('');
  const spots=patches.map(([color,x,y,r,rotation],n)=>{const p=saving?.4+(n%3)*.065:0;return `<g transform="translate(${x+(67+110*color-x)*p} ${y+(211-y)*p}) rotate(${rotation}) scale(${1-p*.7})" fill="${colors[color]}">${spread(n+13,r)}</g>`;}).join('');
  return trails+spots+droplets.map(([color,x,y,r],n)=>{const p=saving?.33+(n%4)*.11:0;return bead(id,color,x+(67+110*color-x)*p,y+(210-y)*p,r*(1-p*.22));}).join('');
}
function stage(index){
  const active=index===1, saving=index===2;
  const labels=active?['正在录音 · 可以讲话','00:03 · 滑出取消']:saving?['正在保存','']:['按住说话',''];
  const fills=saving?colors.map((c,i)=>`<path d="M${12+i*110} 262 Q${30+i*110} 250 ${60+i*110} 259 T${123+i*110} 256 V273 H${12+i*110}Z" fill="${c}"/>`).join(''):active?'':colors.map((c,i)=>`<rect x="${i*110+12}" y="200" width="111" height="72" fill="${c}"/>`).join('');
  const card=`<rect x="12" y="200" width="330" height="72" rx="22" fill="white" stroke="#dce2df"/><g clip-path="url(#card${index})">${fills}</g>`;
  return `<section><h2>${names[index]}</h2><div class="phone"><div class="brand"><img src="../../app/frontend/assets/kdl-logo-hd.png" alt="KDL"><b>智能观察</b><span>↶　↷</span></div><div class="meta">虚构观察员 · 蓝3</div><div class="record"><span>第 1 条 <i>· 17:15:04</i></span><b class="dots"><em></em><em></em><em></em></b><p>学生主动把球传给同伴。 <strong>♢</strong></p><div class="play">▷ <i></i><small>00:03</small></div></div><div class="space"></div><svg class="scene" viewBox="0 0 354 288" role="img" aria-label="${names[index]}"><defs>${paintDefs(index)}<clipPath id="card${index}"><rect x="12" y="200" width="330" height="72" rx="22"/></clipPath></defs>${active||saving?paint(index,saving):''}${card}<g fill="${active||saving?'#18232d':'white'}" text-anchor="middle" font-family="Microsoft YaHei, sans-serif"><text x="${active||saving?177:191}" y="${labels[1]?228:saving?237:243}" font-size="${active?16:18}" font-weight="600">${labels[0]}</text>${labels[1]?`<text x="177" y="251" font-size="12">${labels[1]}</text>`:''}</g>${!active&&!saving?'<g transform="translate(126 225)" fill="none" stroke="white" stroke-width="1.8" stroke-linecap="round"><rect x="-3" y="0" width="6" height="12" rx="3"/><path d="M-6 7 v3 a6 6 0 0 0 12 0 v-3 M0 16 v4 M-3 20 h6"/></g>':''}</svg></div><p class="caption">${captions[index]}</p></section>`;
}
const html=`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>M021 颜料录音 · 设计分镜</title><style>*{box-sizing:border-box}body{margin:0;background:#edf0ee;color:#18232d;font-family:'Microsoft YaHei',sans-serif}main{max-width:1536px;margin:auto;padding:38px 36px 24px}.eyebrow{font-size:12px;letter-spacing:2px;color:#567062}h1{font-size:30px;margin:10px 0 12px}.intro{font-size:15px;color:#56646d;margin-bottom:30px}.grid{display:grid;grid-template-columns:repeat(4,1fr);gap:24px}h2{font-size:17px;margin:0 0 16px}.phone{background:#f7f8f6;border:1px solid #d8dfdb;border-radius:28px;padding:20px 0 10px;overflow:hidden;box-shadow:0 12px 28px #15271c08}.brand{display:flex;gap:8px;align-items:center;padding:0 17px}.brand img{width:46px}.brand b{font-size:16px}.brand span{margin-left:auto;font-size:20px;color:#728075}.meta{font-size:12px;color:#64716b;margin:22px 18px 14px}.record{position:relative;margin:0 14px;background:white;border:1px solid #dfe4e1;border-radius:21px;padding:18px 14px}.record>span{font-size:11px;color:#155eef;font-weight:bold}.record i{font-style:normal;color:#758078;font-weight:normal}.record p{font-size:13px;line-height:1.6;margin:22px 0}.record strong{color:#248641;font-size:18px}.dots{position:absolute;right:17px;top:21px;display:flex;gap:4px}.dots em{height:4px;width:4px;border-radius:50%;background:#248641}.dots em:nth-child(2){background:#155eef}.dots em:nth-child(3){background:#c93430}.play{display:flex;align-items:center;gap:9px;color:#c93430;font-size:23px}.play i{height:3px;background:#e9c0bf;flex:1;position:relative}.play i:before{content:'';position:absolute;width:8px;height:8px;background:#c93430;border-radius:50%;top:-2px}.play small{font-size:11px;color:#637168}.space{height:35px}.scene{width:100%;height:auto;display:block}.caption{font-size:13px;line-height:1.7;color:#596b61;margin:14px 3px 0}.rule{margin-top:24px;padding:17px 21px;border-top:1px solid #cbd5ce;font-size:14px;line-height:1.9;display:flex;gap:35px}.rule b{color:#248641}.footer{font-size:12px;color:#637168;margin:12px 0 0}@media(max-width:1000px){.grid{grid-template-columns:repeat(2,1fr)}.rule{display:block}}@media(max-width:560px){main{padding:24px 18px}.grid{grid-template-columns:1fr;gap:25px}h1{font-size:25px}.phone{max-width:390px;margin:auto}}</style><main><div class="eyebrow">KDL / M021 / UI 2 / DESIGN PROPOSAL</div><h1>把一次观察，变成一次色彩的释放与归位。</h1><p class="intro">三色颜料录音卡片 · 原创静态分镜　｜　设计待确认，当前测试页面尚未替换</p><div class="grid">${[0,1,2,3].map(stage).join('')}</div><div class="rule"><div><b>位置不动</b>　卡片高度与手势区域固定</div><div><b>状态真实</b>　采音就绪才提示可以讲话</div><div><b>手感优先</b>　保存完成立即归位，可继续录音</div></div><p class="footer">建议飞溅集中于按钮上方，避开记录文字。回收不代表转写进度；取消使用取消反馈。此图仅表达形态与顺序，实际运动节奏需在设计确认后的Demo中体验。</p></main></html>`;
const target = new URL('./颜料录音-v4.html',import.meta.url); await writeFile(target,html);
const browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true});
try{const page=await browser.newPage({viewport:{width:1536,height:950},deviceScaleFactor:1});await page.goto(target.href);await page.evaluate(()=>document.fonts.ready);await page.screenshot({path:fileURLToPath(new URL('./颜料录音-v4.png',import.meta.url)),fullPage:true});const result=await page.evaluate(()=>({sections:document.querySelectorAll('section').length,overflow:document.documentElement.scrollWidth>innerWidth,imagesLoaded:[...document.images].every(x=>x.complete&&x.naturalWidth>0)}));await page.addStyleTag({content:'main{max-width:940px}.grid{grid-template-columns:repeat(2,1fr)}section:first-child,section:last-child{display:none}'});await page.locator('.grid').screenshot({path:fileURLToPath(new URL('./颜料录音-v4-液珠细节.png',import.meta.url))});await writeFile(new URL('./颜料录音-v4-render.json',import.meta.url),JSON.stringify({kind:'STATIC_DESIGN_ONLY',...result},null,2));console.log(JSON.stringify(result));}finally{await browser.close();}
