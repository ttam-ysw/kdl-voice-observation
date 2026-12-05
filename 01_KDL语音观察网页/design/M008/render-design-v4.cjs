/* Static vector design boards only; never executes product UI, recording, storage, or downloads. */
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const sharp=require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp');
const root=__dirname;
const exportPreview=process.argv.includes('--export-preview');
if(process.argv.includes('--layout-preview')||process.argv.includes('--header-preview'))throw Error('Earlier previews are preserved. Use --export-preview for the current revision.');
const layoutPreview=exportPreview;
const outputRoot=layoutPreview?path.join(root,'v4-export-preview'):root;
const read=n=>fs.readFileSync(path.join(root,n));
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
const jsonTokens=(file,marker)=>JSON.parse(read(file).toString().match(new RegExp('<!-- '+marker+' -->\\s*```json\\s*([\\s\\S]*?)```'))[1]);
const C=jsonTokens('KDL-DESIGN-v2.md','color-tokens');
const H=jsonTokens('KDL-DESIGN-v4.md','home-tokens');
const R=jsonTokens('KDL-DESIGN-v4.md','record-tokens');
const T=jsonTokens('KDL-DESIGN-v4.md','header-tokens');
const E=jsonTokens('KDL-DESIGN-v4.md','export-tokens');
const frozen={
  'KDL-DESIGN-v2.md':'1a312659252fee75950bf9ae669e44c84d0f7582b395967ccfaa4dac596020d1',
  'KDL-DESIGN-v3.md':'813eae254daeb81a599a8afe4666d6ccf772284a4e99a819917f418cceb48500',
  'M008-界面设计方案-v3.md':'140486d6218d3f8bc5d6b743a19486aa918abf84962fcc37bc2d0a9005812256',
  'M008-v3-主要界面.svg':'87231d00078eae6f55cc6e60dcb0764da2fc3872236616fb6223a1a6052993a3',
  'M008-v3-录音按钮两状态.svg':'18c84bcc603d909ff68dc1d1088aa30c2457cc2111badfec4e0785c0414df646',
  'M008-v3-导出界面.svg':'da7facca3af602815ec4359f258244f90765b8e9a7ca0fcd7621449cac3b6aa2',
  'source/R004-KDL团队Logo-透明背景.png':'225e09df683ae42b6065b7171125ab48dce2f756c4b81a4956ef52efa4a7c095',
  'v4-header-preview/M008-v4-首页两状态.png':'c1acc8b72a1626b60d51c3550475e9a940233971c1d6124c74e0f33f03d16bed',
  'v4-header-preview/M008-v4-观察页两状态.png':'efc734ad4b91cee17543c9513b4dc13df79717c6c6eda8a68c03059d099aeabd',
  'v4-header-preview/M008-v4-导出界面.png':'ac19ea0a492024c335bdcd7766144cb6c33ac2c0dbf4413d852d251c9c881350',
};
const verifyFrozen=()=>Object.entries(frozen).forEach(([f,h])=>{if(hash(read(f))!==h)throw Error('Frozen source changed: '+f);});
verifyFrozen();
const logoFile=layoutPreview?'source/R004-KDL团队Logo-透明背景.png':'assets/KDL-Logo-清晰修复-v4.png';
const logo=read(logoFile);
const oldLogo=read('source/R004-KDL团队Logo-透明背景.png');
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const rect=(x,y,w,h,fill,r=0,extra='')=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" ${extra}/>`;
const txt=(x,y,s,size=16,color=C.text,weight=400,anchor='start',extra='')=>`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}" ${extra}>${esc(s)}</text>`;
const brand=(x,y,w,b=logo)=>`<image x="${x}" y="${y}" width="${w}" height="${w*4/9}" preserveAspectRatio="xMidYMid meet" href="data:image/png;base64,${b.toString('base64')}"/>`;
const swapLogo=s=>s.replaceAll(oldLogo.toString('base64'),logo.toString('base64'));
const circle=(x,y,r,fill,extra='')=>`<circle cx="${x}" cy="${y}" r="${r}" fill="${fill}" ${extra}/>`;
const arrowPath='M11 4 L3 12 L11 20 M3 12 H17 C31 12 31 28 17 28 H16';
const headerDefs='<filter id="headerSoftShadow" x="-25%" y="-60%" width="150%" height="240%"><feGaussianBlur stdDeviation="6"/></filter>';
// One shared capsule surface for history, end and close. It paints no behaviour.
const softPill=(x,y,w,kind)=>rect(x,y+4,w,48,C.text,24,'opacity=".09" filter="url(#headerSoftShadow)"')+
  rect(x,y,w,T.height,T.surface,T.radius,`stroke="#E7EBE9" data-pill="${kind}"`);
