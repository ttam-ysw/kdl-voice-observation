// 演示页只分析教师口述的行为。任务卡提供简写次数的上下文，不能代替行为证据。
const behaviorCues = {
  "a1-1": /专注观察|仔细观察.{0,6}示范|看完示范.{0,12}(指出|辨认|指出了)|盯着.{0,6}示范/,
  "a1-2": /复述|用自己的话.{0,8}(要领|要点)|说出.{0,6}(动作要领|技术要点)/,
  "a1-3": /(解释|说明|说出|说清|指出).{0,12}(违例原因|为什么.{0,4}犯规|规则依据|走步的原因)|判断.{0,8}是否合规/,
  "a1-4": /(听到|听见|按照|听从).{0,5}(哨声|哨音|口令|指令).{0,10}(开始|停|集合|出发|站|跑|换)/,
  "a1-5": /(回答|回应).{0,8}(提问|问题)|举手.{0,7}(发言|回答)/,
  "a2-1": /模仿.{0,10}(动作|示范|老师)|照着.{0,8}(示范|动作)|跟着.{0,5}示范.{0,6}(做|练)/,
  "a2-2": /(反馈|纠正|提醒|建议).{0,14}(改了|改成|调整|改用|放低|屈膝)|重新调整.{0,6}(动作|手型|步幅|节奏)|调整.{0,6}(手型|步幅|出手角度).{0,6}(再|重)/,
  "a2-3": /(取用|选择|摆放|收拾|收好|归还|整理|放回).{0,7}(器材|篮球|跳绳|垫子|标志桶|标志碟)|把.{0,5}(球|器材|跳绳|标志桶).{0,5}(放回|归还|摆好)/,
  "a2-4": /(帮助|协助|照顾|搀扶|扶起|扶住|安慰|鼓励|主动帮|帮了|帮|教会|教).{0,7}(同伴|队友|同学|伙伴)|给.{0,6}(同伴|队友|同学).{0,8}(示范|捡|递水|讲解)|陪.{0,5}(同伴|队友|同学|他|她).{0,4}(再练|练习|练了)/,
  "a2-5": /热身|安全间距|保持.{0,5}(距离|间距)|拉开.{0,4}间距|注意安全|检查.{0,6}(器材|场地|鞋带)|避开.{0,6}(碰撞|障碍)|不适.{0,8}(停|报告)|系紧鞋带/,
  "a3-1": /(完成|使出|运用|做出|尝试|练习|使用).{0,7}(上篮|跳投|运球|变向|传球动作|单摇|垫球)|运球.{0,5}(过人|绕杆)|投中|投篮命中/,
  "a3-2": /接应|跑位|跑向.{0,6}空位|跑到.{0,6}空位|移[动到].{0,8}空位|跑出.{0,5}空[位当]|补位|挡拆|掩护|传切|二过一|空切|协防|给.{0,5}队友传球/,
  "a3-3": /遵守.{0,6}(规则|约定|顺序)|按.{0,5}(顺序|约定).{0,7}(轮换|排队|换位|练习)|插队|抢跑|越过.{0,4}边界|未经允许.{0,4}越线/,
  "a3-4": /(喊|叫|招呼|示意|呼叫|告诉|提醒).{0,6}(队友|同伴|同学).{0,7}(传球|要球|接球|接应|换位|补位|防守|跑位|空位)|举手.{0,4}要球|喊.{0,5}(我来|传给我|我空了|我有空位)/,
  "a3-5": /(人数|场地|规则|防守|路线).{0,6}(变了|变化|改变|缩小|被堵).{0,12}(改变|改为|改用|调整|换)|改走.{0,4}路线/,
  "a4-1": /(听取|接受).{0,5}(指导|建议)|按.{0,6}(指导|建议|纠正).{0,8}(重做|再试|试做|再练|练习)/,
  "a4-2": /反思|反省|回顾自己|我.{0,15}(下次|下一次).{0,8}(要|先|想|会)|说出.{0,6}(失误原因|自己的不足)/,
  "a4-3": /(评价|点评).{0,6}(同伴|同学|队友)|给.{0,6}(同伴|同学|队友).{0,8}(反馈|改进建议)|指出.{0,6}(同伴|队友).{0,8}(问题|不足)/,
  "a4-4": /分享.{0,9}(经验|方法|诀窍|窍门)|向.{0,6}(大家|全组).{0,8}(介绍|讲解).{0,5}(做法|方法)/,
  "a4-5": /调整情绪|调节情绪|平复.{0,4}(心情|情绪)|深呼吸.{0,8}(继续|重新|冷静)|冷静下来.{0,8}(重新|继续)/,
  "b1-1": /(本周|这周|一周).{0,12}(锻炼|参加课间跑).{0,4}[一二两三四五六七八九十\d]次/,
  "b1-2": /(实际|持续|累计|共|连续)?(锻炼|活动|慢跑|跑步|跳绳)了?约?[\d一二两三四五六七八九十半]+(分钟|小时)/,
  "b2-1": /慢跑|折返跑|平板支撑|俯卧撑|仰卧起坐|平衡练习|力量练习/,
  "b2-2": /(参加|参与|进行|完成|练了|练习).{0,6}(篮球|排球|足球|羽毛球|乒乓球).{0,3}(练习|训练|活动)|打了.{0,5}(篮球|排球|羽毛球|乒乓球)/,
  "b2-3": /踢毽子|踢毽球|跳皮筋|滚铁环|跳长绳|拔河|抖空竹/,
  "b2-4": /跟着.{0,6}(视频|屏幕|手机|投影).{0,8}(练|做|跳)|视频跟练/,
  "b3-1": /(和|跟|与).{0,5}(同伴|同学|队友).{0,4}(一起|结伴).{0,6}(锻炼|跑步|练球|慢跑|跳绳)/,
  "b3-3": /(参加|参与|加入|完成).{0,5}(大课间|课间操|校队集训|学校跑操|社团锻炼)/,
  "b4-1": /(大课间|课间操|跑操|集体锻炼).{0,6}(签到|出勤|实到|请假|缺席|豁免)|按时签到.{0,6}(跑操|课间操)/,
  "b4-3": /(针对|为|备战).{0,5}(体测|体质测试).{0,10}(练|跑|跳)|体测项目练习/,
  "c1-1": /替补上场|轮换上场|实际出场|上场.{0,5}(分钟|参赛)|参加了.{0,5}(校赛|校内比赛|教学赛)/,
  "c1-2": /比赛.{0,12}(得分|进球|命中|抢断|投中)|命中.{0,4}(罚球|三分球)/,
  "c1-3": /比赛.{0,8}(支援|传接|协作)|赛中.{0,8}(支援|传接|协作)/,
  "c1-4": /尊重判罚|服从.{0,4}判罚|承认.{0,4}(犯规|违例)|比赛.{0,6}(犯规|违例)/,
  "c1-5": /赛后.{0,7}(握手|致意)|与对手握手|尊重对手|落后.{0,8}(鼓励队友|坚持比赛)/,
  "c2-1": /担任.{0,5}裁判|轮值.{0,3}裁判|执裁.{0,5}[场次节]/,
  "c2-2": /判罚|判定.{0,6}(走步|违规|违例|犯规|出界)|(出界|犯规|走步)判定|吹罚|裁判手势/,
  "c2-3": /(暂停|叫停|恢复|中止).{0,4}比赛|处理.{0,6}(争议|场上冲突)/,
  "c3-1": /轮值.{0,6}(记分|计分|计时|器材岗)|担任.{0,4}(记分员|计分员|计时员|设备员)/,
  "c3-2": /记录比分|核对比分|登记.{0,4}(得分|比分)|按表计时|更新记分牌|交接比赛器材/,
  "c3-3": /(计时|记录台|器材岗|记分台).{0,10}(交接|报告问题|报告故障)|向裁判报告.{0,6}(故障|设备问题)/,
  "c4-1": /参加.{0,6}观赛|观看.{0,6}[场次]比赛|到场观赛/,
  "c4-2": /观看.{0,8}(直播|回放|比赛录像)|现场观赛|看了.{0,5}(比赛录像|比赛直播)/,
  "c4-3": /文明观赛|观赛.{0,9}(礼貌|不干扰|鼓掌|不喝倒彩)|在看台.{0,8}(鼓掌|保持安静)/,
  "c4-4": /观赛后.{0,12}(说出|指出|解释)|看完.{0,7}(比赛|回放|片段).{0,9}(说出|指出|解释)/
};
const practiceToMatch = {"a3-1":"c1-2","a3-2":"c1-3","a3-3":"c1-4"};
const observationFocusId = record => Object.hasOwn(record,"focusIndicatorId") ? record.focusIndicatorId : record.indicatorId;
function countShorthand(note){
  const remainder=note.replace(/[零〇一二两三四五六七八九十百\d]+号/g,"")
    .replace(/可判[断定]|看到了?|观察到?|这?一组|本组|该组|这[轮组次]|其中|一共|做到了?|完成|独立|提示后|提醒后|成功|没有|没能|未能|未做到|机会|尝试|有效|实际|本轮|本次|总共|分别|[在有共次个了中是的又后未没及和]/g,"")
    .replace(/[\s\d零〇一二两三四五六七八九十百，。；、,.;：:／/]/g,"");
  return remainder==="";
}
const uncertainBehavior=/没看清|没看全|没看到是否|无法判断|不确定|不清楚|可能|好像|如果|不知道是否|没(?:有)?看(?:清|到)|拿不准|不知(?:道)?有没有/;
const instructionOnly=/^(?:[零〇一二两三四五六七八九十\d]+号[，,、：:\s]*)?(?:请|下次要|应该|老师(?:让|要求|提醒)|教师(?:让|要求|提醒))/;
function classifyObservation(record, focusId=observationFocusId(record)){
  const note=String(record.note||"").trim();
  if(record.role&&["已安排，尚未轮到","本轮未安排"].includes(record.opportunity))
    return {focusIndicatorId:focusId||null,indicatorIds:[],indicatorId:null,countIndicatorId:null};
  const ids=new Set();
  const countedIds=new Set();
  let separateShorthand=false;
  // 子句内的“没看清”不能盖过另一句已看清的行为。
  for(const sentence of note.split(/[。！？!?；;\n]|另外|此外/)){
    const localIds=new Set();
    let matchContext=Boolean(record.role);
    for(const part of sentence.split(/[，,]/)){
      const clause=part.replace(/\s/g,"");
      if(!clause||uncertainBehavior.test(clause)||instructionOnly.test(clause))continue;
      if(/教学赛|校内赛|校赛|比赛中|比赛时|赛中|赛场上/.test(clause))matchContext=true;
      if(/练习中|练习时|回到练习/.test(clause))matchContext=false;
      for(const [id,cue] of Object.entries(behaviorCues)){
        if(!cue.test(clause))continue;
        if(id==="c2-2" && /(?:尊重|服从).{0,4}判罚/.test(clause) && !/吹罚|裁判手势/.test(clause))continue;
        if(id==="a3-2" && behaviorCues["a3-4"].test(clause) && !/自己.{0,4}(跑|补|接)|随后.{0,4}(跑|补|接)/.test(clause))continue;
        const observedId=matchContext&&practiceToMatch[id]?practiceToMatch[id]:id;
        ids.add(observedId);
        localIds.add(observedId);
      }
    }
    if(record.mode==="planned"&&/[次](?:可判断|可判定|有效|接应|观察|机会|做到)|机会.{0,7}次/.test(sentence.replace(/\s/g,""))){
      for(const id of localIds)countedIds.add(id);
      if(!localIds.size && countShorthand(sentence))separateShorthand=true;
    }
  }
  const planned=record.mode==="planned";
  const unavailable=["unobserved","notReached","badFrame","absent"].includes(record.outcome);
  if(!unavailable&&!ids.size&&planned&&countShorthand(note)&&focusId)ids.add(focusId);
  const indicatorIds=[...ids];
  let countIndicatorId=null;
  if(planned){
    if(unavailable)countIndicatorId=focusId||null;
    else if(countedIds.size===1&&!separateShorthand)countIndicatorId=[...countedIds][0];
    else if(indicatorIds.length===1&&(!separateShorthand||indicatorIds[0]===focusId))countIndicatorId=indicatorIds[0];
  }
  return {focusIndicatorId:focusId||null,indicatorIds,indicatorId:indicatorIds[0]||null,
    countIndicatorId};
}
// 旧版的 indicatorId 一律是任务重点，读旧记录时用原话还原实际分类。
function observationClassification(record){
  if(Array.isArray(record.indicatorIds))return record;
  const result=classifyObservation(record);
  const mark=String(record.indicator||"").trim();
  if(!mark||result.indicatorIds.length)return result;
  const legacy=teacherIndicators.find(item=>[item.id,item.label,item.id+" "+item.label].includes(mark));
  return legacy?{...result,indicatorIds:[legacy.id],indicatorId:legacy.id,
    countIndicatorId:record.mode==="planned"?legacy.id:null}:result;
}
