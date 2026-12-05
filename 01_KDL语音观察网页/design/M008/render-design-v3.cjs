/* Static SVG design revision. Reads frozen v2 vector art; never alters it or starts product functionality. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp');
const root = __dirname;
const read = name => fs.readFileSync(path.join(root,name),'utf8');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const C = JSON.parse(read('KDL-DESIGN-v2.md').match(/<!-- color-tokens -->\s*```json\s*([\s\S]*?)```/)[1]);
const V = JSON.parse(read('KDL-DESIGN-v3.md').match(/<!-- voice-tokens -->\s*```json\s*([\s\S]*?)```/)[1]);
const original = read('M008-v2-主要界面.svg');
if (hash(Buffer.from(original)) !== 'c87ed56e771a7f64ea72cf1feb86752d467a7d7e533f23f649ff25e5bd727596') throw Error('Frozen v2 source changed');
const esc = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('"','&quot;');
const rect = (x,y,w,h,fill,r=0,stroke='none',extra='') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" ${extra}/>`;
const txt = (x,y,s,size=16,color=C.text,weight=400,anchor='start') => `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${esc(s)}</text>`;
const line = (x1,y1,x2,y2,color,width=1,opacity=1) => `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${width}" stroke-opacity="${opacity}" stroke-linecap="round"/>`;

function extractScreen(x,y) {
  const start = original.indexOf(`<g transform="translate(${x} ${y})">`);
  if(start<0) throw Error('Missing v2 screen');
  const tail=original.slice(start); let depth=0;
  for(const m of tail.matchAll(/<g\b[^>]*>|<\/g>/g)) {
    depth += m[0].startsWith('</') ? -1 : 1;
    if(depth===0) return tail.slice(tail.indexOf('>')+1,m.index);
  }
  throw Error('Unclosed screen');
}
const home=extractScreen(112,194)
  .replace(`<circle cx="195" cy="344" r="56" fill="${C.primary}"/>`,`<circle cx="195" cy="344" r="56" fill="${V.startRed}"/>`)
  .replace(`font-size="16" font-weight="600" fill="${C.primary}" text-anchor="middle">开始本次观察`, `font-size="16" font-weight="600" fill="${V.startRed}" text-anchor="middle">开始本次观察`);
const observed=extractScreen(618,194);
const dockAt=observed.indexOf('<line x1="0" y1="706"');
if(dockAt<0) throw Error('Missing original voice dock');
const originalAboveDock=observed.slice(0,dockAt);
const toolbarStart=originalAboveDock.indexOf('<rect x="16" y="104"');
const toolbarEnd=originalAboveDock.indexOf('<text x="16" y="190"');
if(toolbarStart<0 || toolbarEnd<toolbarStart) throw Error('Missing v2 toolbar');
const threeActions=['结束','撤销','恢复'].map((label,i)=>
  rect(16+i*123,104,112,48,i===2?C.disabledBg:C.surface,8,i===2?'none':C.borderStrong)+
  txt(72+i*123,134,label,16,i===2?C.disabledText:C.text,400,'middle')).join('');
const aboveDock=originalAboveDock.slice(0,toolbarStart)+threeActions+originalAboveDock.slice(toolbarEnd);

function wave(y) {
  let s='';
  for(let i=0;i<47;i++) {
    const envelope=Math.sin(Math.PI*i/46);
    const height=4+envelope*(5+15*(.5+.5*Math.sin(i*1.87)));
    s+=line(57+i*6,y-height/2,57+i*6,y+height/2,V.wave,2.8,.4+.6*envelope);
  }
  return s;
}
function dock(active=false) {
  if(!active) return txt(195,732,'逐条记录，松开结束',14,C.textSecondary,400,'middle')+
    rect(16,756,358,V.height,C.text,V.radius,'none','opacity=".16" filter="url(#voiceShadowBlur)"')+
    rect(16,750,358,V.height,C.text,V.radius,'none','opacity=".05" filter="url(#voiceContactBlur)"')+
    rect(16,748,358,V.height,V.idleSurface,V.radius,V.idleBorder)+
    txt(195,788,'按住说话',V.fontSize,V.idleText,V.fontWeight,'middle');
  return `<g aria-hidden="true" clip-path="url(#voiceDockClip)"><ellipse cx="195" cy="884" rx="280" ry="154" fill="${V.voiceHalo}" opacity=".72" filter="url(#voiceHaloBlur)"/><ellipse cx="195" cy="884" rx="232" ry="124" fill="${V.voiceBlue}" opacity=".94" filter="url(#voiceCoreBlur)"/><ellipse cx="195" cy="884" rx="190" ry="95" fill="${V.voiceCore}" opacity=".80" filter="url(#voiceCoreBlur)"/></g>`+
    txt(195,728,'正在录音 · 00:06',16,V.voiceText,600,'middle')+
    wave(789)+txt(195,827,'松开结束本条录音',14,V.wave,400,'middle');
}
function screen(x,y,content,id) {
  return `<g transform="translate(${x} ${y})"><defs><clipPath id="${id}">${rect(0,0,390,844,C.surface,24)}</clipPath></defs><g clip-path="url(#${id})">${content}</g>${rect(0,0,390,844,'none',24,C.borderStrong)}</g>`;
}
const defs = `<defs><clipPath id="voiceDockClip">${rect(0,706,390,138,C.canvas)}</clipPath><filter id="voiceShadowBlur" x="-20%" y="-60%" width="140%" height="230%"><feGaussianBlur stdDeviation="10"/></filter><filter id="voiceContactBlur" x="-20%" y="-60%" width="140%" height="230%"><feGaussianBlur stdDeviation="2"/></filter><filter id="voiceHaloBlur" x="-30%" y="-40%" width="160%" height="180%"><feGaussianBlur stdDeviation="18"/></filter><filter id="voiceCoreBlur" x="-30%" y="-40%" width="160%" height="180%"><feGaussianBlur stdDeviation="20"/></filter></defs>`;
function board(kind) {
  const isStates=kind==='states';
  const title=isStates?'白色悬浮按钮，圆弧蓝光自然展开':'红色 GO!，更简洁的观察页';
  let b=rect(0,0,1120,1136,'#EDEFEA')+txt(48,54,'KDL / 录音控件设计',14,C.primary,600)+
    txt(1072,54,'M008 / v3',14,C.textSecondary,400,'end')+txt(48,96,title,32,C.text,700)+
    txt(48,128,'顶部只留结束、撤销、恢复；成功结束后自动进入账本／音频导出。',16,C.textSecondary)+
    txt(112,174,isStates?'01  待机 · 白色长条与柔和阴影':'01  首页 · GO! 改为红色',16,C.text,600)+
    txt(618,174,isStates?'02  录音中 · 蓝色柔光与细声波':'02  观察页 · 更新底部控件',16,C.text,600)+
    screen(112,194,isStates?aboveDock+dock():home,'leftScreen')+
    screen(618,194,(isStates?aboveDock.replace('可继续录下一条','上一条仍在后台识别'):aboveDock)+dock(isStates),'rightScreen')+
    txt(112,1074,'静态设计稿｜记录、时长、声波均为虚构示意，不代表已接入录音。',16,C.textSecondary)+
    txt(112,1103,'不加入上移取消、相机、键盘或加号；松开后仍需保存并回读成功才可录下一条。',14,C.textSecondary);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="1136" viewBox="0 0 1120 1136">${defs}<style>text{font-family:"Microsoft YaHei","Segoe UI",sans-serif;font-variant-numeric:tabular-nums}</style>${b}</svg>`;
}
function detailBoard() {
  const panel=(x,active,id)=>`<g transform="translate(${x} 186) scale(1.2)"><defs><clipPath id="${id}">${rect(0,0,390,146,C.canvas,22)}</clipPath></defs><g clip-path="url(#${id})">${rect(0,0,390,146,C.canvas)}<g transform="translate(0 -698)">${dock(active)}</g></g>${rect(0,0,390,146,'none',22,C.border)}</g>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="454" viewBox="0 0 1120 454">${defs}<style>text{font-family:"Microsoft YaHei","Segoe UI",sans-serif;font-variant-numeric:tabular-nums}</style>${rect(0,0,1120,454,'#EDEFEA')}${txt(48,54,'KDL / 录音控件 v3',14,C.primary,600)}${txt(48,98,'更柔和的阴影，更自然的圆弧蓝光',30,C.text,700)}${txt(48,160,'待机：白色长条，柔和悬浮阴影',18,C.text,600)}${txt(602,160,'录音中：向上隆起的圆弧光晕',18,C.text,600)}${panel(48,false,'idleDetail')}${panel(602,true,'activeDetail')}${txt(48,407,'静态设计示意｜没有接入麦克风；不增加“上移取消”。',16,C.textSecondary)}</svg>`;
}
const lum = c => { const rgb=c.match(/[a-f\d]{2}/gi).map(h=>parseInt(h,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*rgb[0]+.7152*rgb[1]+.0722*rgb[2]; };
const contrast = (a,b) => {const l=[lum(a),lum(b)].sort((a,b)=>a-b);return (l[1]+.05)/(l[0]+.05);};
async function main() {
  const artifacts=[];
  for(const [name,kind] of [['M008-v3-主要界面','main'],['M008-v3-录音按钮两状态','states']]) {
    const content=board(kind);
    fs.writeFileSync(path.join(root,name+'.svg'),content);
    await sharp(Buffer.from(content)).png().toFile(path.join(root,name+'.png'));
    for(const ext of ['svg','png']) artifacts.push({file:name+'.'+ext,sha256:hash(fs.readFileSync(path.join(root,name+'.'+ext)))});
  }
  const detail=detailBoard();
  fs.writeFileSync(path.join(root,'M008-v3-录音控件放大.svg'),detail);
  await sharp(Buffer.from(detail)).png().toFile(path.join(root,'M008-v3-录音控件放大.png'));
  for(const ext of ['svg','png']) artifacts.push({file:'M008-v3-录音控件放大.'+ext,sha256:hash(fs.readFileSync(path.join(root,'M008-v3-录音控件放大.'+ext)))});
  const checks=[['idleText','idleSurface',4.5],['idleBorder','idleSurface',3],['voiceText',null,4.5],['wave','voiceCore',4.5],['wave','voiceBlue',4.5],['wave','startRed',4.5]].map(([fg,bg,min])=>({fg,bg:bg||'canvas',ratio:Number(contrast(V[fg],bg?V[bg]:C.canvas).toFixed(2)),min,pass:contrast(V[fg],bg?V[bg]:C.canvas)>=min}));
  for(const a of artifacts.filter(a=>a.file.endsWith('.png'))) {const m=await sharp(path.join(root,a.file)).metadata();a.width=m.width;a.height=m.height;}
  const background=board('states').replace(txt(195,728,'正在录音 · 00:06',16,V.voiceText,600,'middle'),'').replace(wave(789),'').replace(txt(195,827,'松开结束本条录音',14,V.wave,400,'middle'),'');
  const pixels=await sharp(Buffer.from(background)).removeAlpha().raw().toBuffer({resolveWithObject:true});
  const gradientChecks=[];
  for(const [label,x1,y1,x2,y2,fg] of [['录音标题',125,714,265,731,V.voiceText],['松开说明',125,814,265,830,V.wave]]) {
    let min=Infinity;
    for(let y=y1;y<=y2;y++) for(let x=x1;x<=x2;x++) {const i=((194+y)*pixels.info.width+618+x)*pixels.info.channels;const bg='#'+[0,1,2].map(c=>pixels.data[i+c].toString(16).padStart(2,'0')).join('');min=Math.min(min,contrast(fg,bg));}
    gradientChecks.push({label,minRatio:Number(min.toFixed(2)),pass:min>=4.5});
  }
  const report={kind:'static-design-only',artifacts,contrastChecks:checks,gradientChecks,originalV2SourceUnchanged:true,productImplemented:false};
  fs.writeFileSync(path.join(root,'M008-v3-static-checks.json'),JSON.stringify(report,null,2)+'\n');
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
  if(checks.some(x=>!x.pass)||gradientChecks.some(x=>!x.pass)) process.exitCode=1;
}
main().catch(e=>{process.stderr.write(e.stack+'\n');process.exitCode=1;});
