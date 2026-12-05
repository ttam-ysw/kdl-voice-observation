import type {TgmdAssessment} from '../../../contracts/tgmd-contracts.ts';
import {TGMD_SKILLS} from './domain.ts';
import {tgmdNormCharts,tgmdDevelopmentCharts,TGMD_COLORS,type TgmdChart} from './charts.ts';
import {tgmdReportNotices,tgmdReportStatus,tgmdDifferenceLabel} from './report-presentation.ts';
import {tgmdReportData,tgmdFormatScore,tgmdScoringTeachers,radarSvg,wrapText,svgImage} from './export.ts';

export const TGMD_A4={width:1600,height:2263,widthMm:210,heightMm:297} as const;
export interface TgmdA4Page {blob:Blob;section:string;page:number;total:number}
const margin=90,contentWidth=1420,bottom=2110,ink='#203246',muted='#617084';

/** Build whole A4 pages from semantic blocks; never slice a long screenshot. */
export async function createTgmdA4Pages(assessment:TgmdAssessment,studentId?:string|null,syncLabel=''):Promise<TgmdA4Page[]> {
 await document.fonts?.ready;
 const data=tgmdReportData(assessment,studentId),charts=tgmdNormCharts(data),development=tgmdDevelopmentCharts(data),notices=tgmdReportNotices(data),prepared=new Map<string,HTMLImageElement>();
 await Promise.all([...charts,...development].map(async item=>prepared.set(item.id,await svgImage(item.svg))));
 const radar=await svgImage(radarSvg(data.skills,850,850));
 const pages:{canvas:HTMLCanvasElement;section:string}[]=[],continuedInfo:string[]=[];let context:CanvasRenderingContext2D,section='',y=0;
 function text(value:string,x:number,top:number,size=27,color=ink,bold=false){context.font=`${bold?'bold ':''}${size}px Arial,Microsoft YaHei,sans-serif`;context.fillStyle=color;context.fillText(value,x,top);}
 function start(title:string){
  section=title;const canvas=document.createElement('canvas');canvas.width=TGMD_A4.width;canvas.height=TGMD_A4.height;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('当前浏览器不能生成A4报告');context=ctx;context.textBaseline='top';context.fillStyle='white';context.fillRect(0,0,canvas.width,canvas.height);
  [TGMD_COLORS.total,TGMD_COLORS.ball,TGMD_COLORS.locomotor].forEach((color,i)=>{context.fillStyle=color;context.fillRect(margin+i*contentWidth/3,48,contentWidth/3,8);});
  text('KDL · TGMD',margin,78,31,TGMD_COLORS.locomotor,true);text(title,margin,124,43,ink,true);
  text(data.n===null?'个人测评':'班级汇总',1370,87,25,muted);y=190;pages.push({canvas,section:title});
 }
 function ensure(height:number){if(y+height>bottom)start(section.replace(/（续）$/,'')+'（续）');}
 function paragraph(value:string,size=27,color=ink,bold=false,spacing=9){
  context.font=`${bold?'bold ':''}${size}px Arial,Microsoft YaHei,sans-serif`;const lines=wrapText(context,value,contentWidth),height=Math.ceil(size*1.42);
  for(const line of lines){ensure(height);text(line,margin,y,size,color,bold);y+=height;}y+=spacing;
 }
 function intro(value:string,size=27,color=ink,bold=false,maxLines=1){
  context.font=`${bold?'bold ':''}${size}px Arial,Microsoft YaHei,sans-serif`;const lines=wrapText(context,value,contentWidth);
  if(lines.length>maxLines){continuedInfo.push(value);lines.length=maxLines;lines[maxLines-1]=lines[maxLines-1]!.slice(0,-1)+'…';}
  for(const line of lines){text(line,margin,y,size,color,bold);y+=Math.ceil(size*1.42);}y+=9;
 }
 function heading(value:string){ensure(110);paragraph(value,31,ink,true,12);}
 function chartRow(items:TgmdChart[]){
  const width=680,layouts=items.map(item=>({item,image:prepared.get(item.id)!,height:item.height/item.width*width}));
  const height=Math.max(...layouts.map(r=>54+r.height))+26;ensure(height);
  layouts.forEach((r,i)=>{const x=items.length===1?460:margin+i*740;text(r.item.title,x,y,29,ink,true);context.drawImage(r.image,x,y+46,width,r.height);});y+=height;
 }
 function overviewCharts(){
  const standard=charts[0]!,dq=charts[1]!,standardWidth=760,radarWidth=640,dqWidth=980;
  const standardHeight=standard.height/standard.width*standardWidth,dqHeight=dq.height/dq.width*dqWidth;
  const topHeight=Math.max(standardHeight,radarWidth)+85;
  ensure(topHeight+dqHeight+120);
  text(standard.title,margin,y,37,ink,true);context.drawImage(prepared.get(standard.id)!,margin,y+58,standardWidth,standardHeight);
  text(data.n===null?'动作表现雷达图':`动作均分雷达图（n=${data.n}）`,870,y,31,ink,true);context.drawImage(radar,870,y+58,radarWidth,radarWidth);y+=topHeight;
  context.strokeStyle='#e2e8f0';context.lineWidth=2;context.beginPath();context.moveTo(margin,y);context.lineTo(margin+contentWidth,y);context.stroke();y+=24;
  text(dq.title,margin,y,37,ink,true);context.drawImage(prepared.get(dq.id)!,310,y+58,dqWidth,dqHeight);
  y+=dqHeight+95;
 }
 function rawDetails(){
  heading(data.n===null?'动作得分明细（得分 / 满分）':`动作均分明细（均分 / 满分 · n=${data.n}）`);
  for(let row=0;row<7;row++){ensure(47);for(let col=0;col<2;col++){if(col===0&&row===6)continue;const index=row+col*6,skill=TGMD_SKILLS[index];if(!skill)continue;const x=margin+col*740;context.fillStyle=row%2?'white':'#f3f6fa';context.fillRect(x,y,680,44);text(`${index+1}. ${skill.name}`,x+10,y+8,27);text(`${tgmdFormatScore(data.skills[index]??null)} / ${skill.max}`,x+530,y+8,27);}y+=47;}
  y+=14;paragraph(`原始分汇总：移动 ${tgmdFormatScore(data.locomotor)}/46 · 操控 ${tgmdFormatScore(data.ball)}/54 · 总计 ${tgmdFormatScore(data.total)}/100`,27,ink);
  if(data.classAnalysis)paragraph(`汇总有效人数分别为：移动n=${data.classAnalysis.stats.locomotor.n}、操控n=${data.classAnalysis.stats.ball.n}、总计n=${data.classAnalysis.stats.total.n}。`,24,muted);
 }
 function supplementary(){
  if(!development.length)return;
  ensure(450);heading('移动与操控对照');
  development.forEach((item,i)=>context.drawImage(prepared.get(item.id)!,margin+i*740,y,680,item.height/item.width*680));y+=development[0]!.height/development[0]!.width*680+18;
  const difference=tgmdDifferenceLabel(data);if(difference)paragraph(difference,30,ink,true);
 }
 function notes(){
  for(const [kind,title]of [['pending','待确认'],['unavailable','暂不可计算']] as const){
   const rows=notices.filter(row=>row.kind===kind);if(!rows.length)continue;
   heading(title);for(const row of rows){paragraph(`${row.label}：${row.message}`,27,kind==='pending'?'#9a5b16':ink);if(row.students.length)paragraph(row.students.join('、'),26);}
  }
  if(continuedInfo.length){heading('完整测评信息');for(const value of continuedInfo)paragraph(value,25,muted);}
  if(data.note.trim()){heading('教师备注');paragraph(data.note,28);}
 }
 start('发展水平与动作表现');
 intro(data.title,31,ink,true);intro(`${assessment.name} · ${assessment.date}`,27);intro(`${assessment.schoolName??''} ${assessment.className??''} · 评分教师：${tgmdScoringTeachers(assessment,studentId)}`,25,muted,false,2);intro(data.subtitle+' · '+tgmdReportStatus(data),25,muted,false,3);
 if(syncLabel)intro(syncLabel,24,muted);
 overviewCharts();
 if(data.classAnalysis){start('发展等级分布');chartRow(charts.slice(2,4));chartRow(charts.slice(4));start('动作明细');rawDetails();notes();}
 else{start('分项表现与动作明细');supplementary();chartRow(charts.slice(2));rawDetails();notes();}
 const result:TgmdA4Page[]=[];
 for(let i=0;i<pages.length;i++){
  const entry=pages[i]!;context=entry.canvas.getContext('2d')!;context.textBaseline='top';context.strokeStyle='#dce3ea';context.lineWidth=1;context.beginPath();context.moveTo(margin,2150);context.lineTo(1510,2150);context.stroke();
  text(`结果 v${assessment.version}`,margin,2171,21,muted);text(`第 ${i+1} / ${pages.length} 页 · A4`,1270,2171,22,muted);
  const blob=await new Promise<Blob>((resolve,reject)=>entry.canvas.toBlob(value=>value?resolve(value):reject(Error('A4图片生成失败，评分已保留')),'image/png'));
  result.push({blob,section:entry.section,page:i+1,total:pages.length});
 }
 return result;
}

