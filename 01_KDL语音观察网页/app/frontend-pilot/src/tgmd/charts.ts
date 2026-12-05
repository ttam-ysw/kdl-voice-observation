import type {TgmdReportData} from './export.ts';
import {xmlText} from './archive.ts';

/** KDL colors denote subtests, never a diagnostic traffic light. */
export const TGMD_COLORS={locomotor:'#248641',ball:'#155eef',total:'#c93430'} as const;
export interface TgmdChart {id:string;title:string;description:string;svg:string;width:number;height:number}
const W=600,ink='#203246',muted='#617084';
const fmt=(v:number)=>Number.isInteger(v)?String(v):v.toFixed(1);
const tx=(s:string,x:number,y:number,size=24,color=ink,anchor='start')=>`<text x="${x}" y="${y}" font-size="${size}" fill="${color}" text-anchor="${anchor}" font-family="Arial,Microsoft YaHei,sans-serif">${xmlText(s)}</text>`;
const line=(x1:number,y1:number,x2:number,y2:number,color=muted,dash='')=>`<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="2"${dash?` stroke-dasharray="${dash}"`:''}/>`;
function chart(id:string,title:string,description:string,height:number,body:string):TgmdChart {
 return {id,title,description,width:W,height,svg:`<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${height}" viewBox="0 0 ${W} ${height}" role="img" aria-label="${xmlText(title+'；'+description)}"><rect width="100%" height="100%" fill="white"/>${body}</svg>`};
}
const numberOrPending=(v:number|null)=>v===null?'暂不可计算':fmt(v);
function standardChart(data:TgmdReportData):TgmdChart {
 const group=data.classAnalysis,person=data.analysis;
 const rows=[
  {label:'移动标准分',value:person?.locomotor.standard.value??group?.stats.locomotorStandard.mean??null,max:20,reference:10,color:TGMD_COLORS.locomotor,stat:group?.stats.locomotorStandard},
  {label:'操控标准分',value:person?.ball.standard.value??group?.stats.ballStandard.mean??null,max:20,reference:10,color:TGMD_COLORS.ball,stat:group?.stats.ballStandard},
  {label:'标准分合计',value:person?.standardSum.value??group?.stats.standardSum.mean??null,max:40,reference:20,color:TGMD_COLORS.total,stat:group?.stats.standardSum},
 ];
 const body=rows.map((r,i)=>{
  const y=35+i*133,x=(v:number)=>26+Math.max(0,Math.min(r.max,v))/r.max*420;
  let s=tx(r.label,26,y,26,r.color)+tx(numberOrPending(r.value),574,y,26,r.color,'end');
  if(r.stat)s+=tx(`有效n=${r.stat.n} · SD ${r.stat.sd===null?'—':fmt(r.stat.sd)}`,26,y+29,21,muted);
  const by=y+48;
  s+=`<rect x="26" y="${by}" width="420" height="22" rx="5" fill="#eef2f7"/>`;
  if(r.value!==null)s+=`<rect x="26" y="${by}" width="${x(r.value)-26}" height="22" rx="5" fill="${r.color}"/>`;
  s+=line(x(r.reference),by-5,x(r.reference),by+27,muted,'4 4');
  if(r.value!==null&&r.stat?.sd!==null&&r.stat?.sd!==undefined){const l=x(r.value-r.stat.sd),h=x(r.value+r.stat.sd);s+=line(l,by+11,h,by+11,ink)+line(l,by+3,l,by+19,ink)+line(h,by+3,h,by+19,ink);}
  return s+tx('0',26,by+49,21,muted)+tx(`参照 ${r.reference}`,x(r.reference),by+49,21,muted,'middle')+tx(String(r.max),446,by+49,21,muted,'end');
 }).join('');
 return chart('standard',group?'班级标准分比较':'标准分比较',`虚线为标准参照10、10、20。合计单独使用0—40刻度。${group?'黑线为均值±样本SD，超出坐标范围的部分在边界截断；各项分别统计有效人数。':''}参照论文153—154页的标准分比较形式。`,415,body);
}
function dqChart(data:TgmdReportData):TgmdChart {
 const stat=data.classAnalysis?.stats.dq,value=data.analysis?.dq.value??stat?.mean??null,level=data.analysis?.level.value;
 const x=(v:number)=>26+(Math.max(40,Math.min(160,v))-40)/120*548,y=99;
 let body=tx(stat?'发展商数均值':'发展商数',26,32,26,TGMD_COLORS.total)+tx(numberOrPending(value),574,32,30,TGMD_COLORS.total,'end');
 if(stat)body+=tx(`有效n=${stat.n} · SD ${stat.sd===null?'—':fmt(stat.sd)}`,26,66,22,muted);
 else body+=tx(level??'需要两个有效子测验标准分',26,66,24,muted);
 const boundaries=[40,70,80,90,110,120,130,160];
 if(!stat)for(let i=0;i<7;i++)body+=`<rect x="${x(boundaries[i]!)}" y="${y}" width="${x(boundaries[i+1]!)-x(boundaries[i]!)}" height="28" fill="${i%2?'#dce5ef':'#eff3f8'}"/>`;
 else body+=`<rect x="26" y="${y}" width="548" height="28" rx="5" fill="#eef2f7"/>`;
 body+=line(x(100),y-12,x(100),y+37,muted,'4 4');
 if(value!==null){body+=line(x(value),y-12,x(value),y+35,TGMD_COLORS.total)+`<circle cx="${x(value)}" cy="${y+14}" r="8" fill="${TGMD_COLORS.total}" stroke="white" stroke-width="2"/>`;
  if(stat?.sd!==undefined&&stat.sd!==null){const lo=x(value-stat.sd),hi=x(value+stat.sd);body+=line(lo,y+14,hi,y+14,TGMD_COLORS.total)+line(lo,y+5,lo,y+23,TGMD_COLORS.total)+line(hi,y+5,hi,y+23,TGMD_COLORS.total);}
 }
 body+=tx('40',26,y+64,22,muted)+tx('参照100',x(100),y+64,22,muted,'middle')+tx('160',574,y+64,22,muted,'end');
 if(!stat){const labels=['<70 发展延迟','70—79 发展迟缓','80—89 中等偏下','90—109 中等','110—119 中等偏上','120—129 发展优秀','≥130 发展超前'];labels.forEach((label,i)=>{body+=tx(label,26+(i%2)*290,208+Math.floor(i/2)*35,21);});}
 return chart('dq',stat?'班级发展商数':'总体发展水平',stat?'展示本班有效结果的均值±样本SD；参考线为100，不将班级均值判为个人发展等级。':'红点为个人发展商数；虚线为标准参照100。分区依据论文142页表6-3-9，范围40—160用于定位。',stat?185:330,body);
}
function percentileChart(data:TgmdReportData):TgmdChart {
 const p=data.analysis!,rows=[['移动',p.locomotor.percentile.value,TGMD_COLORS.locomotor],['操控',p.ball.percentile.value,TGMD_COLORS.ball],['总体',p.percentile.value,TGMD_COLORS.total]] as const;
 let body='';
 rows.forEach(([label,value,color],i)=>{const y=33+i*110,x=(v:number)=>26+v/100*548;body+=tx(label+'百分位',26,y,26,color)+tx(value===null?'暂不可计算':'P'+value,574,y,26,color,'end')+line(26,y+30,574,y+30,'#dce3ec')+line(x(50),y+21,x(50),y+39,muted,'3 3');
  if(value!==null){const boundary=value.startsWith('<')||value.startsWith('>'),n=Number(value.replace(/[<>]/g,''));body+=`<circle cx="${x(n)}" cy="${y+30}" r="8" fill="${boundary?'white':color}" stroke="${color}" stroke-width="3"/>`;if(boundary)body+=tx(value.startsWith('<')?'←':'→',x(n)+(value.startsWith('<')?17:-17),y+36,23,color,'middle');}
  body+=tx('0',26,y+66,21,muted)+tx('50',x(50),y+66,21,muted,'middle')+tx('100',574,y+66,21,muted,'end');
 });
 return chart('percentile','在对应常模中的位置','由论文附录表2—6查得；百分位不是动作完成率。<1、>99以空心边界点标示，保留原始标签，不改写成精确百分位。',332,body);
}
function distributionChart(data:TgmdReportData,key:'locomotor'|'ball'|'total'):TgmdChart {
 const rows=[...data.classAnalysis!.grades[key]].reverse(),n=rows[0]?.n??0,label=key==='locomotor'?'移动':key==='ball'?'操控':'总体',color=TGMD_COLORS[key];
 let body='';rows.forEach((r,i)=>{const y=33+i*57;body+=tx(r.label,12,y,23)+`<rect x="132" y="${y-21}" width="255" height="26" rx="4" fill="#eef2f7"/>`;if(r.percent!==null)body+=`<rect x="132" y="${y-21}" width="${r.percent/100*255}" height="26" rx="4" fill="${color}"/>`;body+=tx(r.percent===null?'—':`${r.count}人 · ${fmt(r.percent)}%`,590,y,23,color,'end');});
 body+=tx('0%',132,439,21,muted)+tx('100%',387,439,21,muted,'end')+tx(`有效 n=${n}`,590,439,21,muted,'end');
 return chart('distribution-'+key,label+'发展等级分布',`有效n=${n}；每个等级人数除以本项有效人数。${n?'':'当前无可用等级，空白不作0%处理。'}参考论文150—152页的等级分布形式；颜色表示${label}类别。`,450,body);
}
/** Shared SVGs keep the on-screen report and PNG on one calculation path. */
export function tgmdNormCharts(data:TgmdReportData):TgmdChart[] {
 return [standardChart(data),dqChart(data),...(data.analysis?[percentileChart(data)]:data.classAnalysis?(['total','locomotor','ball'] as const).map(key=>distributionChart(data,key)):[])];
}

/** The same two comparison panels are used on screen and on A4 pages. */
export function tgmdDevelopmentCharts(data:TgmdReportData):TgmdChart[] {
 if(!data.analysis)return [];
 return (['locomotor','ball'] as const).map(key=>{
  const part=data.analysis![key],label=key==='locomotor'?'移动':'操控',color=TGMD_COLORS[key];
  const level=part.level.value??(part.level.status==='pending'?'待确认':'—');
  const age=part.ageEquivalent.value,ageLabel=age===null?(part.ageEquivalent.status==='pending'?'待确认':'—'):age+' 岁';
  const body=`<rect x="1" y="1" width="598" height="278" rx="20" fill="${key==='locomotor'?'#f0f8f2':'#f0f5ff'}" stroke="${color}" stroke-opacity=".22"/>`
   +tx(label+'技能',30,47,30,color)+tx('发展等级',30,99,25,muted)+tx(level,30,152,43,color)
   +line(30,181,570,181,color)+tx('等效年龄',30,239,27,ink)+tx(ageLabel,570,243,43,part.ageEquivalent.status==='pending'?'#9a5b16':color,'end');
  return chart('development-'+key,label+'技能',`${level}；等效年龄${ageLabel}`,280,body);
 });
}
