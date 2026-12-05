"""Planning consistency only: no runtime engine, model requests or real records."""
import hashlib, json, re, sys
from datetime import datetime, timezone
from pathlib import Path

BASE=Path(__file__).resolve().parent
ROOT=BASE.parents[2]
def read(path): return json.loads(path.read_text(encoding='utf-8-sig'))
def digest(path): return hashlib.sha256(path.read_bytes()).hexdigest()
config=read(BASE/'阶段规则与任务库草案.json')
old=read(BASE/'history/阶段规则与任务库草案-v1.0.json')
old_verification=read(BASE/'history/规划核验-v1.0.json')
rules_path=Path(config['source']['rulesPath'])
rules=read(rules_path)
checks=[]
def ck(name,ok,details=None):checks.append({'name':name,'passed':bool(ok),'details':details})

ck('现行分析规则版本与指纹保持',rules['version']==config['source']['rulesVersion'] and digest(rules_path)==config['source']['rulesFileSha256'])
indicators={i['id']:i for i in config['indicators']}
source={i['id']:i for i in rules['indicators']}
ck('35项指标未增删或重编号',len(indicators)==35 and set(indicators)==set(source) and not {'U012','U016','U032'}&set(indicators))
ck('指标名称领域维度与来源一致',all(all(i[k]==source[id][k] for k in ['name','domain','dimension']) for id,i in indicators.items()))
ck('35项映射七阶段21任务与来源约束未改变',all(config[k]==old[k] for k in ['source','indicators','phases','tasks','facts','evidenceKinds']))
phase_ids={p['id'] for p in config['phases']}; task_ids={t['id'] for t in config['tasks']}
ck('阶段任务引用完整',len(phase_ids)==7 and len(task_ids)==21 and all(set(i['promptPhases'])<=phase_ids and set(i['taskIds'])<=task_ids for i in indicators.values()) and all(set(t['relatedIndicatorIds'])<=set(indicators) and set(t['promptPhases'])<=phase_ids for t in config['tasks']))
ck('任务与指标双向引用一致',all(t['id'] in indicators[i]['taskIds'] for t in config['tasks'] for i in t['relatedIndicatorIds']) and all(i['id'] in next(t['relatedIndicatorIds'] for t in config['tasks'] if t['id']==tid) for i in indicators.values() for tid in i['taskIds']))
ck('覆盖仅四态且不混入处理机会状态',set(config['coverageStates'])=={'NO_RELATED_RECORD','RELATED_ONLY','HAS_EVALUABLE_EVIDENCE','SUFFICIENT_EVIDENCE'} and not set(config['coverageStates']) & set(config['coverageModel']['opportunityStates']+config['coverageModel']['analysisStates']+config['coverageModel']['reviewFlags']))
ck('单条证据枚举保持',config['coverageModel']['evidenceStates']==['determinable','insufficient','not_recorded','not_applicable'])
ck('事实涉及与正式评价分开',config['stateRules']['retainedRelatedFactsContributeToInvolvement'] and not config['stateRules']['retainedFactsAloneContributeToOfficialCoverage'] and not config['stateRules']['neutralAloneDeterminesEvaluationUse'])
ck('充分性不自动推定',config['coverageModel']['sufficiency']['automaticThreshold'] is None and config['coverageModel']['sufficiency']['singleItemSufficientFlagIsNotScopeConfirmation'])
ck('未处理不冒充无记录且机会不覆盖已有材料',config['stateRules']['pendingOrUnresolvedNeverMeansConfirmedAbsence'] and config['stateRules']['pendingNeverErasesExistingEvidence'] and config['stateRules']['opportunityStateNeverOverwritesCoverageState'])
examples=read(BASE/'覆盖状态样例.json')
case_checks=[]
for c in examples['cases']:
    x=c['input']; expected=c['expected']
    counts=[x[k] for k in ['related_record_count','context_only_record_count','candidate_evidence_count','confirmed_evaluable_evidence_count']]
    valid=all(type(n) is int and n>=0 for n in counts) and x['context_only_record_count']<=x['related_record_count']
    valid &= not (x['candidate_evidence_count'] or x['confirmed_evaluable_evidence_count']) or x['related_record_count']>0
    state=('SUFFICIENT_EVIDENCE' if x['scoped_sufficiency_valid'] else 'HAS_EVALUABLE_EVIDENCE') if x['confirmed_evaluable_evidence_count']>0 else 'RELATED_ONLY' if x['related_record_count']>0 else 'NO_RELATED_RECORD'
    absent=state=='NO_RELATED_RECORD' and x['analysis_state']=='COMPLETE' and not x['review_flags']
    valid &= x['analysis_state'] in config['coverageModel']['analysisStates'] and x['opportunity_state'] in config['coverageModel']['opportunityStates'] and set(x['review_flags'])<=set(config['coverageModel']['reviewFlags'])
    case_checks.append({'id':c['id'],'passed':bool(valid and state==expected['coverage_state'] and absent==expected['may_assert_no_related_record']),'scope':'抽象设计输入与文字标准的映射一致性，非产品运行验证'})
