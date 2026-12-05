import test from 'node:test';
import assert from 'node:assert/strict';
import {newAssessmentStudent,TGMD_SKILLS} from '../frontend-pilot/src/tgmd/domain.ts';
import {standardScore,subtestPercentile,composite,grade,equivalentAge,ageInYears} from '../frontend-pilot/src/tgmd/norms.ts';
import {analyzeStudent,analyzeClass,effectiveScores,statistic,studentResultRows} from '../frontend-pilot/src/tgmd/analysis.ts';
import {tgmdTables,tgmdReportData,tgmdWorkbook} from '../frontend-pilot/src/tgmd/export.ts';
import {validTgmdMissing} from '../contracts/tgmd-contracts.ts';
import {readTgmdZip} from '../frontend-pilot/src/tgmd/archive.ts';
import {tgmdNormCharts,tgmdDevelopmentCharts,TGMD_COLORS} from '../frontend-pilot/src/tgmd/charts.ts';
import {tgmdReportNotices,tgmdDifferenceLabel} from '../frontend-pilot/src/tgmd/report-presentation.ts';
const student=()=>newAssessmentStudent({id:'fictional-1',number:'001',name:'虚构测评甲',sex:'female',birthDate:'2016-01-02'});
const assessment=students=>({id:'fictional-test',ownerId:'fictional-teacher',version:2,name:'虚构常模验证',date:'2026-08-02',students,schoolName:'虚构学校',className:'虚构班级',teacherName:'虚构教师',ruleVersion:'tgmd3-cn-record-20261019'});
function example(){const s=student(),vector=[7,6,4,4,4,8,10,7,6,6,8,4,6];TGMD_SKILLS.forEach((skill,i)=>{for(let j=0;j<skill.max;j++)s.scores[skill.offset+j]=j<vector[i]?1:0;});return s;}
test('all 2040 legal age/sex/raw inputs resolve uniquely and monotonically after the two user overrides',()=>{
 let n=0;for(const sex of ['male','female'])for(let age=3;age<=12;age++)for(const [key,max]of [['locomotor',46],['ball',54]]){let previous=0;for(let raw=0;raw<=max;raw++){const s=standardScore(raw,sex,age,key);assert.equal(s.status,'ok',`${sex}/${age}/${key}/${raw}`);assert.ok(s.value>=previous&&s.value<=20);assert.equal(subtestPercentile(s.value).status,'ok');assert.equal(grade(s.value,'standard').status,'ok');previous=s.value;n++;}}assert.equal(n,2040);
});
test('user choices disambiguate original 39 and 17 without silently relabelling author errors',()=>{
 assert.equal(standardScore(39,'male',3,'ball').value,19);assert.equal(standardScore(40,'male',3,'ball').value,20);assert.match(standardScore(39,'male',3,'ball').reason,/非作者勘误/);
 assert.equal(standardScore(17,'female',11,'ball').value,1);assert.equal(standardScore(18,'female',11,'ball').value,2);assert.match(standardScore(17,'female',11,'ball').reason,/用户指定/);
 assert.equal(standardScore(31,'male',6,'locomotor').value,10);assert.equal(standardScore(17,'male',6,'locomotor').value,5);
});
test('DQ table retains its non-linear printed entries and percentile inequalities',()=>{
 const dq=[47,50,53,56,59,62,65,68,71,74,76,79,82,85,88,91,94,97,100,103,106,109,112,115,118,120,123,126,129,132,135,138,141,144,147,150,153,156,159];
 for(let sum=2;sum<=40;sum++){const r=composite(sum);assert.equal(r.dq.value,dq[sum-2]);assert.equal(r.level.status,'ok');}
 assert.equal(composite(12).dq.value,76);assert.equal(composite(27).dq.value,120);assert.equal(composite(2).percentile.value,'<1');assert.equal(composite(40).percentile.value,'>99');assert.equal(composite(20).percentile.value,'50');assert.equal(composite(23).percentile.value,'71');assert.equal(composite(1).dq.value,null);assert.equal(composite(20.5).dq.value,null);
});
test('actual age uses completed birthdays and independently refuses missing demographics or out of range',()=>{
 assert.equal(ageInYears('2016-10-22','2026-10-21'),9);assert.equal(ageInYears('2016-10-22','2026-10-22'),10);assert.equal(ageInYears('2016-02-30','2026-10-22'),null);assert.equal(ageInYears('2026-10-23','2026-10-22'),null);
 for(const [sex,age,raw]of [['unknown',10,20],['female',null,20],['female',2,20],['male',13,20],['male',4,55],['male',4,-1],['male',4,1.5]])assert.equal(standardScore(raw,sex,age,'ball').value,null);
 const s=example();s.birthDate='';const r=analyzeStudent(s,'2026-08-02');assert.equal(r.rawTotal.value,80);assert.equal(r.dq.value,null);assert.match(r.locomotor.standard.reason,/日期/);
});
test('age equivalence has exactly 175 agreed inputs and 29 local pending results',()=>{
 let ok=0,pending=0;for(const sex of ['male','female'])for(const [key,max]of [['locomotor',46],['ball',54]])for(let raw=0;raw<=max;raw++){const r=equivalentAge(raw,sex,key);if(r.status==='ok')ok++;else {assert.equal(r.status,'pending');assert.equal(r.value,null);assert.notEqual(r.appendixCandidate,null);pending++;}}
 assert.equal(ok,175);assert.equal(pending,29);const r=equivalentAge(38,'male','locomotor');assert.equal(r.appendixCandidate,'10');assert.deepEqual(r.bodyCandidates,['12']);assert.equal(equivalentAge(0,'female','ball').value,'<3');assert.equal(equivalentAge(54,'female','ball').value,'>12');
});
test('the source example recomputes 33/47/80, 8/15, sum23, DQ109, P71 and 中等',()=>{
 const s=example(),r=analyzeStudent(s,'2026-08-02');assert.deepEqual([r.locomotor.raw.value,r.ball.raw.value,r.rawTotal.value],[33,47,80]);assert.deepEqual([r.locomotor.standard.value,r.ball.standard.value,r.standardSum.value,r.dq.value],[8,15,23,109]);assert.equal(r.percentile.value,'71');assert.equal(r.level.value,'中等');assert.equal(r.difference.value,-7);assert.equal(r.locomotor.ageEquivalent.value,'6');
});
test('only explicitly missed observations mirror the same criterion, including zero, without overwriting originals',()=>{
 const s=example();s.scores[0]=null;s.scores[7]=null;s.missing={'0':'missed-observation','7':'missed-observation'};const before=JSON.stringify(s),r=analyzeStudent(s,'2026-08-02');assert.equal(r.processed.scores[0],1);assert.equal(r.processed.scores[7],1);assert.equal(r.processed.fills.length,2);assert.equal(r.rawTotal.value,81);assert.equal(JSON.stringify(s),before);
 const z=student();z.scores[0]=0;z.missing={'1':'missed-observation'};assert.equal(effectiveScores(z).scores[1],0);assert.equal(effectiveScores(z).fills[0].from,0);
 z.scores[0]=null;z.missing['0']='missed-observation';assert.equal(effectiveScores(z).fills.length,0);
});
test('unperformed or unclassified blanks are not imputed, and each complete subtest survives independently',()=>{
 const s=example();s.scores[46]=null;assert.equal(analyzeStudent(s,'2026-08-02').processed.fills.length,0);s.missing={'46':'not-performed'};let r=analyzeStudent(s,'2026-08-02');assert.equal(r.locomotor.standard.value,8);assert.equal(r.ball.raw.value,null);assert.equal(r.standardSum.value,null);assert.equal(r.dq.value,null);assert.equal(r.inclusion,'仅移动子测验纳入');
 s.scores[0]=null;r=analyzeStudent(s,'2026-08-02');assert.equal(r.locomotor.raw.value,null);assert.match(r.inclusion,/均不完整/);
 s.attendance='absent';assert.equal(effectiveScores({...s,missing:{'0':'missed-observation'}}).fills.length,0);
 const u=example();u.attendance='unable';u.scores.fill(null,46);assert.equal(analyzeStudent(u,'2026-08-02').locomotor.raw.value,33);
});
test('invalid reason keys/types or filled-cell annotations are rejected at the contract boundary',()=>{
 const s=student();for(const value of [{100:'missed-observation'},{'-1':'missed-observation'},{'01':'missed-observation'},{0:'invented'},[],null])assert.equal(validTgmdMissing(value,s.scores),false);
 assert.equal(validTgmdMissing(undefined,s.scores),true);s.scores[0]=0;assert.equal(validTgmdMissing({'0':'missed-observation'},s.scores),false);
});
test('a pending equivalent age never blocks the valid standard/DQ/grade chain',()=>{
 const s=example();s.sex='male';s.scores.fill(0,0,46);s.scores.fill(1,0,38);const r=analyzeStudent(s,'2026-08-02');assert.equal(r.locomotor.ageEquivalent.status,'pending');assert.equal(r.dq.status,'ok');assert.equal(r.level.status,'ok');assert.ok(studentResultRows(r).some(row=>row.label==='移动等效年龄（岁）'&&row.status==='待确认'));assert.ok(studentResultRows(r).every(row=>!row.label.includes('全国')));
});
test('class statistics use separate eligible subtest n, paired radar n, and sample SD',()=>{
 const full=example(),part=example(),absent=example(),noDemographics=example();part.scores.fill(null,46);absent.attendance='absent';noDemographics.sex='unknown';const g=analyzeClass(assessment([full,part,absent,noDemographics]));assert.equal(g.n,2);assert.equal(g.stats.locomotor.n,3);assert.equal(g.stats.ball.n,2);assert.equal(g.stats.dq.n,1);assert.equal(g.grades.total[3].count,1);assert.equal(g.grades.total[3].percent,100);assert.equal(g.stats.dq.sd,null);assert.deepEqual(statistic([1,3,null]),{n:2,mean:2,sd:Math.sqrt(2)});assert.deepEqual(statistic([]),{n:0,mean:null,sd:null});
});
test('Excel, report and raw detail share values while original blanks and fill provenance remain distinguishable',async()=>{
 const s=example();s.scores[0]=null;s.missing={'0':'missed-observation'};const a=assessment([s]),tables=tgmdTables(a),r=tgmdReportData(a,s.id),main=tables[0];assert.equal(main.rows[1][main.rows[0].indexOf('发展商数')],109);assert.equal(r.analysis.dq.value,109);assert.equal(tables.find(t=>t.name==='逐项评分').rows[1][5],null);assert.equal(tables.find(t=>t.name==='处理后评分').rows[1][5],1);assert.match(tables.find(t=>t.name==='缺项处理依据').rows[1][11],/129页/);assert.equal(r.filled,99);assert.equal(r.total,80);assert.equal(a.students[0].scores[0],null);
 const zip=await readTgmdZip(tgmdWorkbook(a));assert.ok(zip.has('xl/worksheets/sheet8.xml'));
});

