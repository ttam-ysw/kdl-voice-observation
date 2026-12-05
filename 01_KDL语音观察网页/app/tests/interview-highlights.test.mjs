import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { interviewHighlights } from '../frontend-pilot/src/services/interview-highlights.ts';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';

const text = '学生😀先看同伴，再传球。';
const source = { materialId:'fictional-turn',version:2,text,sha256:createHash('sha256').update(text).digest('hex') };
function unit(domain, start, end, overrides = {}) {
  return { id:'evidence-'+start,subjectIds:['fictional-student'],indicatorIds:[guidanceCatalog.indicators.find(item=>item.domain===domain).id],
    sourceType:'student_self_report',status:'candidate',audio:null,
    source_refs:[{ record_id:source.materialId,raw_revision:source.version,text_sha256:source.sha256,offset_unit:'unicode_code_points',start,end,quote:[...text].slice(start,end).join('') }],...overrides };
}
test('highlight joins preserve exact source including surrogate pairs and overlapping dimensions',()=>{
  const pieces=interviewHighlights(source,[unit('运动能力',1,7),unit('健康行为',3,10),unit('体育品德',5,9)]);
  assert.equal(pieces.map(piece=>piece.text).join(''),text);
  assert.ok(pieces.some(piece=>piece.tones.length===3&&piece.units.length===3));
  assert.ok(pieces.some(piece=>piece.text.includes('😀')));
  assert.ok(pieces.flatMap(piece=>piece.units).every(item=>item.status==='candidate'));
});
test('changed source versions, hashes, offsets or quotes never paint a stale classification',()=>{
  const valid=unit('运动能力',0,5);
  for(const changed of [{raw_revision:1},{text_sha256:'0'.repeat(64)},{record_id:'another-turn'},{end:500},{quote:'替换的文字'},{offset_unit:'utf16'}]){
    const pieces=interviewHighlights(source,[{...valid,source_refs:[{...valid.source_refs[0],...changed}]}]);
    assert.equal(pieces.map(piece=>piece.text).join(''),text);
    assert.ok(pieces.every(piece=>piece.units.length===0&&piece.tones.length===0));
  }
});
test('rejected evidence and unknown indicators leave text unchanged and unclassified',()=>{
  for(const candidate of [unit('运动能力',0,5,{status:'rejected'}),unit('运动能力',0,5,{indicatorIds:['UNKNOWN']})]){
    const pieces=interviewHighlights(source,[candidate]);
    assert.equal(pieces.map(piece=>piece.text).join(''),text);
    assert.ok(pieces.every(piece=>piece.units.length===0&&piece.tones.length===0));
  }
});
