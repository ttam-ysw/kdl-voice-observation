"""Pinned speech-duration backend/UI repair using the reviewed preview lifecycle.

Only this old/new pair is allowed. The inherited lifecycle retains the maintenance
gate, stop/recheck/backup, new-old-new boot, code-only rollback, five-database and
private configuration equality checks, and protected-site checks. Changed backend
bytes are admitted only by the exact manifests and reviewed input/file allowlist.
"""
import argparse
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import copy

HERE=Path(__file__).resolve().parent
ENGINE_SHA='ab181ee29d17a3e6f22e8f2b8c56e51fbb3da99198f777630a476a95b7f44f34'
PRIOR='47996831a5fea47bbc754d70a6cd71957213f24f55d7b87fb226afb0c40343be'
OLD='c6e0a95f11a055dee5c83dbff4fb9799a2ee28a52a19f0788168c4ee176e9b28'
NEW='83e243ad7c6c37d4bc3ffd59accdfa47aa612d16e2e65c08923dab71c235f38a'
REVIEW_SHA='e639b637f026613b86ebc0a3210b907ffd134215c57ae62105d40b6619033be3'
NODE='/opt/kdl-observe/tools/node-v24.21.0-linux-x64/bin/node'
if hashlib.sha256((HERE/'publish-observation-ui.py').read_bytes()).hexdigest()!=ENGINE_SHA:
    raise RuntimeError('REVIEWED_LIFECYCLE_CHANGED')
spec=importlib.util.spec_from_file_location('batch1_lifecycle',HERE/'publish-observation-ui.py')
ui=importlib.util.module_from_spec(spec);spec.loader.exec_module(ui)
up=ui.up
original_running,original_idle,original_backups=ui.check_running,ui.check_idle,up.sqlite_backups
versions={}

def inputs(root,role):
    value=up.read_json(root/('backend/core-build-manifest.json' if role in ('api','worker') else 'build-manifest.json'))
    v=value.get('inputs',value.get('sourceInputs',value.get('files')))
    return {r['path']:r['sha256'] for r in v} if isinstance(v,list) else v

def changed(a,b):
    return sorted(k for k in a.keys()|b.keys() if a.get(k)!=b.get(k))

def component_root(version,role):
    ref=version['manifest']['components'][role]
    return Path(version['directory'])/'bundle'/ref['home']/ref.get('directory','releases/'+ref['releaseId'])

def check_pair(before,after):
    up.need((before['pin'],after['pin'])==(OLD,NEW),'UNREVIEWED_RELEASE_PAIR')
    review_path=HERE/'voice-duration-review-20261108.json'
    up.need(up.sha(review_path)==REVIEW_SHA,'BATCH1_REVIEW_CHANGED')
    review=up.read_json(review_path)
    up.need(review['oldManifest']==OLD and review['newManifest']==NEW,'REVIEW_VERSION_CHANGED')
    for r in (before,after):
        up.need(r['manifest']['compatibility']['taskExecution']=='external','TASK_EXECUTION_CHANGED')
    up.need(before['manifest']['tuple']['legacy']==after['manifest']['tuple']['legacy'],'LEGACY_FRONTEND_CHANGED')
    for role in ('api','worker','frontend','legacy'):
        roots=[component_root(r,role) for r in (before,after)]
        up.need(changed(*[inputs(root,role) for root in roots])==review['changes'][role]['inputs'],'UNREVIEWED_INPUT:'+role)
        name='release-manifest.json' if role in ('api','worker') else 'frontend-stage.json' if role=='frontend' else 'legacy-stage.json'
        maps=[up.read_json(root/name)['files'] for root in roots]
        up.need([k for k in changed(*maps) if not k.startswith('public/')]==review['changes'][role]['files'],'UNREVIEWED_BYTES:'+role)
    versions.update(old=before,new=after)

def previous_resources(before,config):
    up.need(before['pin']==OLD,'BASE_VERSION_CHANGED')
    pins=ui.BASE_PINS
    names=['preview-interview-punctuation-20261026T161856840815Z-90022c987627']+['preview-observation-'+pin[:16] for pin in pins[1:-1]]
    chain=[ui.describe(up.BASE/'releases'/name,pin) for name,pin in zip(names,pins[:-1])]+[before]
    inherited={}
    for prior,following in zip(chain,chain[1:]):
        block,extra=ui.retained_resources(prior,following,inherited)
        up.need(config.count(block)==1,'PREVIOUS_RESOURCE_RULES_CHANGED')
        inherited.update(extra)
    return inherited,len(chain)-1

