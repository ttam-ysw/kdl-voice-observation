import {readFile,writeFile,mkdir,access,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,relative,dirname,posix} from 'node:path';
import {fileURLToPath} from 'node:url';

const libraryRoot=fileURLToPath(new URL('../',import.meta.url)),repoRoot=resolve(libraryRoot,'../..');
const version='M027-手机卡牌-v1',metadata=resolve(libraryRoot,'基准',version);
const sourceFolder='01_KDL语音观察网页/design/M027/figma-mobile-r1',frontendFolder='01_KDL语音观察网页/app/frontend';
const hash=bytes=>createHash('sha256').update(bytes).digest('hex');
try{await access(metadata);throw Error('该版本已存在；升级必须使用独立版本，禁止覆盖。');}catch(e){if(e.code!=='ENOENT')throw e;}
const names=new Set(['index.html','prototype.css','prototype.js','slider-preview.html','slider-preview.css','slider-preview.js','original-recorder.html','original-recorder.css','original-recorder.js']);
const files=[];
for(const name of names){
  if(name.startsWith('../')||name.includes('\\')||posix.isAbsolute(name))throw Error('非法依赖 '+name);
  const source=(name.startsWith('_source/')?frontendFolder+'/'+name.slice(8):sourceFolder+'/'+name);
  const sourcePath=await realpath(resolve(repoRoot,source));
  if(relative(repoRoot,sourcePath).startsWith('..'))throw Error('源文件超出项目 '+name);
  const original=await readFile(sourcePath),sourceSha256=hash(original);
  let bytes=original,adjustment=null;
  if(/\.(html|css|js)$/.test(name)){
    const code=original.toString('utf8');
    const refs=[...code.matchAll(/(?:from\s*|import\s*|import\(\s*|new URL\(\s*)['"]([^'"]+)['"]/g),...code.matchAll(/(?:src|href)=["']([^"']+)["']/g),...code.matchAll(/url\(\s*['"]?([^'"\s)]+)['"]?\s*\)/g)];
    for(const match of refs){const ref=match[1].split(/[?#]/)[0];if(ref.startsWith('/_source/'))names.add(ref.slice(1));else if(ref.startsWith('.'))names.add(posix.normalize(posix.join(posix.dirname(name),ref)));}
    if(code.includes('/_source/')){bytes=Buffer.from(code.replaceAll('/_source/','./_source/'));adjustment='仅将根路径 /_source/ 改为 ./_source/，便于按原目录导出运行；布局、数据、动效参数未改变。';}
  }
  const mock=name==='original-recorder.js'||name==='_source/m021-mock.js';
  const staticModule=/^_source\/(components|brand-asset|m021-workspace|m021-dialog|compact-dialog)\.js$/.test(name);
  const category=/\.(css|html|png|svg)$/.test(name)||staticModule?'静态UI':'动态效果';
  const path=mock?`preview/${version}/adapters/${name}`:`${category}/智能观察/${version}/${name}`;
  files.push({name,path,category,role:mock?'fictional-preview-adapter':'ui-resource',source,sourceSha256,sha256:hash(bytes),bytes:bytes.length,adjustment,content:bytes});
}
// Review all paths and source bytes before creating the immutable version.
for(const file of files){try{await access(resolve(libraryRoot,file.path));throw Error('拒绝覆盖 '+file.path);}catch(e){if(e.code!=='ENOENT')throw e;}}
const buildSha256=hash(JSON.stringify(files.map(({name,sha256})=>({name,sha256})).sort((a,b)=>a.name.localeCompare(b.name))));
const publicFiles=files.map(({content,...file})=>file);
const manifest={schema:'kdl-ui-library/v1',title:'智能观察 · 手机卡牌 UI v1',version,baseline:'User-selected mobile UI reference',capturedAt:new Date().toISOString(),buildSha256,sourceRoot:sourceFolder,sourceWorkflowRevision:791,categories:['静态UI','动态效果'],authorization:{kind:'explicit-user-request',userMessage:'把这个添加进UI资源库，作为新的UI基准',scope:'手机界面及交互动效基准；不代表完整产品目标验收或线上发布。'},files:publicFiles};
const resources=[
 {id:'kdl-m027-mobile-v1-preview',category:'static',title:'手机卡牌 UI v1 · 当前基准',summary:'完整可点击手机界面：创建、跨课切换、选牌、观察、回看、复核；虚构内存适配器，需独立接入真实业务。',tags:['当前基准','手机','工作台','卡牌','完整预览'],files:[...names],dependencies:[],brand:'KDL'},
 {id:'kdl-m027-mobile-v1-foundation',category:'static',title:'手机三色外观与布局',summary:'原KDL品牌与绿蓝红卡片、固定扇形叠放、留白浮层及手机布局。',tags:['配色','布局','Logo','卡片','静态UI'],files:['prototype.css','_source/assets/kdl-logo-hd.png'],dependencies:[],brand:'KDL'},
 {id:'kdl-m027-mobile-v1-workbench',category:'static',title:'课堂工作台与候选管理',summary:'新建只播放候选牌，切课只更新变化内容；上限10人、每组5人、删除保留历史。原稿为页面级脚本，需配套DOM。',tags:['课堂','候选','删除','选择','工作台'],files:['index.html','prototype.js','prototype.css'],dependencies:['kdl-m027-mobile-v1-preview'],brand:'KDL'},
 {id:'kdl-m027-mobile-v1-fan-motion',category:'motion',title:'扇形发牌与逐张180度翻牌',summary:'竖直从右发牌560ms/70ms；逐张抽起翻面600ms/85ms；固定卡位和层叠，使用工作台配套DOM。',tags:['卡牌','扇形','翻转','入场','180度','动态效果'],files:['prototype.js'],dependencies:['kdl-m027-mobile-v1-preview'],brand:'KDL'},
 {id:'kdl-m027-mobile-v1-review-motion',category:'motion',title:'回看卡连续翻面与浮层',summary:'展开和180度翻面同步，开合约739/417ms；三个点复用原阻尼展开和回收，四周留白。',tags:['回看','浮层','翻面','三个点','弹窗','动态效果'],files:['prototype.js'],dependencies:['kdl-m027-mobile-v1-preview'],brand:'KDL'},
 {id:'kdl-m027-mobile-v1-slider',category:'motion',title:'三色渐变滑块与刻度轻跳',summary:'按住弹簧放大，拖动红蓝绿渐变，逐刻度跳动并防抖；业务值仍为反/中/正，配套独立页面。',tags:['滑块','渐变','刻度','弹簧','判断','动态效果'],files:['slider-preview.html','slider-preview.css','slider-preview.js'],dependencies:[]},
 {id:'kdl-m027-mobile-v1-recorder',category:'motion',title:'原版按住说话颜料链',summary:'冻结当前原版录音外观、挤压、喷射、融合成卡和回填；mock适配层单独存放，不采音、不调用业务。',tags:['原版','按住说话','颜料','录音','动态效果'],files:['original-recorder.html','original-recorder.css','original-recorder.js',...files.filter(f=>f.name.startsWith('_source/')&&f.name.endsWith('.css')).map(f=>f.name)],dependencies:[],brand:'KDL'}
];
const index={schema:'co-creation-ui-index/v1',title:manifest.title,buildSha256,styles:[],brandFiles:['_source/assets/kdl-logo-hd.png','_source/brand-asset.js'],entry:'index.html',notes:'入口HTML分别保留样式加载顺序；ui.css为空是为了防止跨页面CSS全局混用。',resources};
for(const file of files){await mkdir(dirname(resolve(libraryRoot,file.path)),{recursive:true});await writeFile(resolve(libraryRoot,file.path),file.content,{flag:'wx'});}
await mkdir(metadata,{recursive:true});
await writeFile(resolve(metadata,'来源清单.json'),JSON.stringify(manifest,null,2)+'\n',{flag:'wx'});
await writeFile(resolve(metadata,'资源索引.json'),JSON.stringify(index,null,2)+'\n',{flag:'wx'});
console.log(JSON.stringify({version,files:files.length,resources:resources.length,buildSha256,adapted:files.filter(f=>f.adjustment).map(f=>f.name)},null,2));
