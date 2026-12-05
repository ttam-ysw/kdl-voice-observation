/* Static design-board generator only. No app runtime, recording, API or storage implementation. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp');

const root = __dirname;
const baseline = fs.readFileSync(path.join(root, 'KDL-DESIGN-v2.md'), 'utf8');
const C = JSON.parse(baseline.match(/<!-- color-tokens -->\s*```json\s*([\s\S]*?)```/)[1]);
const logoBytes = fs.readFileSync(path.join(root, 'source/R004-KDL团队Logo-透明背景.png'));
const logo = `data:image/png;base64,${logoBytes.toString('base64')}`;
const esc = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const rect = (x,y,w,h,fill,r=0,stroke='none') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
const line = (x1,y1,x2,y2,color=C.border,width=1) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`;
const text = (x,y,value,size=16,color=C.text,weight=400,anchor='start') => `<text x="${x}" y="${y}" font-size="${size}" font-weight="${weight}" fill="${color}" text-anchor="${anchor}">${esc(value)}</text>`;
const lines = (x,y,values,size=16,color=C.text,weight=400,gap=24) => values.map((v,i)=>text(x,y+i*gap,v,size,color,weight)).join('');
const group = (x,y,body) => `<g transform="translate(${x} ${y})">${body}</g>`;
const tag = (x,y,w,label,fg=C.textSecondary,bg=C.surfaceMuted) => rect(x,y,w,26,bg,6)+text(x+w/2,y+18,label,14,fg,400,'middle');
const brand = (x,y,w) => `<image x="${x}" y="${y}" width="${w}" height="${w*4/9}" href="${logo}"/>`;
const button = (x,y,w,h,label,bg=C.primary,fg=C.surface) => rect(x,y,w,h,bg,8)+text(x+w/2,y+h/2+6,label,18,fg,600,'middle');
const mic = (x,y,color) => group(x,y,`<rect x="5" y="0" width="10" height="17" rx="5" fill="none" stroke="${color}" stroke-width="2"/><path d="M1 11v3a9 9 0 0 0 18 0v-3M10 23v5M5 28h10" fill="none" stroke="${color}" stroke-width="2" stroke-linecap="round"/>`);
const play = (x,y) => rect(x,y,48,48,C.primarySoft,8)+`<path d="M${x+19} ${y+15}l14 9-14 9z" fill="${C.primary}"/>`;
const audio = (y,duration) => play(16,y)+line(80,y+24,244,y+24,C.borderStrong,3)+`<circle cx="80" cy="${y+24}" r="5" fill="${C.primary}"/>`+text(322,y+30,duration,14,C.textSecondary,400,'end');
const card = (y,n,time,content,duration) => group(16,y,
  rect(0,0,358,166,C.surface,12,C.border)+text(16,27,`第 ${n} 条`,14,C.textSecondary,600)+text(83,27,time,14,C.textSecondary)+tag(258,10,84,'语音转写')+
  lines(16,61,content,17,C.text,400,28)+audio(104,duration));
const screen = (x,y,body) => group(x,y,rect(0,0,390,844,C.canvas,24,C.borderStrong)+body);
const header = (title,sub,code) => text(48,54,'KDL  /  界面设计研究',14,C.primary,600)+text(48,96,title,32,C.text,700)+text(48,128,sub,16,C.textSecondary)+text(1072,54,code,14,C.textSecondary,400,'end');
const svg = (w,h,body) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><style>text{font-family:"Microsoft YaHei","Segoe UI",sans-serif;font-variant-numeric:tabular-nums}</style>${rect(0,0,w,h,'#EDEFEA')}${body}</svg>`;

function home() {
  return brand(105,68,180)+text(195,209,'智能观察',32,C.text,700,'middle')+
    text(195,246,'把现场观察，一条条留下。',16,C.textSecondary,400,'middle')+
    `<circle cx="195" cy="344" r="56" fill="${C.primary}"/>`+text(195,355,'GO!',32,C.surface,700,'middle')+
    text(195,432,'开始本次观察',16,C.primary,600,'middle')+
    text(24,489,'观察者',16,C.text,600)+rect(24,505,342,52,C.surface,8,C.borderStrong)+text(40,538,'demo',16)+
    text(24,593,'观察对象',16,C.text,600)+rect(24,609,342,52,C.surface,8,C.borderStrong)+text(40,642,'蓝3',16)+
    text(24,698,'开始后，观察者与对象将锁定',14,C.textSecondary)+
    text(242,794,'版本信息',14,C.textSecondary,400,'middle')+text(332,794,'其他信息',14,C.textSecondary,400,'middle');
}

function observation() {
  let body = brand(16,24,72)+text(110,47,'智能观察',20,C.text,600)+
    text(16,85,'demo · 蓝3 · 本次观察',14,C.textSecondary);
  ['结束','导出','撤销','恢复'].forEach((label,i)=> {
    body += rect(16+i*91,104,85,48,i===3?C.disabledBg:C.surface,8,i===3?'none':C.borderStrong)+text(58.5+i*91,134,label,16,i===3?C.disabledText:C.text,400,'middle');
  });
  body += text(16,190,'现场记录',20,C.text,600)+text(16,215,'2 条已入账 · 1 条待处理 · 暂无可恢复记录',14,C.textSecondary)+
    card(232,1,'09:41:08',['蓝3接到球后，先看了一眼队友，','再向左侧传球。'],'00:08')+
    card(410,2,'09:41:36',['蓝3传球后跑向前方空位。'],'00:05')+
    rect(16,588,358,96,C.warningSoft,12)+text(32,614,'处理中 · 09:42:15',14,C.warning,600)+
    text(32,642,'原音已保存，文字待识别',16,C.text,600)+text(32,668,'可继续录下一条',14,C.textSecondary)+
    line(0,706,390,706)+text(195,732,'按住说话，松开结束',14,C.textSecondary,400,'middle')+
    button(16,748,358,64,'记录一条')+mic(107,766,C.surface);
  return body;
}

function mainBoard() {
  return svg(1120,1136,
    header('保留你的布局，把细节做得更清楚','原图 Logo  ·  原文优先  ·  状态明确  ·  底部主操作','M008 / v2 / 01')+
    text(112,174,'01  首页方向 · M008 外壳的设计依据',16,C.text,600)+
    text(618,174,'02  观察页方向 · 后续目标实现',16,C.text,600)+
    screen(112,194,home())+screen(618,194,observation())+
    text(112,1074,'静态设计稿｜所有记录、时间、状态均为虚构示例；不是可用网页。',16,C.textSecondary)+
    text(112,1103,'M008 只做首页外壳与基础组件；本图不表示已接入录音、识别、保存或导出。',14,C.textSecondary));
}

function stateBlock(y,label,description,kind) {
  let body = rect(0,0,462,144,C.surface,12,C.border)+text(20,28,label,18,C.text,600)+text(20,51,description,14,C.textSecondary);
  if(kind==='ready') body += button(20,66,422,64,'记录一条');
  if(kind==='recording') {
    body += button(20,66,422,64,'',C.recording)+text(46,105,'录音中  00:06',16,C.surface,600);
    [9,17,27,15,33,21,11,25,17,29,13,21].forEach((h,i)=>body+=line(286+i*10,98-h/2,286+i*10,98+h/2,C.surface,3));
  }
  if(kind==='saving') body += button(20,66,422,64,'正在保存这条录音…',C.disabledBg,C.disabledText);
  return group(56,y,body);
}

function exportScreen() {
  let b = brand(16,24,72)+text(110,47,'智能观察',20,C.text,600)+text(16,85,'demo · 蓝3 · 本次观察',14,C.textSecondary)+
    text(195,164,'观察已结束',24,C.text,600,'middle')+text(195,200,'2 条记录已入账',16,C.textSecondary,400,'middle');
  b += rect(0,252,390,592,C.surface,16,C.border)+rect(171,263,48,4,C.borderStrong,2)+
    text(24,310,'导出本次观察',20,C.text,600)+rect(322,279,48,48,C.surfaceMuted,8)+text(346,310,'关闭',14,C.textSecondary,400,'middle')+
    text(24,346,'账本与原音分两步导出',16,C.textSecondary)+
    rect(16,369,358,116,C.canvas,12,C.border)+tag(32,385,92,'① 账本',C.primary,C.primarySoft)+
    text(32,433,'TXT + JSON · 一个压缩包',16)+text(32,463,'✓ 本轮账本导出成功',16,C.success,600)+
    rect(16,501,358,168,C.surface,12,C.border)+tag(32,517,92,'② 音频',C.primary,C.primarySoft)+
    text(32,565,'原始音频 + 音频索引',16)+button(32,589,326,56,'导出原音 ZIP')+
    lines(24,702,['第一步成功，现可导出第二份。','两份都能打开后，再确认导出完成。'],14,C.textSecondary,400,24)+
    button(16,744,358,56,'两份文件都能打开',C.disabledBg,C.disabledText)+
    text(195,822,'原音尚未导出，此确认暂不可用',14,C.textSecondary,400,'middle');
  return b;
}

function statesBoard() {
  let b = header('让状态告诉老师：现在能做什么','颜色只是辅助，关键事实始终写出来。以下全部是后续业务的虚构状态设计。','M008 / v2 / 02');
  b += text(56,173,'保存与识别，分别表达',18,C.text,600)+
    stateBlock(194,'A  已就绪','上一条原音已保存并回读，可继续录音。','ready')+
    stateBlock(354,'B  正在录音','显示实际时长与波形；松开结束。','recording')+
    stateBlock(514,'C  正在保存','保存并回读完成前，先不开始下一条。','saving');
  b += group(56,682,rect(0,0,462,160,C.surface,12,C.border)+text(20,32,'D  识别尚未完成',18,C.text,600)+
    text(20,62,'原音已保存，可重试识别',16,C.warning,600)+
    lines(20,90,['不显示正式序号，不删除原音。','不能跳过这条直接结束观察。'],14,C.textSecondary,400,22)+
    rect(314,98,128,48,C.primarySoft,8)+text(378,128,'重试识别',16,C.primary,600,'middle'));
  b += group(56,866,rect(0,0,462,172,C.surface,12,C.border)+text(20,32,'E  手动记录，缺少原音',18,C.text,600)+
    tag(20,48,98,'手动输入')+tag(130,48,136,'原音证据缺失',C.danger,C.dangerSoft)+
    text(20,106,'经本人确认后才可入账。',16)+
    text(20,143,'永久保留缺失标记，不出现虚假的播放按钮。',14,C.textSecondary));
  b += text(618,174,'导出二级面板 · 第一步已成功的示例',16,C.text,600)+screen(618,194,exportScreen())+
    text(56,1074,'当前是静态设计稿，不是交互验收；所有按钮、时间和状态仅供审阅。',16,C.textSecondary)+
    text(56,1103,'观察未结束时，账本与音频下载都不可用；到期只提醒，不自动删除本机数据。',14,C.textSecondary);
  return svg(1120,1136,b);
}

function luminance(hex) {
  const rgb=hex.slice(1).match(/../g).map(v=>parseInt(v,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2];
}
function contrast(a,b) { const [lo,hi]=[luminance(a),luminance(b)].sort((x,y)=>x-y); return (hi+.05)/(lo+.05); }

async function main() {
  const results=[];
  for(const [name,content] of [['M008-v2-主要界面',mainBoard()],['M008-v2-状态与导出',statesBoard()]]) {
    fs.writeFileSync(path.join(root,`${name}.svg`),content);
    await sharp(Buffer.from(content)).png().toFile(path.join(root,`${name}.png`));
    const m=await sharp(path.join(root,`${name}.png`)).metadata();
    results.push({file:`${name}.png`,width:m.width,height:m.height});
  }
  const pairs=[['text','surface',4.5],['text','canvas',4.5],['textSecondary','canvas',4.5],['textSecondary','surface',4.5],['surface','primary',4.5],['surface','recording',4.5],['success','successSoft',4.5],['warning','warningSoft',4.5],['danger','dangerSoft',4.5],['disabledText','disabledBg',4.5],['borderStrong','surface',3],['borderStrong','canvas',3],['focus','surface',3],['focus','canvas',3]];
  const checks=pairs.map(([fg,bg,min])=>({fg,bg,ratio:Number(contrast(C[fg],C[bg]).toFixed(2)),min,pass:contrast(C[fg],C[bg])>=min}));
  const report={kind:'static-design-check-only',artifacts:results,logoSha256:crypto.createHash('sha256').update(logoBytes).digest('hex'),contrastChecks:checks};
  fs.writeFileSync(path.join(root,'M008-v2-static-checks.json'),JSON.stringify(report,null,2)+'\n');
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
  if(checks.some(c=>!c.pass)) process.exitCode=1;
}
main().catch(err=>{process.stderr.write(err.stack+'\n');process.exitCode=1;});