/** PDF pages embed the exact paginated report rendering at about 194 dpi. */
export async function createTgmdA4Pdf(pages:readonly TgmdA4Page[]):Promise<Blob> {
 if(!pages.length)throw Error('请先生成分页报告');
 const encoder=new TextEncoder(),bytes=(s:string)=>encoder.encode(s),objects:Uint8Array[][]=[[],[bytes('<< /Type /Catalog /Pages 2 0 R >>')],[bytes(`<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_,i)=>`${3+i*3} 0 R`).join(' ')}] >>`)]];
 for(const [i,page]of pages.entries()){
  const url=URL.createObjectURL(page.blob),image=new Image();try{image.src=url;await image.decode();}finally{URL.revokeObjectURL(url);}
  const canvas=document.createElement('canvas');canvas.width=TGMD_A4.width;canvas.height=TGMD_A4.height;const context=canvas.getContext('2d');if(!context)throw Error('无法生成PDF');context.fillStyle='white';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0);
  const jpeg=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PDF页面生成失败')),'image/jpeg',.96)),imageBytes=new Uint8Array(await jpeg.arrayBuffer()),id=3+i*3;
  const commands=bytes('q\n595.27559 0 0 841.88976 0 0 cm\n/Report Do\nQ\n');
  objects[id]=[bytes(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595.27559 841.88976] /Resources << /XObject << /Report ${id+1} 0 R >> >> /Contents ${id+2} 0 R >>`)];
  objects[id+1]=[bytes(`<< /Type /XObject /Subtype /Image /Width ${TGMD_A4.width} /Height ${TGMD_A4.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${imageBytes.length} >>\nstream\n`),imageBytes,bytes('\nendstream')];
  objects[id+2]=[bytes(`<< /Length ${commands.length} >>\nstream\n`),commands,bytes('endstream')];
 }
 const parts:Uint8Array[]=[bytes('%PDF-1.4\n%KDL TGMD A4\n')],offsets=[0];let offset=parts[0]!.byteLength;
 for(let id=1;id<objects.length;id++){offsets[id]=offset;const part=[bytes(`${id} 0 obj\n`),...objects[id]!,bytes('\nendobj\n')];parts.push(...part);offset+=part.reduce((sum,p)=>sum+p.byteLength,0);}
 parts.push(bytes(`xref\n0 ${objects.length}\n0000000000 65535 f \n${offsets.slice(1).map(n=>String(n).padStart(10,'0')+' 00000 n \n').join('')}trailer\n<< /Size ${objects.length} /Root 1 0 R >>\nstartxref\n${offset}\n%%EOF\n`));
 return new Blob(parts.map(p=>p.slice().buffer),{type:'application/pdf'});
}