def check_running(cfg,version,features):
    # The old and new Nitro packages have distinct sealed hashes; provider state
    # and all other launcher features must remain exactly the original values.
    nitro=up.read_json(Path(version['apiRoot'])/'dist-classroom-nitro/build-manifest.json')['sha256']
    original_running(cfg,version,{**features,'nitroSha256':nitro})

def check_idle():
    original_idle()
    with up.readonly_database(up.DATA/'online-interviews.sqlite') as db:
        for table in ('interview_speech_operations','interview_classification_jobs','interview_followup_jobs'):
            up.need(not any(json.loads(row[0]).get('state',json.loads(row[0]).get('status'))=='running'
                            for row in db.execute('SELECT data FROM '+table)),'RUNNING_INTERVIEW_OPERATION:'+table)

def verify_derived_row(original,derived,method="pcm-speech-support-aligned-final-v2"):
    """Allow only new, source-bound acoustic caches on the rehearsal copy.

    Original text/audio/identities, all older readings and reviews are compared as
    full JSON. Revision advances exactly once per newly measured original turn.
    This allowance is never used for the live five-database equality check.
    """
    restored=copy.deepcopy(derived);added=0
    up.need(len(original['turns'])==len(restored['turns']),'REHEARSAL_TURNS_CHANGED')
    for old,new in zip(original['turns'],restored['turns']):
        if new.get('readings')==old.get('readings'):continue
        previous=old.get('readings',[]);current=new.get('readings',[])
        up.need((previous or old.get('quality') is None) and len(current)==len(previous)+1
                and current[:-1]==previous,'REHEARSAL_EXISTING_QUALITY_CHANGED')
        reading=current[-1]
        up.need(reading['method']==method and old.get('audio')
                and reading['startMs']==old['audio']['startMs'] and reading['endMs']==old['audio']['endMs']
                and [x['id'] for x in reading['sources']]==old['chunkIds']
                and all(up.SHA256.fullmatch(x['sha256']) for x in reading['sources']), 'REHEARSAL_READING_SOURCE_CHANGED')
        up.need(0<=reading['effectiveVoiceMs']<=reading['endMs']-reading['startMs'],'REHEARSAL_DURATION_INVALID')
        if method=='pcm-speech-support-aligned-final-v2':
            proof=reading['durationEvidence']
            up.need(proof['supportWindowMs']==96 and proof['voicedMs']>=0 and proof['adjacentUnvoicedMs']>=0
                    and proof['excludedMs']>=0 and proof['voicedMs']+proof['adjacentUnvoicedMs']==reading['effectiveVoiceMs']
                    and proof['excludedMs']+reading['effectiveVoiceMs']==reading['samples']/16,'REHEARSAL_DURATION_EVIDENCE_INVALID')
        up.need(new['quality']=={k:reading[k] for k in ('clear','overlap','stable','effectiveVoiceMs')},'REHEARSAL_READING_QUALITY_MISMATCH')
        for key in ('quality','readings'):
            if key in old:new[key]=copy.deepcopy(old[key])
            else:new.pop(key,None)
        added+=1
    if restored.get('audioSurvey')!=original.get('audioSurvey'):
        survey=restored.get('audioSurvey')
        up.need('audioSurvey' not in original and original['state']=='completed' and isinstance(survey,dict)
                and survey.get('method')=='pcm-survey-v1' and survey.get('status') in ('ready','partial','unsupported')
                and 0<=survey.get('lastSequence',-1)<=original['lastSequence'],'REHEARSAL_EXISTING_SURVEY_CHANGED')
        del restored['audioSurvey']
    up.need(derived['revision']==original['revision']+added,'REHEARSAL_REVISION_CHANGED')
    restored['revision']=original['revision']
    up.need(restored==original,'REHEARSAL_ORIGINAL_FIELDS_CHANGED')
    return added

