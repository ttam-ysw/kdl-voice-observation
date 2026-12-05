import { crc32 } from '../data/zip-archive.mjs';
import { recordNumber, grammarKinds } from './record-grammar.mjs';

const escapeXml = value => String(value ?? '').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'')
  .replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const directions = {support:'正向',reverse:'反向',neutral:'中性',not_evaluable:'无法评价'};

export function reviewTables(state) {
  const records = [['编号','原始编号','对象','观察内容','采集时间','指标','方向','复核状态','来源记录ID','源版本']];
  for (const r of state.records.filter(r=>!r.revoked)) {
    const judgments = r.judgments.length ? r.judgments : [null];
    for (const j of judgments) records.push([recordNumber(r.sequence),recordNumber(r.parentSequence ?? r.sequence),
      j ? state.subjects.find(s=>s.id===j.subjectId)?.name || '待确认' : r.subjectNames.join('、'),
      r.editedText ?? r.rawText,r.capturedAt ?? r.at,j ? j.code+' '+j.title : '',j ? directions[j.direction] : '',
      j ? j.accepted ? '教师已确认' : '候选，待复核' : r.statusText,r.parentId ?? r.id,r.sourceVersion ?? r.version]);
  }
  const splits = [['原始编号','拆分编号','语法结构','对象','首次原文','当前原文','拆分内容','父记录ID','父来源事件','拆分版本','确认人','确认时间']];
  for(const parent of state.sourceRecords ?? state.records) {
    if(parent.revoked)continue;
    for(const child of parent.children ?? []) splits.push([recordNumber(parent.sequence),recordNumber(child.sequence),
      grammarKinds[parent.split?.kind] || '',child.subjectNames.join('、'),parent.rawText,parent.editedText ?? parent.rawText,child.rawText,
      parent.id,parent.eventId,parent.split?.version,parent.split?.actorId,new Date((parent.split?.at || 0)*1000).toISOString()]);
  }
  return [{name:'观察与分析',rows:records},{name:'拆分记录附表',rows:splits}];
}

// A dedicated OOXML archive writer: fixed application-owned paths only. The
// original ledger ZIP's flat-name safety contract is deliberately unchanged.
function archive(files) {
  const enc=new TextEncoder(), locals=[],central=[]; let offset=0;
  const join=parts=>{const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let at=0;for(const p of parts){out.set(p,at);at+=p.length;}return out;};
  for(const [path,content] of Object.entries(files)) {
    const name=enc.encode(path),bytes=enc.encode(content),crc=crc32(bytes),head=new Uint8Array(30),hv=new DataView(head.buffer);
    hv.setUint32(0,0x04034b50,true);hv.setUint16(4,20,true);hv.setUint16(6,0x800,true);hv.setUint16(12,33,true);
    hv.setUint32(14,crc,true);hv.setUint32(18,bytes.length,true);hv.setUint32(22,bytes.length,true);hv.setUint16(26,name.length,true);
    locals.push(head,name,bytes);
    const ch=new Uint8Array(46),cv=new DataView(ch.buffer);cv.setUint32(0,0x02014b50,true);cv.setUint16(4,20,true);cv.setUint16(6,20,true);cv.setUint16(8,0x800,true);cv.setUint16(14,33,true);
    cv.setUint32(16,crc,true);cv.setUint32(20,bytes.length,true);cv.setUint32(24,bytes.length,true);cv.setUint16(28,name.length,true);cv.setUint32(42,offset,true);
    central.push(ch,name);offset+=head.length+name.length+bytes.length;
  }
  const directory=join(central),end=new Uint8Array(22),ev=new DataView(end.buffer),count=Object.keys(files).length;
  ev.setUint32(0,0x06054b50,true);ev.setUint16(8,count,true);ev.setUint16(10,count,true);ev.setUint32(12,directory.length,true);ev.setUint32(16,offset,true);
  return join([...locals,directory,end]);
}
export function reviewWorkbook(state) {
  const sheets=reviewTables(state), ns='http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const xml=body=>'<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'+body;
  const files={
    '[Content_Types].xml':xml('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'+sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')+'</Types>'),
    '_rels/.rels':xml(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`),
    'xl/workbook.xml':xml(`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets>`+sheets.map((s,i)=>`<sheet name="${escapeXml(s.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join('')+'</sheets></workbook>'),
    'xl/_rels/workbook.xml.rels':xml('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'+sheets.map((s,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join('')+'</Relationships>'),
  };
  const col=n=>{let s='';for(n++;n;n=Math.floor((n-1)/26))s=String.fromCharCode(65+(n-1)%26)+s;return s;};
  sheets.forEach((s,i)=>{files[`xl/worksheets/sheet${i+1}.xml`]=xml(`<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><sheetData>`+s.rows.map((row,r)=>`<row r="${r+1}">`+row.map((v,c)=>`<c r="${col(c)}${r+1}" t="inlineStr"><is><t xml:space="preserve">${escapeXml(v)}</t></is></c>`).join('')+'</row>').join('')+`</sheetData><autoFilter ref="A1:${col(s.rows[0].length-1)}${s.rows.length}"/></worksheet>`);});
  return archive(files);
}
