const assert=require("node:assert/strict");
const {readFileSync}=require("node:fs");
const {join}=require("node:path");
const {test}=require("node:test");
const vm=require("node:vm");

const context=vm.createContext({});
for(const file of ["teacher-indicators.js","observation-draft.js","indicator-classification.js"]){
  vm.runInContext(readFileSync(join(__dirname,file),"utf8"),context);
}
const catalog=Array.from(vm.runInContext("teacherIndicators.map(item=>item.id)",context));
const observed=(note,focusIndicatorId="a3-2")=>context.classifyObservation({
  ...context.analyzeSpokenObservation(note),note,focusIndicatorId
});
const examples={
  "a1-1":"仔细观察了教师示范","a1-2":"用自己的话复述了投篮要领",
  "a1-3":"解释了走步的原因","a1-4":"听到口令后停下","a1-5":"举手回答老师的提问",
  "a2-1":"照着老师的示范试做","a2-2":"听完反馈后改用双手接球","a2-3":"把篮球放回筐里",
  "a2-4":"主动帮同伴捡球","a2-5":"练习前检查了器材",
  "a3-1":"用左手完成上篮","a3-2":"传球后移动到了边线的空位","a3-3":"按照顺序轮换",
  "a3-4":"举手要球","a3-5":"场地缩小后改走另一条路线",
  "a4-1":"按老师的指导重新试做","a4-2":"说出了自己的失误原因","a4-3":"点评同伴的投篮动作",
  "a4-4":"分享了自己试过的练习方法","a4-5":"失误后深呼吸再继续",
  "b1-1":"本周在校锻炼三次","b1-2":"这次实际锻炼了十五分钟",
  "b2-1":"完成两组折返跑","b2-2":"参加了排球训练","b2-3":"与同学一起踢毽子",
  "b2-4":"跟着视频做操","b3-1":"和同学一起跑步","b3-3":"参加了大课间",
  "b4-1":"今天跑操按时签到","b4-3":"针对体测练习立定跳远",
  "c1-1":"第二节替补上场","c1-2":"比赛中抢断一次","c1-3":"教学赛中传球后跑位",
  "c1-4":"服从了裁判的判罚","c1-5":"赛后主动和对手握手",
  "c2-1":"本轮担任裁判","c2-2":"判定对方走步并做出裁判手势","c2-3":"场上有人跌倒时叫停比赛",
  "c3-1":"担任计时员","c3-2":"认真记录比分","c3-3":"向裁判报告设备故障",
  "c4-1":"到场观赛","c4-2":"观看了比赛回放","c4-3":"在看台为双方鼓掌",
  "c4-4":"看完比赛片段后指出了一次队员的选择"
};

test("每个教师端指标都有对应课堂事实的演示样例",()=>{
  assert.deepEqual(Object.keys(examples),catalog);
  for(const [id,note] of Object.entries(examples))
    assert.deepEqual(Array.from(observed("8号，"+note+"。").indicatorIds),[id],id+" "+note);
});

test("记录可涉及多个指标，不能从任务卡或一句评价推测行为",()=>{
  const mixed=observed("16号，跑位接应，随后主动帮同伴捡球。");
  assert.deepEqual(Array.from(mixed.indicatorIds),["a3-2","a2-4"]);
  for(const note of ["8号，表现很好。","8号，我不确定他是否帮同学捡球。","8号，老师要求大家保持安全间距。"]){
    assert.deepEqual(Array.from(observed(note).indicatorIds),[]);
  }
  assert.deepEqual(Array.from(observed("8号，没看清是否跑位；他确实扶起了同伴。").indicatorIds),["a2-4"]);
  assert.deepEqual(Array.from(observed("8号，没有按照顺序轮换。").indicatorIds),["a3-3"]);
});

test("机会次数有明确对象时只归该指标，不把多个行为各算一次",()=>{
  const shorthand=observed("8号，本组有5次可判断机会，3次做到。");
  assert.equal(shorthand.countIndicatorId,"a3-2");
  const counted=observed("8号，本组有5次接应机会，3次做到；结束后主动帮同伴拿球。");
  assert.deepEqual(Array.from(counted.indicatorIds),["a3-2","a2-4"]);
  assert.equal(counted.countIndicatorId,"a3-2");
  const uncertain=observed("8号，这组有5次机会，3次做到。另外他主动帮同伴拿球。");
  assert.equal(uncertain.countIndicatorId,null);
  const two=observed("8号，主动帮同伴捡球，又保持安全间距，这组有5次机会，3次做到。");
  assert.equal(two.countIndicatorId,null);
  const absence=context.classifyObservation({mode:"planned",outcome:"absent",note:"请假",focusIndicatorId:"a3-2"});
  assert.deepEqual(Array.from(absence.indicatorIds),[]);
  assert.equal(absence.countIndicatorId,"a3-2");
});

test("已存分类和旧版任务字段各自读回，原记录不改写",()=>{
  const old={indicatorId:"a3-2",note:"8号，主动帮同伴捡球。",mode:"typical"};
  const projected=context.observationClassification(Object.freeze(old));
  assert.deepEqual(Array.from(projected.indicatorIds),["a2-4"]);
  assert.equal(projected.focusIndicatorId,"a3-2");
  const saved=Object.freeze({...old,focusIndicatorId:"a3-2",indicatorId:null,indicatorIds:[]});
  assert.equal(context.observationClassification(saved),saved);
  const marked=context.observationClassification({indicatorId:"a3-2",indicator:"同伴互助",note:"旧手工记录",mode:"typical"});
  assert.deepEqual(Array.from(marked.indicatorIds),["a2-4"]);
  const waiting=context.classifyObservation({role:"队员",opportunity:"本轮未安排",note:"完成接应",focusIndicatorId:"a3-2"});
  assert.deepEqual(Array.from(waiting.indicatorIds),[]);
});