def verify_rehearsal(baseline,source,target,method):
    changed_turns=0
    for name in up.DATABASES:
        after=up.logical_database(target/name)
        if after==baseline[name]:continue
        up.need(name=='online-interviews.sqlite','REHEARSAL_UNRELATED_DATABASE_CHANGED')
        expected=copy.deepcopy(baseline[name]);expected['tables']['interviews']=after['tables']['interviews']
        up.need(expected==after,'REHEARSAL_UNRELATED_TABLE_CHANGED')
        with up.readonly_database(source/name) as a,up.readonly_database(target/name) as z:
            before={r[0]:r[1:] for r in a.execute('SELECT id,class_id,author_id,data FROM interviews')}
            after_rows={r[0]:r[1:] for r in z.execute('SELECT id,class_id,author_id,data FROM interviews')}
            up.need(before.keys()==after_rows.keys(),'REHEARSAL_INTERVIEW_SET_CHANGED')
            for key,old in before.items():
                new=after_rows[key];up.need(old[:2]==new[:2],'REHEARSAL_INTERVIEW_OWNER_CHANGED')
                original,derived=json.loads(old[2]),json.loads(new[2])
                changed_turns+=verify_derived_row(original,derived,method)
                for old_turn,new_turn in zip(original['turns'],derived['turns']):
                    if old_turn.get('readings')==new_turn.get('readings'):continue
                    for source_ref in new_turn['readings'][-1]['sources']:
                        saved=a.execute('SELECT metadata FROM interview_chunks WHERE interview_id=? AND id=?',(key,source_ref['id'])).fetchone()
                        up.need(saved is not None,'REHEARSAL_SOURCE_MISSING')
                        meta=json.loads(saved[0])
                        up.need(source_ref=={k:meta[k] for k in ('id','sha256','startMs','endMs')},'REHEARSAL_SOURCE_HASH_CHANGED')
    return changed_turns

def backup_and_rehearse(data,target):
    baseline=original_backups(data,target)
    rehearsal=target.parent/'rehearsal-data'
    shutil.copytree(data,rehearsal)
    helper=HERE/'rehearse-interview-batch1-20261108.mjs'
    review=up.read_json(HERE/'voice-duration-review-20261108.json')
    up.need(up.sha(helper)==review['rehearsalSha256'],'REHEARSAL_CHANGED')
    results=[]
    for index,role in enumerate(('new','old','new')):
        stage_source=target.parent/('rehearsal-before-'+str(index))
        shutil.copytree(rehearsal,stage_source)
        stage_baseline={n:up.logical_database(rehearsal/n) for n in up.DATABASES}
        result=up.run(NODE,str(helper),versions[role]['apiRoot'],str(rehearsal))
        method='pcm-speech-support-aligned-final-v2' if role=='new' else 'pcm-periodicity-aligned-final-v1'
        measured=verify_rehearsal(stage_baseline,stage_source,rehearsal,method)
        results.append({'role':role,**json.loads(result),'appendedReadings':measured,'method':method})
    up.private_json(target.parent/'compatibility-rehearsal.json',{'results':results,'databaseCount':len(baseline),
        'originalFieldsUnchanged':True,'allHistoricalReadingsPreserved':True,'liveDatabaseAllowanceApplied':False})
    return baseline

def configure():
    ui.BASE_PINS=(*ui.BASE_PINS,PRIOR,OLD)
    ui.check_pair=check_pair
    ui.previous_resources=previous_resources
    ui.check_running=check_running
    ui.check_idle=check_idle
    up.sqlite_backups=backup_and_rehearse

def main():
    parser=argparse.ArgumentParser();commands=parser.add_subparsers(dest='action',required=True)
    install=commands.add_parser('install');install.add_argument('--archive',type=Path,required=True);install.add_argument('--archive-sha',required=True)
    commands.add_parser('rollback').add_argument('--receipt',type=Path,required=True)
    args=parser.parse_args();args.base=OLD;args.manifest=NEW
    configure()
    try: print(json.dumps(ui.execute(args)))
    except Exception as error:
        print(json.dumps({'ok':False,'error':up.failure_code(error)}));raise SystemExit(1)

if __name__=='__main__':main()