ck('22个虚构设计样例一致',len(case_checks)==22 and all(c['passed'] for c in case_checks),case_checks)
ck('旧未来场景保留并扩展至24项',config['validationScenarios'][:len(old['validationScenarios'])]==old['validationScenarios'] and len(config['validationScenarios'])==24 and len({s['id'] for s in config['validationScenarios']})==24)
questions=read(BASE/'JEV-U031四题问题.json')
ck('JEV四个独立问题结构正确',list(questions)==['U031_Q1_involvement','U031_Q2_evidence_status','U031_Q3_direction','U031_Q4_external_factors'] and [q['type'] for q in questions.values()]==['noul','choice','choice','choice'] and all('U031' in q['instructions'] and '独立' in q['instructions'] for q in questions.values()))
ck('JEV证据状态沿用四枚举',set(questions['U031_Q2_evidence_status']['criteria'])==set(config['coverageModel']['evidenceStates']))
ck('JEV方向区分中性与无法评价',set(questions['U031_Q3_direction']['criteria'])=={'support','reverse','neutral','not_evaluable'})
ck('外因未记录与限制归因分开',set(questions['U031_Q4_external_factors']['criteria'])=={'limits_attribution','present_without_established_limit','not_recorded','uncertain'})
ck('JEV不单靠Q1丢记录或直写旧协议',config['jevPilot']['q1AloneMustNotDiscardOtherAnswers'] and config['jevPilot']['questionsAreIndependentInSameRequest'] and not config['jevPilot']['legacySchemaDirectWriteAllowed'] and not config['jevPilot']['coverageGeneratedByModel'])
ck('无新模型调用或运行实现声明',config['status']=='PROPOSED_NOT_RUNTIME' and config['jevPilot']['status']=='PLANNED_NOT_RUN_WITH_NEW_QUESTIONS' and examples['type']=='PLANNING_EXAMPLES_NOT_RUNTIME_TESTS' and config['scheduling']['modelCallsPerReminderRefresh']==0 and not config['guardrails']['newLiveCrossBorderTransferEnabled'])
docs=['总体项目计划.md','覆盖与证据状态标准.md','JEV试点与四题调用设计.md','指标观察时机表.md','数据流与合规核验.md']
broken=[]
for name in docs:
    for target in re.findall(r'\]\(([^)]+)\)',(BASE/name).read_text(encoding='utf-8-sig')):
        if target.startswith(('http://','https://','#')):continue
        dest=Path(target) if re.match(r'^[A-Za-z]:[/\\]',target) else BASE/target
        if not dest.exists():broken.append({'document':name,'target':target})
ck('当前交付文档链接可解析',not broken,broken)
old_hashes={Path(f['path'].replace('\\','/')).name:f['sha256'] for f in old_verification['files']}
ck('v1.0计划与配置原样留存',all(digest(BASE/'history'/(Path(n).stem+'-v1.0'+Path(n).suffix))==old_hashes[n] for n in ['总体项目计划.md','阶段规则与任务库草案.json']))
ck('时机表与原法律核验原样保留',all(digest(BASE/n)==old_hashes[n] for n in ['指标观察时机表.md','数据流与合规核验.md']),'仅验证原文件未改变，本轮未重新核验法律时效或实际供应商条件。')
workflow=read(ROOT/'.co-creation/workflow.json')
g=workflow['currentGoal']
history=workflow['goalHistory']
if isinstance(history,dict):history=list(history.values())
m025=next(item for item in history if item['id']=='M025')
ck('M025旧验收与策略保持',m025['stage']=='ACCEPTED' and m025['gatePolicyVersion']==3)
ck('仍为M026规划修订未启动后续目标',g['id']=='M026' and g['gatePolicyVersion']==4 and g['iteration']==2)
dependencies=docs+['阶段规则与任务库草案.json','覆盖状态样例.json','JEV-U031四题问题.json','核验规划.py']
report={'type':'PLANNING_ARTIFACT_VERIFICATION','version':'1.1','goalId':'M026','checkedAt':datetime.now(timezone.utc).isoformat(),'passed':all(c['passed'] for c in checks),'checksPassed':sum(c['passed'] for c in checks),'checksTotal':len(checks),'checks':checks,'designCases':len(case_checks),'futureRuntimeScenarios':len(config['validationScenarios']),'newModelCalls':0,'limitations':['仅核验规划、问题配置和抽象设计样例；不是产品运行、模型效果、教师验收或上线验证。','v1.0法律核验文件未改，本轮没有重新作法律时效或供应商处理条件核验。'],'files':[{'path':str((BASE/n).relative_to(ROOT)),'sha256':digest(BASE/n)} for n in dependencies]}
(BASE/'规划核验.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n',encoding='utf-8')
sys.stdout.reconfigure(encoding='utf-8')
print(json.dumps({'passed':report['passed'],'checksPassed':report['checksPassed'],'checksTotal':len(checks),'designCases':len(case_checks),'failed':[c for c in checks if not c['passed']]},ensure_ascii=False))
if not report['passed']:sys.exit(1)
