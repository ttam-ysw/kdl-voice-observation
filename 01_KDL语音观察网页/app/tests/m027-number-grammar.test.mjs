import test from 'node:test';
import assert from 'node:assert/strict';
import { inspectRecord, matchSubjectPrefix, findSubjectMentions } from '../fusion/record-grammar.mjs';

const roster = (...names) => names.map((name,index) => ({ id:'subject-'+index, name }));
for (const names of [['7','12'],['07','012'],['7号','12号']]) {
  for (const text of ['7号和12号都主动提醒同伴接球。','七号和十二号都主动提醒同伴接球。']) {
    test('number aliases split parallel subjects: '+names.join('/')+' '+text, () => {
      const subjects = roster(...names), before = JSON.stringify(subjects), result = inspectRecord(text,subjects);
      assert.equal(result.kind,'parallel_subjects');
      assert.deepEqual(result.checks,{ missingSubject:false, suspectedAsrError:false, multipleSubjects:true });
      assert.deepEqual(result.units.map(u=>u.subjectId),['subject-0','subject-1']);
      assert.deepEqual(result.units.map(u=>u.text),text.startsWith('七')
        ? ['七号主动提醒同伴接球。','十二号主动提醒同伴接球。']
        : ['7号主动提醒同伴接球。','12号主动提醒同伴接球。']);
      assert.equal(JSON.stringify(subjects),before);
    });
  }
}
test('complete numbered clauses retain different subjects and predicates', () => {
  const result = inspectRecord('七号传球后跑向空位，十二号接球前抬头观察。',roster('07','12'));
  assert.equal(result.kind,'independent_clauses');
  assert.deepEqual(result.units,[{subjectId:'subject-0',text:'七号传球后跑向空位'}, {subjectId:'subject-1',text:'十二号接球前抬头观察'}]);
});
for (const [names,text] of [[['1','7'],'12号接球。'],[['7','12'],'17号传球。'],[['2'],'十二号传球。']]) {
  test('whole numeric boundary: '+names.join('/')+' '+text, () => {
    assert.equal(matchSubjectPrefix(text,roster(...names)),null);
    assert.deepEqual(findSubjectMentions(text,roster(...names)),[]);
    assert.equal(inspectRecord(text,roster(...names)).checks.missingSubject,true);
  });
}
test('matching consumes full suffix, including whitespace and fullwidth digits', () => {
  const result = matchSubjectPrefix('０７ 号主动接应',roster('7'));
  assert.equal(result.length,4); assert.equal(result.text,'０７ 号'); assert.equal(result.subject.id,'subject-0');
});
test('Chinese tens, hundreds and digit-by-digit numbers are exact aliases', () => {
  for (const [name,text] of [['21','二十一号传球'],['102','一百零二号传球'],['12','一二号传球']])
    assert.equal(matchSubjectPrefix(text,roster(name))?.subject?.id,'subject-0');
});
test('team-qualified equal numbers remain ambiguous when only number is spoken', () => {
  const subjects = roster('蓝07','红07','12'), result = inspectRecord('7号和12号都主动接应。',subjects);
  const match = matchSubjectPrefix('七号接应',subjects);
  assert.equal(match.subject,null); assert.equal(match.ambiguous,true);
  assert.deepEqual(match.candidates.map(s=>s.name),['蓝07','红07']);
  assert.equal(result.units.length,0); assert.equal(result.ambiguities.length,1);
  assert.match(result.note,/多个所选对象/);
});
test('spoken team prefix resolves only that same team, including traditional characters', () => {
  const subjects=roster('蓝07','红07');
  assert.equal(matchSubjectPrefix('蓝队七号接应',subjects).subject.name,'蓝07');
  assert.equal(matchSubjectPrefix('紅隊７號接应',subjects).subject.name,'红07');
  assert.equal(matchSubjectPrefix('绿队7号接应',subjects),null);
  assert.deepEqual(findSubjectMentions('绿队7号接应',subjects),[]);
});
test('unqualified number does not override a second qualified candidate', () => {
  assert.equal(matchSubjectPrefix('7号接应',roster('7','蓝07')).ambiguous,true);
  assert.equal(matchSubjectPrefix('7号接应',roster('7','07')).ambiguous,true);
});
test('unique team number can match a spoken bare number without rewriting the team name', () => {
  const result=inspectRecord('7号和12号都主动接应。',roster('蓝07','红12'));
  assert.deepEqual(result.units.map(u=>u.text),['7号主动接应。','12号主动接应。']);
});
for (const text of ['7次传球成功。','七次传球成功。','7名同学参与。','7米外接球。','7.5米外接球。']) {
  test('counts and distances are not numbered subjects: '+text, () => {
    assert.equal(matchSubjectPrefix(text,roster('7')),null);
    assert.deepEqual(findSubjectMentions(text,roster('7')),[]);
  });
}
for (const text of [
  '7号和12号相互传球，连续完成五次配合。',
  '7号与12号分别传球和射门。',
  '7号和12号共同完成练习。',
  '7号和12号合作完成练习。',
  '7号和12号轮流接球。',
  '7号传球，他随后回防。',
  '7号传球，随后主动接应。',
  '7号传球，7号主动接应。',
  '7号把球传给12号。',
  '7号和12号与17号都主动接应。',
  '7号和12号传球，17号负责接应。',
]) {
  test('no unsupported distribution or pronoun resolution: '+text, () =>
    assert.equal(inspectRecord(text,roster('07','12')).units.length,0));
}
test('later ambiguous clause prevents automatic independent-clause split', () => {
  const result=inspectRecord('12号传球，7号主动接应。',roster('12','蓝07','红07'));
  assert.equal(result.units.length,0); assert.equal(result.ambiguities.length,1);
});
test('ambiguous object mention also leaves independent clauses for manual review', () => {
  const result=inspectRecord('12号把球传给7号，13号主动接应。',roster('12','13','蓝07','红07'));
  assert.equal(result.units.length,0); assert.equal(result.ambiguities.length,1);
});
test('longer personal names retain precedence without changing original text', () => {
  const result=inspectRecord('小明和小红都完成传球。',roster('小','小明','小红'));
  assert.deepEqual(result.units.map(u=>u.subjectId),['subject-1','subject-2']);
  assert.deepEqual(result.mentioned,['subject-1','subject-2']);
});

for(const text of ['7号主动提醒同伴接球。','七号把球传给十二号。','在3对3比赛中，7号跑向空位。','场地缩小后，7号改变跑动路线。','7号传球后向前跑动，随后举手接应。'])
  test('record-level attribution uses explicit actor: '+text,()=>assert.equal(inspectRecord(text,roster('7','12')).subjectId,'subject-0'));
for(const text of ['17号主动接应。','连续两次向空位接应。','7次传球成功。','7号和17号都接应。','7号传球，17号射门。','7号传球，他随后回防。','7号和12号相互传球。','7号传球�'])
  test('no attribution for missing, unknown, ambiguous or relationship subjects: '+text,()=>assert.equal(inspectRecord(text,roster('7','12')).subjectId,null));
test('shared scene is retained in both automatically split units',()=>{
  const r=inspectRecord('在传球练习中，7号和12号都提醒同伴接球。',roster('7','12'));
  assert.equal(r.units.length,2);assert.ok(r.units.every(u=>u.text.startsWith('在传球练习中，')));assert.equal(r.subjectId,null);
});
