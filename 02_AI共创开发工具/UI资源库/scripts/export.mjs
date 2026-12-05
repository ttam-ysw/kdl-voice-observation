import { mkdir, access, copyFile, readFile, writeFile } from 'node:fs/promises';
import { resolve, dirname } from 'node:path';
import { createHash } from 'node:crypto';
import { libraryRoot, styles } from './catalog.mjs';
const option=process.argv.find(arg=>arg.startsWith('--out='))?.slice(6);
if(!option)throw Error('用法: node scripts/export.mjs --out=新的目标目录（禁止覆盖）');
const target=resolve(option);
try{await access(target);throw Error('目标已存在，拒绝覆盖: '+target);}catch(error){if(error.code!=='ENOENT')throw error;}
const baseline=JSON.parse(await readFile(resolve(libraryRoot,'来源清单.json'),'utf8'));
for(const file of baseline.files){
  const bytes=await readFile(resolve(libraryRoot,file.path));
  if(createHash('sha256').update(bytes).digest('hex')!==file.sha256)throw Error('原快照被修改: '+file.path);
}
await mkdir(dirname(target),{recursive:true});await mkdir(target);
for(const file of baseline.files){const destination=resolve(target,file.name);await mkdir(dirname(destination),{recursive:true});await copyFile(resolve(libraryRoot,file.path),destination);}
await writeFile(resolve(target,'ui.css'),styles.map(name=>`@import url('./${name}');`).join('\n')+'\n',{flag:'wx'});
await copyFile(resolve(libraryRoot,'来源清单.json'),resolve(target,'来源清单.json'));
await writeFile(resolve(target,'README.md'),'# 智能观察 M025 UI 导出\n\n原文件已恢复同级相对依赖。加载 ui.css 并保留 m021-workspace/m021-dialog 作用域。无业务入口；controller/adapter 需单独实现。KDL 品牌使用不自动授权。来源清单中的 path 是原资源库归档路径，name 是本导出目录中的相对路径。\n',{flag:'wx'});
console.log(`已导出 ${baseline.files.length} 个原文件到 ${target}`);