function headerMetrics(width) {
  const compact=width<350,medium=width<375;
  const historyWidth=compact?96:T.historyWidth,endWidth=compact?56:T.endWidth;
  const endX=width-T.inset-endWidth,historyX=endX-T.groupGap-historyWidth;
  const logoWidth=compact?40:medium?44:56,titleSize=compact?16:medium?18:20;
  return {width,historyWidth,endWidth,endX,historyX,logoWidth,titleSize,titleX:T.inset+logoWidth+8,
    hitBoxes:[{action:'undo',x:historyX+historyWidth/4-T.hitSize/2,y:16,w:T.hitSize,h:T.hitSize},
      {action:'redo',x:historyX+historyWidth*3/4-T.hitSize/2,y:16,w:T.hitSize,h:T.hitSize},
      {action:'end',x:endX,y:16,w:endWidth,h:T.height}]};
}
function historyIcon(action,cx,enabled) {
  return `<g transform="translate(${cx-T.iconSize/2} ${40-T.iconSize/2}) scale(${T.iconSize/32})">`+
    `<path data-arrow="${action}" d="${arrowPath}" ${action==='redo'?'transform="translate(32 0) scale(-1 1)" ':''}`+
    `fill="none" stroke="${enabled?T.iconActive:T.iconDisabled}" stroke-width="${T.iconStroke}" stroke-linecap="round" stroke-linejoin="round"/></g>`;
}
function compactHeader(width=390,redoEnabled=false) {
  const m=headerMetrics(width);
  const pill=(x,w,kind)=>softPill(x,16,w,kind);
  let s=`<g data-header="compact" data-width="${width}">`+brand(T.inset,40-m.logoWidth*2/9,m.logoWidth)+
    txt(m.titleX,40+m.titleSize*.35,'智能观察',m.titleSize,C.text,600)+pill(m.historyX,m.historyWidth,'history')+pill(m.endX,m.endWidth,'end');
  for(const box of m.hitBoxes) {
    const enabled=box.action!=='redo'||redoEnabled;
    s+=`<g data-control="${box.action}" aria-label="${{undo:'撤销记录',redo:'恢复记录',end:'结束本次观察'}[box.action]}" aria-disabled="${!enabled}">`+
      rect(box.x,box.y,box.w,box.h,'transparent',0,'data-hit-region="true"')+
      (box.action==='end'?txt(box.x+box.w/2,46,'结束',16,T.iconActive,500,'middle'):historyIcon(box.action,box.x+box.w/2,enabled))+'</g>';
  }
  return s+'</g>';
}
const goDefs=`<radialGradient id="goPaint" cx="32%" cy="24%" r="85%"><stop stop-color="${H.startLight}"/><stop offset=".48" stop-color="${H.startMid}"/><stop offset="1" stop-color="${H.startDeep}"/></radialGradient><filter id="goShadow" x="-45%" y="-45%" width="190%" height="210%"><feGaussianBlur stdDeviation="9"/></filter>`;
function go(ready) {
  return `<g role="img" aria-label="${ready?'填写完整，GO可用':'信息未填写，GO禁用'}">`+
    circle(195,354,52,H.startDeep,`opacity="${ready?'.2':'.03'}" filter="url(#goShadow)"`)+
    circle(195,344,64,ready?H.startRing:'#F0E6E5')+
    circle(195,344,56,ready?'url(#goPaint)':H.startDisabled)+
    (ready?`<path d="M158 320 A47 47 0 0 1 222 305" fill="none" stroke="#FFFFFF" stroke-opacity=".25" stroke-width="2" stroke-linecap="round"/>`:'')+
    txt(195,356,'GO!',32,ready?C.surface:H.startDisabledText,700,'middle',ready?'data-go-label="ready"':'')+'</g>';
}
function home(ready) {
  return rect(0,0,390,844,C.canvas,24)+brand(105,68,180)+txt(195,209,'智能观察',32,C.text,700,'middle')+
    txt(195,246,'把现场观察，一条条留下。',16,C.textSecondary,400,'middle')+
    go(ready)+txt(195,432,'开始本次观察',16,H.startCaption,600,'middle')+
    rect(24,488,342,H.fieldHeight,H.fieldSurface,H.fieldRadius)+
    txt(48,525,ready?'demo':'请输入观察者',17,ready?H.fieldText:H.fieldPlaceholder)+
    rect(24,564,342,H.fieldHeight,H.fieldSurface,H.fieldRadius)+
    txt(48,601,ready?'蓝3':'请输入观察对象',17,ready?H.fieldText:H.fieldPlaceholder)+
    txt(24,663,ready?'开始后，观察者与对象将锁定':'请先填写下方两项',14,C.textSecondary)+
    txt(242,794,'版本信息',14,C.textSecondary,400,'middle')+txt(332,794,'其他信息',14,C.textSecondary,400,'middle');
}
function phone(x,body,id) {
  return `<g transform="translate(${x} 194)"><defs><clipPath id="${id}">${rect(0,0,390,844,C.surface,24)}</clipPath></defs><g clip-path="url(#${id})">${body}</g>${rect(0,0,390,844,'none',24,`stroke="${C.borderStrong}"`)}</g>`;
}
const svg=(h,b,defs='')=>`<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="${h}" viewBox="0 0 1120 ${h}"><defs>${defs}</defs><style>text{font-family:"Microsoft YaHei","Segoe UI",sans-serif;font-variant-numeric:tabular-nums}</style>${rect(0,0,1120,h,'#EDEFEA')}${b}</svg>`;
function homeBoard() {
  return svg(1136,txt(48,54,'KDL / 首页设计',14,C.primary,600)+txt(1072,54,'M008 / v4 / 01',14,C.textSecondary,400,'end')+
    txt(48,96,'更清楚的标识，更轻盈的开始',32,C.text,700)+
    txt(48,128,'红色 GO! 增加柔和层次；输入提示收进胶囊框内，填写后自然消失。',16,C.textSecondary)+
    txt(112,174,'01  空白 · 提示在框内，GO 暂不可用',16,C.text,600)+txt(618,174,'02  已填写 · 显示内容，GO 可用',16,C.text,600)+
    phone(112,home(false),'homeEmpty')+phone(618,home(true),'homeFilled')+
    txt(112,1074,'静态设计稿｜右侧 demo、蓝3 为虚构填写示例；未申请麦克风或开始真实观察。',15,C.textSecondary)+
    txt(112,1103,'框外不再单独显示字段标签；后续实现保留读屏名称、焦点和明确的错误提示。',14,C.textSecondary),goDefs);
}
function observations() {
  let s=swapLogo(read('M008-v3-录音按钮两状态.svg').toString());
  s=s.replace('<defs>','<defs>'+headerDefs);
  s=s.replaceAll(/<image x="16" y="24" width="72" height="32"[^>]*\/><text x="110" y="47"[^>]*>智能观察<\/text>/g,compactHeader());
  s=s.replaceAll(/<rect x="(?:16|139|262)" y="104" width="112" height="48"[^>]*\/>/g,'')
    .replaceAll(/<text x="(?:72|195|318)" y="134"[^>]*>(?:结束|撤销|恢复)<\/text>/g,'');
  s=s.replaceAll(/<text\b[^>]*>现场记录<\/text>/g,'').replaceAll(/<text\b[^>]*>逐条记录，松开结束<\/text>/g,'');
  s=s.replaceAll('<text x="16" y="215"','<text x="16" y="119"')
    .replaceAll('translate(16 232)','translate(16 136)').replaceAll('translate(16 410)','translate(16 314)')
    .replaceAll('<rect x="16" y="588"','<rect x="16" y="492"');
  for(const [a,b] of [[614,518],[642,546],[668,572]]) s=s.replaceAll(`<text x="32" y="${a}"`,`<text x="32" y="${b}"`);
  s=s.replaceAll('<rect x="0" y="0" width="358" height="166" rx="12"',`<rect x="0" y="0" width="358" height="166" rx="${R.recordRadius}"`)
    .replaceAll('<rect x="16" y="492" width="358" height="96" rx="12"',`<rect x="16" y="492" width="358" height="96" rx="${R.recordRadius}"`)
    .replaceAll('<rect x="16" y="104" width="48" height="48" rx="8" fill="#E8F2F7" stroke="none"/>',`<circle cx="40" cy="128" r="${R.playDiameter/2}" fill="#E8F2F7" data-play-button="circle"/>`);
  s=s.replace('KDL / 录音控件设计','KDL / 观察页设计').replace('M008 / v3','M008 / v4 / 02')
    .replace('白色悬浮按钮，圆弧蓝光自然展开','操作收进右上角，把空间留给记录')
    .replace('顶部只留结束、撤销、恢复；成功结束后自动进入账本／音频导出。','撤销与恢复共用胶囊，结束独立成组；与 KDL 智能观察同排对齐。');
  return s;
}
function headerBoard() {
  return svg(634,txt(48,54,'KDL / 顶部胶囊细节',14,C.primary,600)+txt(48,102,'同排品牌，两个胶囊，三个独立操作',30,C.text,700)+
    txt(48,142,'左回弯箭头为撤销；右箭头使用同一路径水平镜像。无分享、更多或分隔线。',16,C.textSecondary)+
    txt(72,190,'390px · 主预览状态：暂无可恢复记录，右箭头禁用',16,C.text,600)+
    `<g transform="translate(72 212) scale(2.5)">${rect(0,0,390,84,C.canvas,24)}${compactHeader()}</g>`+
    txt(72,456,'320px · 窄屏排列示意：两箭头均可用（仅说明外观）',16,C.text,600)+
    `<g transform="translate(72 472) scale(2.5)">${rect(0,0,320,60,C.canvas,16)}<g transform="translate(0 -10)">${compactHeader(320,true)}</g></g>`,headerDefs);
}
function exportsBoard() {
  let s=swapLogo(read('M008-v3-导出界面.svg').toString()).replace('M008 / v3 补图 / 03','M008 / v4 / 03')
    .replace('沿用 V2 导出样式与规则；V3 成功结束后自动进入，不自动下载。','导出结构保持不变，统一品牌修复副本；成功结束后自动进入，不自动下载。')
    .replace('静态补充设计图','静态设计图');
  s=s.replace('<style>','<defs>'+headerDefs+'</defs><style>')
    .replaceAll('<rect x="0" y="224" width="390" height="620" rx="16"',`<rect x="0" y="224" width="390" height="620" rx="${E.panelRadius}"`)
    .replaceAll(/(<rect x="16" y="(?:332|508)" width="358" height="164" rx=")12"/g,`$1${R.recordRadius}"`)
    .replaceAll(/(<rect x="32" y="(?:412|588)" width="326" height="56" rx=")8"/g,`$1${E.actionRadius}"`)
    .replaceAll('<rect x="16" y="742" width="358" height="56" rx="8"',`<rect x="16" y="742" width="358" height="56" rx="${E.actionRadius}"`);
  const close=softPill(390-T.inset-T.endWidth,249,T.endWidth,'close')+
    `<g data-control="close" aria-label="关闭导出面板" aria-disabled="false">`+
    rect(390-T.inset-T.endWidth,249,T.endWidth,T.height,'transparent',0,'data-hit-region="true"')+
    txt(390-T.inset-T.endWidth/2,279,'关闭',16,T.iconActive,500,'middle')+'</g>';
  s=s.replaceAll(/<rect x="322" y="249" width="48" height="48"[^>]*\/><text x="346" y="280"[^>]*>关闭<\/text>/g,close);
  return s;
}
function logoBoard() {
  return svg(476,txt(48,54,'KDL / 标识修复对照',14,C.primary,600)+txt(48,99,'白色小字与边框：保留原意，修复清晰度',30,C.text,700)+
    txt(48,155,'原图 · 324 × 144',18,C.text,600)+txt(606,155,'修复候选 · 请核对品牌相似度',18,C.text,600)+
    rect(48,177,468,236,C.surface,16)+rect(606,177,468,236,C.surface,16)+brand(66,196,432,oldLogo)+brand(624,196,432)+
    txt(48,451,'原图保留不覆盖。AI修复不是原始矢量母版；小尺寸显示仍受像素数量限制。',15,C.textSecondary));
}
const lum=h=>{const c=h.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2];};
const contrast=(a,b)=>{const [lo,hi]=[lum(a),lum(b)].sort((a,b)=>a-b);return (hi+.05)/(lo+.05);};
async function main() {
  const metadata=await sharp(logo).metadata();
  const stats=await sharp(logo).stats();
  if(!metadata.hasAlpha||stats.isOpaque)throw Error('Logo is not truly transparent; do not integrate a fake background.');
  const artifacts=[];
  fs.mkdirSync(outputRoot,{recursive:true});
  const boards=[['M008-v4-首页两状态',homeBoard()],['M008-v4-观察页两状态',observations()],['M008-v4-导出界面',exportsBoard()]];
  if(!layoutPreview)boards.push(['M008-v4-Logo修复对照',logoBoard()]);
  if(layoutPreview)for(const board of boards)board[1]=board[1]
    .replace('M008 / v4 /','V4 预览 · Logo暂用原图 /')
    .replace('更清楚的标识，更轻盈的开始','胶囊输入，更轻盈的开始')
    .replace('导出结构保持不变，统一品牌修复副本；成功结束后自动进入，不自动下载。','导出结构保持不变；成功结束后自动进入，不自动下载。');
  for(const [name,content] of boards) {
    if(/href="https?:/i.test(content))throw Error('Unexpected external image');
    fs.writeFileSync(path.join(outputRoot,name+'.svg'),content);
    await sharp(Buffer.from(content),{density:144}).png().toFile(path.join(outputRoot,name+'.png'));
    const m=await sharp(path.join(outputRoot,name+'.png')).metadata();
    artifacts.push({file:path.relative(root,path.join(outputRoot,name+'.png')),width:m.width,height:m.height,sha256:hash(fs.readFileSync(path.join(outputRoot,name+'.png'))),svgSha256:hash(Buffer.from(content))});
  }
  const pairs=[['placeholder',H.fieldPlaceholder,H.fieldSurface],['fieldText',H.fieldText,H.fieldSurface],['caption',H.startCaption,C.canvas],['disabledGO',H.startDisabledText,H.startDisabled],['GOmid',C.surface,H.startMid]];
  const checks=pairs.map(([name,fg,bg])=>({name,ratio:Number(contrast(fg,bg).toFixed(2)),pass:contrast(fg,bg)>=4.5}));
  const bg=homeBoard().replace(/<text\b[^>]*data-go-label="ready"[^>]*>GO!<\/text>/,'');
  const pixels=await sharp(Buffer.from(bg)).removeAlpha().raw().toBuffer({resolveWithObject:true});
  let min=Infinity;
  for(let y=327;y<=360;y++)for(let x=162;x<=228;x++) {
    const i=((194+y)*pixels.info.width+618+x)*pixels.info.channels;
    const color='#'+[0,1,2].map(c=>pixels.data[i+c].toString(16).padStart(2,'0')).join('');
    min=Math.min(min,contrast('#FFFFFF',color));
  }
  checks.push({name:'GOactualGradientTextRegion',ratio:Number(min.toFixed(2)),pass:min>=4.5});
  checks.push({name:'activeHeaderIconContrast',ratio:Number(contrast(T.iconActive,T.surface).toFixed(2)),pass:contrast(T.iconActive,T.surface)>=3});
  checks.push({name:'endLabelContrast',ratio:Number(contrast(T.iconActive,T.surface).toFixed(2)),pass:contrast(T.iconActive,T.surface)>=4.5});
  const observationSvg=boards.find(([name])=>name==='M008-v4-观察页两状态')[1];
  for(const [name,pattern,expected] of [
    ['circlePlayButtons',/data-play-button="circle"/g,4],
    ['largeRoundedRecords',/<rect x="0" y="0" width="358" height="166" rx="24"/g,4],
    ['largeRoundedPendingCards',/<rect x="16" y="492" width="358" height="96" rx="24"/g,2],
    ['removedObservationHeading',/>现场记录<\/text>/g,0],
    ['removedIdleHelper',/>逐条记录，松开结束<\/text>/g,0],
    ['compactHeaderCount',/data-header="compact"/g,2],
    ['sharedHistoryCapsules',/data-pill="history"/g,2],
    ['separateEndCapsules',/data-pill="end"/g,2],
    ['undoActions',/data-control="undo"/g,2],
    ['redoActions',/data-control="redo"/g,2],
    ['endActions',/data-control="end"/g,2],
    ['redoMirrored',/data-arrow="redo"[^>]*transform="translate\(32 0\) scale\(-1 1\)"/g,2],
    ['redoDisabled',/data-control="redo" aria-label="恢复记录" aria-disabled="true"/g,2],
    ['oldControlRowRemoved',/<rect x="(?:16|139|262)" y="104" width="112"/g,0],
  ]) {
    const count=(observationSvg.match(pattern)||[]).length;
    checks.push({name,count,expected,pass:count===expected});
  }
  const headerLayouts=[320,360,390].map(width=>headerMetrics(width));
  for(const m of headerLayouts) {
    const a=m.hitBoxes;
    checks.push({name:'headerFits'+m.width,pass:m.titleX+m.titleSize*4+8<=m.historyX&&a.every(b=>b.w>=48&&b.h>=48&&b.x>=16&&b.x+b.w<=m.width-16)&&a.every((b,i)=>!i||a[i-1].x+a[i-1].w<=b.x)});
  }
  if(exportPreview)for(const name of ['M008-v4-首页两状态.png','M008-v4-观察页两状态.png'])checks.push({name:'unchanged_'+name,pass:hash(fs.readFileSync(path.join(outputRoot,name)))===hash(read('v4-header-preview/'+name))});
  const exportSvg=boards.find(([name])=>name==='M008-v4-导出界面')[1];
  for(const [name,pattern,expected] of [
    ['largeExportCards',/<rect x="16" y="(?:332|508)" width="358" height="164" rx="24"/g,4],
    ['largeExportActionAndStatusAreas',/<rect x="(?:16|32)" y="(?:412|588|742)" width="(?:326|358)" height="56" rx="24"/g,6],
    ['largeExportPanels',/<rect x="0" y="224" width="390" height="620" rx="24"/g,2],
    ['closeCapsules',/<rect x="310" y="249" width="64" height="48" rx="24" fill="#FFFFFF" stroke="#E7EBE9" data-pill="close"/g,2],
    ['closeNamedActions',/data-control="close" aria-label="关闭导出面板" aria-disabled="false"/g,2],
    ['closeCenteredBlackLabels',/<text x="342" y="279" font-size="16" fill="#202421" font-weight="500" text-anchor="middle" >关闭<\/text>/g,2],
    ['oldCloseRemoved',/<rect x="322" y="249" width="48" height="48"/g,0],
  ]) {const count=(exportSvg.match(pattern)||[]).length;checks.push({name,count,expected,pass:count===expected});}
  const textContents=s=>[...s.matchAll(/<text\b[^>]*>([\s\S]*?)<\/text>/g)].map(m=>m[1]);
  if(exportPreview)checks.push({name:'exportAllTextUnchanged',pass:JSON.stringify(textContents(exportSvg))===JSON.stringify(textContents(read('v4-header-preview/M008-v4-导出界面.svg').toString()))});
  const actionFills=s=>[...s.matchAll(/<rect x="(?:16|32)" y="(?:412|588|742)" width="(?:326|358)" height="56" rx="\d+" fill="([^"]+)"/g)].map(m=>m[1]);
  checks.push({name:'exportStateColorsUnchanged',pass:JSON.stringify(actionFills(exportSvg))===JSON.stringify(actionFills(read('M008-v3-导出界面.svg').toString()))});
  checks.push({name:'closeMatchesEndSurface',pass:softPill(0,0,T.endWidth,'close').replace('data-pill="close"','data-pill="end"')===softPill(0,0,T.endWidth,'end')&&T.endWidth>=48&&T.height>=48});
  verifyFrozen();
  const report={kind:'static-design-only',layoutPreview,headerRevision:1,exportRevision:1,headerLayouts,logoRepairPending:layoutPreview,artifacts,checks,logo:{file:logoFile,width:metadata.width,height:metadata.height,hasAlpha:metadata.hasAlpha,isOpaque:stats.isOpaque,sha256:hash(logo)},frozenSources:frozen,originalSourceUnchanged:true,productImplemented:false};
  fs.writeFileSync(path.join(outputRoot,'M008-v4-static-checks.json'),JSON.stringify(report,null,2)+'\n');
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
  if(checks.some(x=>!x.pass))process.exitCode=1;
}
main().catch(e=>{process.stderr.write(e.stack+'\n');process.exitCode=1;});
