import type { TgmdStudent, TgmdSex } from '../../../contracts/tgmd-contracts.ts';
import { validDate } from './domain.ts';
import { readTgmdZip } from './archive.ts';
export interface TgmdImportSheet { name:string; rows:string[][] }
export interface TgmdImportWorkbook { sheets:TgmdImportSheet[]; warnings:string[] }
export type TgmdImportField='name'|'number'|'className'|'schoolName'|'sex'|'birthDate'|'id'|'dominantHand'|'dominantFoot';
export type TgmdImportMapping=Partial<Record<TgmdImportField,number>>;
export interface TgmdImportDefaults { schoolName:string; className:string; dataStartRow?:number; sexCodes?:'labels'|'1-male'|'1-female'; dateNumbers?:'reject'|'excel-1900'|'excel-1904' }
export interface TgmdImportIssue {row:number;field:TgmdImportField;message:string;severity:'error'|'warning'}
export interface TgmdImportClass {schoolName:string;className:string;students:TgmdStudent[]}
export interface TgmdImportPreview {classes:TgmdImportClass[];issues:TgmdImportIssue[];valid:boolean;rowCount:number}
const MAX_ROWS=5000,MAX_COLUMNS=256,MAX_CELL=2000;
export function parseTgmdCsv(text:string):string[][] {
 if(text.length>8*1024*1024)throw Error('名单文本超过8MB');text=text.replace(/^\uFEFF/,'');
 const firstLine=text.split(/\r?\n/,1)[0]??'',counts=new Map([['\t',0],[',',0],[';',0]]);let inHeaderQuote=false;for(let i=0;i<firstLine.length;i++){const character=firstLine[i]!;if(character==='"'){if(inHeaderQuote&&firstLine[i+1]==='"')i++;else inHeaderQuote=!inHeaderQuote;}else if(!inHeaderQuote&&counts.has(character))counts.set(character,counts.get(character)!+1);}const delimiter=[...counts].sort((a,b)=>b[1]-a[1])[0]![0];
 const rows:string[][]=[];let row:string[]=[],cell='',quoted=false,afterQuote=false;
 const addCell=()=>{if(cell.length>MAX_CELL||row.length>=MAX_COLUMNS)throw Error('名单单元格或列数过多');row.push(cell);cell='';afterQuote=false;};
 const addRow=()=>{addCell();if(row.some(value=>value.trim()))rows.push(row);row=[];if(rows.length>MAX_ROWS)throw Error('一次最多导入5000行，请分批导入');};
 for(let i=0;i<text.length;i++){const ch=text[i]!;
  if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++;}else{quoted=false;afterQuote=true;}}else cell+=ch;}
  else if(ch==='"'&&!cell&&!afterQuote)quoted=true;
  else if(ch==='"')throw Error('名单引号位置无效，请核对CSV格式');
  else if(ch===delimiter)addCell();
  else if(ch==='\r'||ch==='\n'){if(ch==='\r'&&text[i+1]==='\n')i++;addRow();}
  else if(afterQuote){if(ch!==' '&&ch!=='\t')throw Error('名单引号结束后出现多余字符');}
  else cell+=ch;
  if(cell.length>MAX_CELL)throw Error('名单单元格文字过长');
 }
 if(quoted)throw Error('名单引号没有结束，请核对CSV格式');if(cell||row.length||afterQuote)addRow();return rows;
}
function parseXml(bytes:Uint8Array|undefined,label:string):Document {if(!bytes)throw Error(`${label}缺失`);const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);if(/<!DOCTYPE|<!ENTITY/i.test(text))throw Error('不允许Excel包含外部实体');const document=new DOMParser().parseFromString(text,'application/xml');if(document.getElementsByTagName('parsererror').length)throw Error(`${label}格式无法读取`);return document;}
function children(node:Document|Element,name:string):Element[] {return Array.from(node.getElementsByTagNameNS('*',name));}
function textOf(node:Element,name:string):string {return children(node,name).map(value=>value.textContent??'').join('');}
function normalizePart(base:string,target:string):string {if(!target||target.includes('\\')||/^[a-z]+:/i.test(target)||target.startsWith('//'))throw Error('Excel不允许外部工作表');const segments=(target.startsWith('/')?target.slice(1):base+'/'+target).split('/'),result:string[]=[];for(const segment of segments){if(segment==='..'){if(!result.length)throw Error('Excel工作表路径无效');result.pop();}else if(segment&&segment!=='.')result.push(segment);}return result.join('/');}
function excelDate(value:number,date1904:boolean):string {if(!Number.isFinite(value)||value<0||value>100000)return '';const days=Math.floor(value);if(!date1904&&days===60)return '';return new Date((date1904?Date.UTC(1904,0,1):Date.UTC(1899,11,30))+(days+(!date1904&&days<60?1:0))*86400000).toISOString().slice(0,10);}
function dateNumberFormat(format:string):boolean {const clean=format.replace(/"[^"]*"|\\.|\[[^\]]*\]/g,'');return /[yd]/i.test(clean);}
export async function readTgmdImport(file:File):Promise<TgmdImportWorkbook> {
 if(file.size>12*1024*1024)throw Error('文件超过12MB，请分批导入');
 const bytes=new Uint8Array(await file.arrayBuffer());
 if(/\.csv$|\.tsv$|\.txt$/i.test(file.name)){let text:string;try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}catch{try{text=new TextDecoder('gb18030',{fatal:true}).decode(bytes);}catch{throw Error('CSV文字编码无法识别，请另存为UTF-8 CSV');}}return {sheets:[{name:file.name,rows:parseTgmdCsv(text)}],warnings:[]};}
 if(!/\.xlsx$/i.test(file.name))throw Error('请选择.xlsx、CSV或TSV名单；旧版.xls请另存为.xlsx');
 const files=await readTgmdZip(bytes),workbook=parseXml(files.get('xl/workbook.xml'),'工作簿'),relations=parseXml(files.get('xl/_rels/workbook.xml.rels'),'工作表目录');
 const relMap=new Map(children(relations,'Relationship').filter(r=>r.getAttribute('TargetMode')!=='External').map(r=>[r.getAttribute('Id'),normalizePart('xl',r.getAttribute('Target')??'')]));
 const shared=files.has('xl/sharedStrings.xml')?children(parseXml(files.get('xl/sharedStrings.xml'),'共享文字'),'si').map(si=>textOf(si,'t')):[];
 const styles=files.has('xl/styles.xml')?parseXml(files.get('xl/styles.xml'),'单元格样式'):null;
 const custom=new Map(styles?children(styles,'numFmt').map(f=>[Number(f.getAttribute('numFmtId')),f.getAttribute('formatCode')??'']):[]);
 const xfs=styles?children(styles,'cellXfs')[0]:undefined,formats=xfs?Array.from(xfs.children).map(xf=>Number(xf.getAttribute('numFmtId'))):[];
 const date1904=children(workbook,'workbookPr')[0]?.getAttribute('date1904')==='1',warnings:string[]=[],sheets:TgmdImportSheet[]=[];
 let totalRows=0;
 for(const sheet of children(workbook,'sheet')){
  if(sheets.length>=40)throw Error('工作表超过40张，请拆分名单');
  const id=sheet.getAttributeNS('http://schemas.openxmlformats.org/officeDocument/2006/relationships','id')??sheet.getAttribute('r:id'),path=relMap.get(id),doc=parseXml(path?files.get(path):undefined,'工作表'),rows:string[][]=[];
  for(const sourceRow of children(doc,'row')){
   const index=Number(sourceRow.getAttribute('r'));if(index>MAX_ROWS+1||++totalRows>MAX_ROWS+40)throw Error('一次最多导入5000行，请分批导入');
   const row:string[]=[];
   for(const cell of Array.from(sourceRow.children).filter(c=>c.localName==='c')){
    const ref=cell.getAttribute('r')??'',letters=ref.match(/^([A-Z]+)/)?.[1];if(!letters)throw Error('Excel评分单元格位置无效');let column=0;for(const letter of letters)column=column*26+letter.charCodeAt(0)-64;column--;
    if(column>=MAX_COLUMNS)throw Error('名单最多256列');
    const type=cell.getAttribute('t'),value=textOf(cell,'v'),format=formats[Number(cell.getAttribute('s')??0)]??0;let result='';
    if(type==='s')result=shared[Number(value)]??'';else if(type==='inlineStr')result=textOf(cell,'t');else if(type==='b')result=value==='1'?'TRUE':'FALSE';else if(type==='e')result='[单元格错误]';else result=value;
    if(type!=='s'&&type!=='inlineStr'&&value!==''&&Number.isFinite(Number(value))){const pattern=custom.get(format)??'';if(format>=14&&format<=22||dateNumberFormat(pattern))result=excelDate(Number(value),date1904)||value;else if(/^0+$/.test(pattern)&&Number.isInteger(Number(value)))result=String(Number(value)).padStart(pattern.length,'0');}
    if(children(cell,'f').length&&!warnings.includes('工作簿含公式，仅使用文件中已保存的值；不会执行公式或外部链接。'))warnings.push('工作簿含公式，仅使用文件中已保存的值；不会执行公式或外部链接。');
    if(result.length>MAX_CELL)throw Error('名单单元格文字过长');while(row.length<column)row.push('');row[column]=result;
   }
   if(row.some(cell=>cell.trim()))rows.push(row);
  }
  sheets.push({name:sheet.getAttribute('name')??`工作表${sheets.length+1}`,rows});
 }
 if(!sheets.length)throw Error('Excel没有可读取的工作表');return {sheets,warnings};
}
export function suggestTgmdMapping(headers:readonly string[]):TgmdImportMapping {const aliases:Record<TgmdImportField,string[]>={name:['姓名','学生姓名','受试者姓名','name'],number:['编号','学号','学生编号','number'],className:['班级','班级名称','classname'],schoolName:['学校','学校名称','schoolname'],sex:['性别','sex','gender'],birthDate:['出生日期','生日','birthdate'],id:['学生ID','学生id','id'],dominantHand:['惯用手','dominanthand'],dominantFoot:['惯用脚','dominantfoot']};const mapping:TgmdImportMapping={};for(const [field,values] of Object.entries(aliases)){const index=headers.findIndex(header=>values.some(value=>value.toLowerCase()===header.trim().toLowerCase()));if(index>=0)mapping[field as TgmdImportField]=index;}return mapping;}
export function previewTgmdImport(rows:readonly string[][],mapping:TgmdImportMapping,defaults:TgmdImportDefaults):TgmdImportPreview {
 const issues:TgmdImportIssue[]=[],classes:TgmdImportClass[]=[],groups=new Map<string,TgmdImportClass>();let rowCount=0;
 const issue=(row:number,field:TgmdImportField,message:string,severity:'error'|'warning'='error')=>issues.push({row,field,message,severity});
 if(mapping.name===undefined)issue(1,'name','请选择姓名列');
 for(let index=defaults.dataStartRow??1;index<rows.length;index++){
  const row=rows[index]!;if(!row.some(value=>value.trim()))continue;rowCount++;
  const get=(field:TgmdImportField)=>{const column=mapping[field];return column===undefined?'':String(row[column]??'').trim();};
  const name=get('name'),schoolName=get('schoolName')||defaults.schoolName.trim(),className=get('className')||defaults.className.trim(),key=JSON.stringify([schoolName,className]);
  if(!name)issue(index+1,'name','姓名不能为空');if(name.length>80)issue(index+1,'name','姓名超过80字');if(!className)issue(index+1,'className','班级不能为空');if(className.length>100||schoolName.length>100)issue(index+1,'className','学校或班级名称超过100字');
  let group=groups.get(key);if(!group){group={schoolName,className,students:[]};groups.set(key,group);classes.push(group);}
  let number=get('number');if(!number){let ordinal=group.students.length+1;while(group.students.some(s=>s.number===String(ordinal)))ordinal++;number=String(ordinal);issue(index+1,'number',`未填编号，预览分配为${number}，请确认`,'warning');}
  if(number.length>40)issue(index+1,'number','编号超过40字');if(group.students.some(s=>s.number===number))issue(index+1,'number',`同班编号${number}重复，请修改后导入`);
  if(group.students.some(s=>s.name===name))issue(index+1,'name','同班存在同名学生，将保留为不同学生，请核对编号','warning');
  const rawSex=get('sex').toLowerCase();let sex:TgmdSex='unknown';if(['男','male','m'].includes(rawSex))sex='male';else if(['女','female','f'].includes(rawSex))sex='female';else if(rawSex==='1'||rawSex==='2'){if(defaults.sexCodes==='1-male')sex=rawSex==='1'?'male':'female';else if(defaults.sexCodes==='1-female')sex=rawSex==='1'?'female':'male';else issue(index+1,'sex','性别为数字编码，请先选择1／2的对应方式');}else if(rawSex&&!['未知','unknown','未填'].includes(rawSex))issue(index+1,'sex','性别无法识别，请使用男／女或选择数字编码规则');
  const rawBirth=get('birthDate');let birthDate=rawBirth.replace(/^(\d{4})[年/.\-](\d{1,2})[月/.\-](\d{1,2})日?$/u,(_,y:string,m:string,d:string)=>`${y}-${m.padStart(2,'0')}-${d.padStart(2,'0')}`);
  if(/^\d+(?:\.\d+)?$/.test(rawBirth)&&defaults.dateNumbers&&defaults.dateNumbers!=='reject'){birthDate=excelDate(Number(rawBirth),defaults.dateNumbers==='excel-1904');issue(index+1,'birthDate',`按${defaults.dateNumbers==='excel-1904'?'1904':'1900'}日期制转换为${birthDate||'无效日期'}，请核对`,'warning');}
  if(birthDate&&!validDate(birthDate))issue(index+1,'birthDate','生日必须是含年份的有效日期，如2016-08-01；不自动猜测年份');
  const sourceId=get('id');if(sourceId&&group.students.some(s=>s.id===sourceId))issue(index+1,'id','同班学生标识重复');
  group.students.push({id:sourceId||'',name,number,sex,birthDate,dominantHand:get('dominantHand'),dominantFoot:get('dominantFoot')});
 }
 if(!rowCount)issue(1,'name','没有可导入的学生');return {classes,issues,valid:rowCount>0&&!issues.some(value=>value.severity==='error'),rowCount};
}