test('national raw-score reference is absent from personal/class reports and every export sheet',()=>{
 const a=assessment([example()]);for(const id of [undefined,a.students[0].id]){assert.doesNotMatch(JSON.stringify(tgmdReportData(a,id)),/全国原始|33\/33\/65/);assert.doesNotMatch(JSON.stringify(tgmdTables(a,id)),/全国|33\/33\/65/);}
});
test('charts show exact norm labels, reference scales and KDL subtest colors',()=>{
 const a=assessment([example()]),charts=tgmdNormCharts(tgmdReportData(a,a.students[0].id));assert.deepEqual(charts.map(c=>c.id),['standard','dq','percentile']);const ss=charts[0].svg;
 for(const color of Object.values(TGMD_COLORS))assert.ok(ss.includes(color));assert.match(ss,/参照 10/);assert.match(ss,/参照 20/);assert.match(charts[1].svg,/>109</);assert.match(charts[1].svg,/>中等</);assert.match(charts[2].svg,/>P71</);
 assert.doesNotMatch(charts.map(c=>c.svg).join(''),/NaN|undefined|全国/);
});
test('percentile boundaries stay inequalities and absent results never become zero markers',()=>{
 const s=example();s.scores.fill(0);const a=assessment([s]);let charts=tgmdNormCharts(tgmdReportData(a,s.id));assert.match(charts[2].svg,/P&lt;1/);assert.match(charts[2].svg,/<circle[^>]+fill="white"/);
 s.scores.fill(1);charts=tgmdNormCharts(tgmdReportData(a,s.id));assert.match(charts[2].svg,/P&gt;99/);
 s.attendance='absent';charts=tgmdNormCharts(tgmdReportData(a,s.id));assert.doesNotMatch(charts[2].svg,/<circle/);assert.match(charts[2].svg,/暂不可计算/);assert.doesNotMatch(charts[1].svg,/<circle/);
});
test('class charts retain separate n and real grade proportions without grading the mean',()=>{
 const s=example(),partial=example();partial.scores.fill(null,46);const a=assessment([s,partial]),charts=tgmdNormCharts(tgmdReportData(a));assert.equal(charts.length,5);assert.match(charts[0].svg,/有效n=2/);assert.match(charts[1].svg,/有效n=1/);assert.doesNotMatch(charts[1].svg,/发展超前|发展延迟|>中等</);assert.match(charts[2].description,/有效n=1/);assert.match(charts[2].svg,/1人 · 100%/);assert.match(charts[3].description,/有效n=2/);
 s.attendance='absent';partial.attendance='absent';const empty=tgmdNormCharts(tgmdReportData(a));assert.match(empty[2].description,/无可用等级/);assert.doesNotMatch(empty[2].svg,/0人 · 0%/);
});

