/* Static design supplement only. No product UI, downloads, audio, or workflow mutations. */
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const sharp = require('C:/Users/30878/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/node_modules/sharp');
const root = __dirname;
const hash = data => crypto.createHash('sha256').update(data).digest('hex');
const read = name => fs.readFileSync(path.join(root, name));
const protectedFiles = {
  'KDL-DESIGN-v2.md': '1a312659252fee75950bf9ae669e44c84d0f7582b395967ccfaa4dac596020d1',
  'KDL-DESIGN-v3.md': '813eae254daeb81a599a8afe4666d6ccf772284a4e99a819917f418cceb48500',
  'M008-界面设计方案-v2.md': '76e1935e387b1e595d1a3e20a991c30996353386eb8288b13c27fa8df60b233f',
  'M008-界面设计方案-v3.md': '140486d6218d3f8bc5d6b743a19486aa918abf84962fcc37bc2d0a9005812256',
  'M008-v3-主要界面.png': 'cb11fb166bd0cbaafc752e26f6de9fbed1e08d92400c258cee3e8572d2714c19',
  'M008-v3-录音按钮两状态.png': '1178b989207362bc9039d995e1a2e4e1eac971cda4f4b9a5c172ed81f5373e58',
  'M008-v3-录音控件放大.png': '94c1a094f6543c60f7b648844906739b66cc8532b694e6a38073ad40dab13398',
  'source/R004-KDL团队Logo-透明背景.png': '225e09df683ae42b6065b7171125ab48dce2f756c4b81a4956ef52efa4a7c095',
};
function verifyProtected() {
  for (const [file, expected] of Object.entries(protectedFiles)) {
    if (hash(read(file)) !== expected) throw Error(`Protected design changed: ${file}`);
  }
}
verifyProtected();
const C = JSON.parse(read('KDL-DESIGN-v2.md').toString().match(/<!-- color-tokens -->\s*```json\s*([\s\S]*?)```/)[1]);
const logo = read('source/R004-KDL团队Logo-透明背景.png').toString('base64');
const escape = s => String(s).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const rect = (x,y,w,h,fill,r=0,stroke='none') => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}"/>`;
const text = (x,y,s,size=16,color=C.text,weight=400,anchor='start') => `<text x="${x}" y="${y}" font-size="${size}" fill="${color}" font-weight="${weight}" text-anchor="${anchor}">${escape(s)}</text>`;
const button = (x,y,w,h,label,enabled=true) => rect(x,y,w,h,enabled?C.primary:C.disabledBg,8)+text(x+w/2,y+h/2+6,label,18,enabled?C.surface:C.disabledText,600,'middle');
const tag = (x,y,label) => rect(x,y,92,26,C.primarySoft,6)+text(x+46,y+18,label,14,C.primary,400,'middle');
function screen(x, ledgerDelivered, id) {
  const body = rect(0,0,390,844,C.canvas,24)+
    `<image x="16" y="24" width="72" height="32" href="data:image/png;base64,${logo}"/>`+
    text(110,47,'智能观察',20,C.text,600)+text(16,85,'demo · 蓝3 · 本次观察',14,C.textSecondary)+
    text(195,156,'观察已结束',24,C.text,600,'middle')+
    text(195,190,'2 条记录已入账 · 待处理 0 条',16,C.textSecondary,400,'middle')+
    rect(0,224,390,620,C.surface,16,C.border)+rect(171,235,48,4,C.borderStrong,2)+
    text(24,280,'导出本次观察',20,C.text,600)+rect(322,249,48,48,C.surfaceMuted,8)+text(346,280,'关闭',14,C.textSecondary,400,'middle')+
    text(24,314,'账本与原音分两步导出',16,C.textSecondary)+
    rect(16,332,358,164,ledgerDelivered?C.canvas:C.surface,12,C.border)+
    tag(32,348,'① 账本')+text(32,396,'TXT + JSON · 一个 ZIP 包',16)+
    (ledgerDelivered
      ? rect(32,412,326,56,C.successSoft,8)+text(195,447,'✓ 账本已交给下载',17,C.success,600,'middle')
      : button(32,412,326,56,'导出账本 ZIP'))+
    rect(16,508,358,164,C.surface,12,C.border)+tag(32,524,'② 音频')+
    text(32,572,'原始音频 + 音频索引 · 一个 ZIP 包',16)+
    button(32,588,326,56,'导出原音 ZIP',ledgerDelivered)+
    text(24,700,ledgerDelivered?'第一步已交付，现在导出原音包。':'请先导出账本，再导出原音包。',14,C.textSecondary)+
    text(24,724,'下载交付后，仍需你打开两份文件检查。',14,C.textSecondary)+
    button(16,742,358,56,'确认两份文件可打开',false)+
    text(195,824,ledgerDelivered?'原音尚未交付，暂不能确认':'两步尚未完成，暂不能确认',14,C.textSecondary,400,'middle');
  return `<g transform="translate(${x} 194)"><defs><clipPath id="${id}">${rect(0,0,390,844,C.surface,24)}</clipPath></defs><g clip-path="url(#${id})">${body}</g>${rect(0,0,390,844,'none',24,C.borderStrong)}</g>`;
}
function board() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1120" height="1136" viewBox="0 0 1120 1136"><style>text{font-family:"Microsoft YaHei","Segoe UI",sans-serif;font-variant-numeric:tabular-nums}</style>`+
    rect(0,0,1120,1136,'#EDEFEA')+
    text(48,54,'KDL / 导出界面设计',14,C.primary,600)+text(1072,54,'M008 / v3 补图 / 03',14,C.textSecondary,400,'end')+
    text(48,96,'观察结束后，分两步带走原始记录',32,C.text,700)+
    text(48,128,'沿用 V2 导出样式与规则；V3 成功结束后自动进入，不自动下载。',16,C.textSecondary)+
    text(112,174,'01  刚进入 · 先导出账本',16,C.text,600)+
    text(618,174,'02  账本已交付 · 再导出原音',16,C.text,600)+
    screen(112,false,'exportInitial')+screen(618,true,'exportAudio')+
    text(112,1067,'两份都交付后，用户检查并确认可打开；从确认起计 7 天提醒，到期不自动删除。',15,C.textSecondary)+
    text(112,1094,'关闭返回已结束课堂，不恢复录音；可点“继续导出”返回。音频失败只重试第二步。',15,C.textSecondary)+
    text(112,1121,'静态补充设计图｜虚构记录和导出状态，未实现网页、下载、录音或存储。',14,C.textSecondary)+'</svg>';
}
const lum = hex => {
  const a = hex.slice(1).match(/../g).map(x=>parseInt(x,16)/255).map(v=>v<=.04045?v/12.92:((v+.055)/1.055)**2.4);
  return a[0]*.2126+a[1]*.7152+a[2]*.0722;
};
const contrast = (a,b) => {const v=[lum(a),lum(b)].sort((a,b)=>a-b);return (v[1]+.05)/(v[0]+.05);};
async function main() {
  const name='M008-v3-导出界面';
  const content=board();
  if (/href="https?:/i.test(content)) throw Error('External image dependency');
  fs.writeFileSync(path.join(root,name+'.svg'),content);
  await sharp(Buffer.from(content)).png().toFile(path.join(root,name+'.png'));
  const metadata=await sharp(path.join(root,name+'.png')).metadata();
  const pairs=[['text','surface'],['textSecondary','surface'],['textSecondary','canvas'],['surface','primary'],['primary','primarySoft'],['success','successSoft'],['disabledText','disabledBg']];
  const contrastChecks=pairs.map(([fg,bg])=>({fg,bg,ratio:Number(contrast(C[fg],C[bg]).toFixed(2)),pass:contrast(C[fg],C[bg])>=4.5}));
  const report={kind:'static-export-design-supplement',width:metadata.width,height:metadata.height,artifacts:['svg','png'].map(ext=>({file:name+'.'+ext,sha256:hash(read(name+'.'+ext))})),contrastChecks,protectedFiles,productImplemented:false,workflowRegistration:'not-registered-pending-v3-unchanged'};
  verifyProtected();
  fs.writeFileSync(path.join(root,'M008-v3-导出补图检查.json'),JSON.stringify(report,null,2)+'\n');
  process.stdout.write(JSON.stringify(report,null,2)+'\n');
  if(contrastChecks.some(c=>!c.pass)) process.exitCode=1;
}
main().catch(e=>{process.stderr.write(e.stack+'\n');process.exitCode=1;});
