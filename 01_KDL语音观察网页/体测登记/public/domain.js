export const projects = { run1000: { name: '1000 米跑', unit: '秒', max:7200, tab:'run' }, jump: { name: '立定跳远', unit: '厘米', max:500, tab:'jump' }, sprint50: { name:'50米', unit:'秒', max:120, tab:'sprint' }, shuttle50x4: { name:'50×4折返跑', unit:'秒', max:600, tab:'shuttle' } };
for(const [key,p] of Object.entries(projects)){p.kind=key==='jump'?'distance':'time';p.format=key==='run1000'?'clock':key==='jump'?'meters':'seconds';}
export const baseProjects=structuredClone(projects);
export function configureProjects(extra={},deleted={}){for(const k of Object.keys(projects))delete projects[k];Object.assign(projects,structuredClone(baseProjects),extra);for(const id of Object.keys(deleted.project||{}))delete projects[id];}
export const isSecondsProject = key=>projects[key]?.format==='seconds';
export const isDistanceProject = key=>projects[key]?.kind==='distance';
export const isClockProject = key=>projects[key]?.format==='clock';
export const datasetOf = item=>item?.dataset||'pre';
export const datasetNames={pre:'前测',post:'后测'};
function withoutProject(text){return text.replace(/50\s*(?:米)?\s*(?:[×xX*]|乘以?)\s*4\s*(?:米)?(?:折返|往返)?(?:跑)?|1000\s*米(?:跑)?|50\s*米(?:跑)?|立定跳远|折返跑|成绩(?:是|为)?/g,'').trim();}
export const statusNames = { normal: '已登记', absent: '缺测', exempt: '免测' };
const digits = { 零:0, 〇:0, 一:1, 二:2, 两:2, 三:3, 四:4, 五:5, 六:6, 七:7, 八:8, 九:9 };
export function chineseNumber(text) {
  if (!/[十百千]/.test(text)) return [...text].map(c => digits[c] ?? c).join('');
  let total = 0, digit = 0;
  for (const c of text) { if (c in digits) digit = digits[c]; else { total += (digit || 1) * ({十:10,百:100,千:1000}[c] || 0); digit = 0; } }
  return String(total + digit);
}
export function normalizeSpeech(text) {
  return text.replace(/[０-９]/g, c => String(c.charCodeAt(0)-0xff10)).replace(/[零〇一二两三四五六七八九十百千]+/g, chineseNumber)
    .replace(/[点．]/g,'.').replace(/分钟/g,'分').replace(/秒钟/g,'秒').replace(/公分/g,'厘米').replace(/：/g,':');
}
export function validateValue(project, value,catalog=projects) {
  if (!catalog[project] || !Number.isFinite(value) || value <= 0 || value > catalog[project].max) throw Error(`请检查成绩（大于 0，最多 ${catalog[project]?.max||0} ${catalog[project]?.unit||''}）。`);
  if (Math.abs(value * 100 - Math.round(value * 100)) > 1e-7) throw Error('成绩最多保留两位小数。');
  return Math.round(value * 100) / 100;
}
export function parseScore(project, input) {
  let text = normalizeSpeech(String(input));text=text.replaceAll(normalizeSpeech(projects[project]?.name||'\u0000'),'');text=withoutProject(text);
  const n = '(\\d+(?:\\.\\d+)?)'; let value;
  if (!isDistanceProject(project)) {
    let match = text.match(new RegExp(n+'\\s*分(?:\\s*'+n+'\\s*秒?)?')) || text.match(new RegExp(n+'\\s*:\\s*'+n));
    if (match) { if (!Number.isInteger(Number(match[1])) || Number(match[2] || 0) >= 60) throw Error('秒数须小于 60，请核对分、秒。'); value = Number(match[1])*60 + Number(match[2] || 0); }
    else if ((match = text.match(new RegExp(n+'\\s*秒')))) value = Number(match[1]);
    else if(isSecondsProject(project)&&/^\d+(?:\.\d+)?[。！!]?\s*$/.test(text)) value=Number(text.replace(/[。！!]/g,''));
    else throw Error('请说清成绩的分、秒，或手动填写。');
  } else {
    let match = text.match(new RegExp(n+'\\s*米(?:\\s*(\\d{1,2})(?:\\s*厘米)?)?'));
    if (match) value = Number(match[1])*100 + Number(match[2] || 0);
    else if ((match = text.match(new RegExp(n+'\\s*(?:厘米|cm)','i')))) value = Number(match[1]);
    else if (/^\d+(?:\.\d+)?[。！!]?\s*$/.test(text)) value = Number(text.replace(/[。！!]/g,''));
    else throw Error('请报“二百三十五厘米”，或手动填写厘米。');
  }
  return validateValue(project, value);
}
export function parseSpeech(project, rawText, selectedId, people) {
  let text = normalizeSpeech(rawText), person = people.find(p=>p.id===selectedId);
  const number = text.match(/(?:第\s*)?(\d+)\s*号/);
  const named = people.filter(p => text.includes(normalizeSpeech(p.name)));
  if (number) { const matches = people.filter(p => String(p.number) === String(Number(number[1]))); if (matches.length !== 1) throw Error('人员序号不明确，请手动选择。'); person = matches[0]; text = text.replace(number[0],''); }
  else if (named.length > 1) throw Error('名单有同名记录，请按序号选择人员。');
  else if (named.length === 1) person = named[0];
  else if (people.filter(p=>p.sourceName && rawText.includes(p.sourceName)).length>1) throw Error('请区分姓名后的 1、2，或按原表序号选择。');
  if (!person) throw Error('请先选择登记人员。');
  for (const p of people) text = text.replaceAll(p.name,'');
  text = text.replace(/^[\s，,、。:：]+/,'').replace(/[，,。!！]+$/,'');
  text=withoutProject(text.replaceAll(normalizeSpeech(projects[project]?.name||'\u0000'),''));
  const candidates=[...text.matchAll(!isDistanceProject(project)?/\d+(?:\.\d+)?\s*(?:分(?:\s*\d+(?:\.\d+)?\s*秒?)?|:\s*\d+(?:\.\d+)?|秒)/g:/\d+(?:\.\d+)?\s*(?:厘米|cm|米(?:\s*\d{1,2}(?:\s*厘米)?)?)/gi)];
  if(new Set(candidates.map(m=>parseScore(project,m[0]))).size>1)throw Error('识别到多个不同成绩，请在语音识别记录中更正，或重新报一次成绩。');
  return { studentId: person.id, value: parseScore(project,text) };
}
export function formatValue(project, value) {
  if (value == null) return '—';
  if (project==='jump') return String(value)+' cm';
  if (isDistanceProject(project)) return String(value/100) + ' 米';
  if (isSecondsProject(project)) return String(value)+' 秒';
  const m = Math.floor(value/60), s = Math.round((value-m*60)*100)/100;
  return `${m}:${String(s).padStart(s<10 ? (String(s).includes('.') ? String(s).length+1 : 2) : 1,'0')}`;
}
export const scoreLessonId = item=>item?.sessionId||null;
export const captureLessonId = (item,sessions=[])=>item?.lessonId||(sessions.some(s=>s.id===item?.sessionId)?item.sessionId:null);
export function currentScores(events,dataset=null,sessionId=undefined) {
  const voided = new Set(events.filter(e=>e.type==='void').map(e=>e.targetId));
  const result = new Map();
  for (const e of events) if (e.type==='score' && (dataset===null||datasetOf(e)===dataset) && (sessionId===undefined||scoreLessonId(e)===(sessionId||null)) && !voided.has(e.id)) result.set(e.studentId+':'+e.project,e);
  return result;
}