test('ordinary supplementary results are not pending and inequalities and difference direction remain exact',()=>{
 const s=example(),a=assessment([s]),data=tgmdReportData(a,s.id),panels=tgmdDevelopmentCharts(data);
 assert.deepEqual(tgmdReportNotices(data),[]);assert.equal(tgmdDifferenceLabel(data),'操控标准分比移动高 7 分');
 assert.equal(panels.length,2);assert.match(panels[0].svg,/>中等</);assert.match(panels[0].svg,/>6 岁</);assert.match(panels[1].svg,/>发展优秀</);assert.match(panels[1].svg,/&gt;12 岁/);
 s.scores.fill(0);const low=tgmdDevelopmentCharts(tgmdReportData(a,s.id));assert.match(low[1].svg,/&lt;3 岁/);assert.equal(tgmdDifferenceLabel(tgmdReportData(a,s.id)),'两项标准分相同');
 s.scores.fill(1,0,46);assert.match(tgmdDifferenceLabel(tgmdReportData(a,s.id)),/^移动标准分比操控高/);
});

test('only disputed norm outputs request confirmation, with student names in the class report',()=>{
 const s=example();s.sex='male';s.scores.fill(0,0,46);s.scores.fill(1,0,38);const a=assessment([s]),data=tgmdReportData(a,s.id),notices=tgmdReportNotices(data);
 assert.deepEqual(notices,[{kind:'pending',label:'移动等效年龄',message:'正文12岁 / 附录10岁',students:[]}]);
 assert.equal(data.analysis.dq.status,'ok');assert.match(tgmdDevelopmentCharts(data)[0].svg,/待确认/);assert.deepEqual(tgmdReportNotices(tgmdReportData(a))[0].students,[`${s.number} ${s.name}`]);
});

test('missing demographics and incomplete scoring are separate from norm conflicts, without repeated requests',()=>{
 const s=example();s.birthDate='';const a=assessment([s]);let data=tgmdReportData(a,s.id),issues=tgmdReportNotices(data);
 assert.equal(issues.length,1);assert.equal(issues[0].kind,'unavailable');assert.match(issues[0].message,/出生日期/);assert.equal(tgmdDifferenceLabel(data),null);assert.doesNotMatch(tgmdDevelopmentCharts(data).map(c=>c.svg).join(''),/待确认/);
 s.birthDate='2016-01-02';s.scores.fill(null,46);data=tgmdReportData(a,s.id);issues=tgmdReportNotices(data);assert.deepEqual(issues,[{kind:'unavailable',label:'操控测评',message:'评分未完成',students:[]}]);assert.equal(data.analysis.locomotor.standard.value,8);
});
