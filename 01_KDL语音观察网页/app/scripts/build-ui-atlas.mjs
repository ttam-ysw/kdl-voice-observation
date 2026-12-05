import {readFile,writeFile,mkdir,copyFile} from 'node:fs/promises';
import {resolve,basename} from 'node:path';
const source=resolve('evidence/ui-atlas-20261005'),out=resolve('../design/UI全界面批注册-20261005');
await mkdir(resolve(out,'原始截图'),{recursive:true});
const scenes=JSON.parse(await readFile(resolve(source,'screens.json'))),report=JSON.parse(await readFile(resolve(source,'capture-report.json')));
if(!report.pass)throw Error('Capture did not pass');
for(const s of scenes){s.images=await Promise.all(s.images.map(async name=>{const bytes=await readFile(resolve(source,name));await copyFile(resolve(source,name),resolve(out,'原始截图',basename(name)));return {name:basename(name),data:'data:image/png;base64,'+bytes.toString('base64')};}));}
const data={version:report.buildSha256,date:'2026-10-05',scenes};
const html=(await readFile('scripts/ui-atlas-template.html','utf8')).replace('__DATA__',JSON.stringify(data).replaceAll('<','\\u003c'));
await writeFile(resolve(out,'打开批注册.html'),html);
const index=scenes.map(({images,...rest})=>({...rest,images:images.map(i=>'原始截图/'+i.name)}));
await writeFile(resolve(out,'界面目录与关系.json'),JSON.stringify({date:data.date,buildSha256:report.buildSha256,scope:'当前手机新版完整应用结构与主要状态；辅助连接/配置/证书页单独列示。排除旧版冻结Demo、操作系统自带界面及重复数据组合。',scenes:index},null,2));
await writeFile(resolve(out,'使用说明.txt'),'KDL 界面批注册\n\n双击「打开批注册.html」，选择左侧界面，圈画、画框、画箭头，右侧填写意见。\n批注自动留在当前浏览器。完成后点击「保存带批注图册」，将下载的 HTML 发给 Codex；也可导出批注 JSON。\n\n左侧编号、上级来源、进入方式，以及「层级与确认关系」表说明各界面的关系。\n原始截图文件夹可直接导入其他设计软件；HTML 已内嵌全部截图，单独复制也能使用。\n\n截图来自当前正式界面组件，使用隔离虚构示例数据；不是UI重新设计，不会操作真实课堂或收费服务。\n系统键盘、iPhone麦克风权限、系统证书信任页由操作系统提供，不作为项目界面截图。\n同一界面的重复指标、记录、颜色、筛选组合不另算独立页面。\n');
console.log(JSON.stringify({out,scenes:scenes.length,images:scenes.reduce((n,s)=>n+s.images.length,0),htmlBytes:Buffer.byteLength(html)}));
