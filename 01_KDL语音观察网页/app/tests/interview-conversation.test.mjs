import test from 'node:test';
import assert from 'node:assert/strict';
import {conversationGroups,hasConversationContent} from '../frontend-pilot/src/services/interview-conversation.ts';
import {sameVoice,speakerChoices} from '../frontend-pilot/src/services/interview-speakers.ts';
import {createIflytekResultDecoder} from '../backend/m028-iflytek-realtime.mjs';
const turn=(id,speakerLabel,identity=null)=>({id,speakerLabel,identity,effectiveText:'同一句话',version:1,audio:null});
test('adjacent same identity merges while returning speaker starts a new group; original objects remain untouched',()=>{const rows=[turn('1','connection1:role:1',{kind:'member',id:'m'}),turn('2','connection2:role:2',{kind:'member',id:'m'}),turn('3','connection2:role:1',{kind:'student',id:'s'}),turn('4','connection3:role:1',{kind:'member',id:'m'})];const before=JSON.stringify(rows),groups=conversationGroups(rows);assert.deepEqual(groups.map(g=>g.turns.map(t=>t.id)),[['1','2'],['3'],['4']]);assert.equal(groups[0].id,'1');assert.equal(groups[0].turns[0],rows[0]);assert.equal(JSON.stringify(rows),before);});
test('same text or visible role never identifies unknown voices across connections',()=>{assert.equal(conversationGroups([turn('1','epoch1:role:1'),turn('2','epoch2:role:1')]).length,2);assert.equal(conversationGroups([turn('1','epoch1:role:1'),turn('2','epoch1:role:1')]).length,1);});
test('unrelated identities remain scoped to their original voices',()=>{assert.equal(conversationGroups([turn('1','a',{kind:'unrelated'}),turn('2','b',{kind:'unrelated'})]).length,2);});
test('unassigned manual turns and unrelated people cannot masquerade as a confirmed speaker',()=>{
 assert.equal(conversationGroups([turn('1','待确认声音'),turn('2','待确认声音')]).length,2);
 assert.equal(conversationGroups([turn('1','a'),turn('2','a',{kind:'unrelated'})]).length,2);
});
test('batch suggestions bind only an exact voice in the same recording epoch',()=>{
 const a=turn('1','epoch1:role:1');
 assert.ok(sameVoice(a,turn('2','epoch1:role:1'),false));
 assert.equal(sameVoice(a,turn('2','epoch2:role:1'),false),false);
 assert.equal(sameVoice(turn('1','声音1'),turn('2','声音1'),false),false);
 assert.equal(sameVoice(turn('1','待确认声音'),turn('2','待确认声音'),true),false);
 assert.equal(conversationGroups([turn('1','声音1'),turn('2','声音1')],false).length,2);
});
test('speaker options show the interviewing teacher and numbered assigned students first',()=>{
 const people=speakerChoices([{id:'m',name:'林'},{id:'n',name:'程'}],'m',[{id:'a',name:'小蓝',number:2},{id:'b',name:'小红',number:9}],['a']);
 assert.deepEqual(people.filter(p=>p.primary).map(p=>p.label),['我（访谈老师）','02号 小蓝']);
 assert.deepEqual(people.filter(p=>!p.primary).map(p=>p.key),['member:n','student:b','unrelated','unknown']);
 const reviewing=speakerChoices([{id:'m',name:'林'},{id:'n',name:'程'}],'n',[],[],'m');
 assert.equal(reviewing[0].label,'林（访谈老师）');assert.equal(reviewing[0].primary,true);
 assert.equal(reviewing[1].label,'我（同课观察员）');assert.equal(reviewing[1].primary,false);
});
test('same display name with different stable identities is not merged',()=>{assert.equal(conversationGroups([turn('1','a',{kind:'student',id:'a',name:'同名'}),turn('2','b',{kind:'student',id:'b',name:'同名'})]).length,2);});
test('punctuation and invisible characters do not create display content; short answers, numbers and symbols remain',()=>{
 for(const value of [undefined,'',' ','。','？','...','，！；：、……——','“”《》（）','\u200b。\u2060\ufeff\n\t','\u00a0'])assert.equal(hasConversationContent(value),false,JSON.stringify(value));
 for(const value of ['嗯','好','不','1','０','A','é','نعم','😊','+','3.5','嗯。','你好？！'])assert.equal(hasConversationContent(value),true,value);
});
test('punctuation-only roles are filtered before grouping; source objects and exact punctuation remain untouched',()=>{
 const rows=[{...turn('p0','epoch:role:3'),effectiveText:'。'},{...turn('a','epoch:role:1'),effectiveText:'你刚才看了什么？'},{...turn('p1','epoch:role:3'),effectiveText:'。'},{...turn('p2','epoch:role:4'),effectiveText:'？'},{...turn('b','epoch:role:1'),effectiveText:'再说一说。'}, {...turn('c','epoch:role:2'),effectiveText:'嗯。'}];
 const before=JSON.stringify(rows),groups=conversationGroups(rows);assert.deepEqual(groups.map(g=>g.turns.map(t=>t.id)),[['a','b'],['c']]);assert.equal(groups[0].id,'a');assert.equal(groups[0].turns[0].effectiveText,'你刚才看了什么？');assert.equal(JSON.stringify(rows),before);
});
test('effective human revision can reveal a preserved punctuation result and hides it again without deleting source',()=>{const row={...turn('source','epoch:role:1'),effectiveText:'。',firstFinal:{text:'。'}};assert.deepEqual(conversationGroups([row]),[]);row.effectiveText='好。';assert.equal(conversationGroups([row])[0].turns[0].id,'source');assert.equal(row.firstFinal.text,'。');row.effectiveText='……';assert.deepEqual(conversationGroups([row]),[]);});
test('real decoder reproduces standalone punctuation with inherited roles; display filtering preserves the complete provider event',()=>{
 const decoder=createIflytekResultDecoder({connectionId:'fictional-noise'});
 const frame=(seg,words)=>({msg_type:'result',res_type:'asr',data:{seg_id:seg,cn:{st:{type:'0',bg:1000,ed:2000,rt:[{ws:words.map(cw=>({cw:[cw]}))}]}}}});
 decoder.decode(JSON.stringify(frame(0,[{w:'再说一说',rl:1,wp:'n'}])));
 const input=frame(1,[{w:'。',rl:0,wp:'p'},{w:'好',rl:3,wp:'n'}]),event=decoder.decode(JSON.stringify(input)),only=decoder.decode(JSON.stringify(frame(2,[{w:'？',rl:0,wp:'p'}])));
 assert.deepEqual(event.turns.map(t=>[t.text,t.speakerKey]),[['。','fictional-noise:role:1'],['好','fictional-noise:role:3']]);
 assert.equal(only.turns[0].startMs,null);assert.equal(only.turns[0].speakerKey,'fictional-noise:role:3');
 const before=JSON.stringify([event,only]),rows=[...event.turns,...only.turns].map((t,i)=>({...turn(String(i),t.speakerKey),effectiveText:t.text}));
 assert.deepEqual(conversationGroups(rows).map(g=>g.turns.map(t=>t.effectiveText)),[['好']]);assert.equal(JSON.stringify([event,only]),before);assert.deepEqual(event.raw,input);
});
