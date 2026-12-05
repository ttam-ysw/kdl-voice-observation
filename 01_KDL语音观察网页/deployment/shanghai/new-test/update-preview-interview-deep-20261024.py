#!/usr/bin/env python3
"""Pinned deep interview fix; execution requires a fresh closed-page confirmation and exact occupancy fingerprints.

The exact abandoned occupancy remains intact. New captures, changed source
records or active cloud operations block the update. No lease or audio is deleted.
"""
import argparse
import datetime as dt
import importlib.util
import json
import hashlib
import os
from pathlib import Path
import re
import shutil
import socket

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('activation',HERE/'activate-preview-iflytek-20261024.py')
act=importlib.util.module_from_spec(spec);spec.loader.exec_module(act)
up=act.up
OLD_MANIFEST='d249fe65aa1305198f727be14dc08186b60fe06232a61b922128ba8a763bf1ec'
NEW_MANIFEST='973af9016216770be427f7d18a1738760229eec3576361263bf50b6f96b4624e'
ARCHIVE_SHA='272fce4aba7a7fe9ce2113aea6eb90960bfe32305fc806c88fa71b654f25c1df'

CLOSED_CAPTURE_SHA='740a06729c54810be45dbe3cbac9d98e195c65528280d1a95f160be90d703d65'
CLOSED_STREAM_SHA='44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a'
CLOSED_STREAM_SOURCE_SHA='936da276ec61858cde1ebbc39f5e9146e39293275500b020008cfb27868e12cd'
FRONTEND_CHANGES={
    'frontend-pilot/src/components/InterviewCapturePanel.vue',
    'frontend-pilot/src/local-interview.ts',
    'frontend-pilot/src/services/local-interview-export.ts',
    'frontend-pilot/src/services/interview-failure.ts',
    'frontend-pilot/src/services/interview-iflytek.ts',
    'frontend-pilot/src/services/interview-recorder.ts',
    'frontend-pilot/src/services/interview-repository.ts',
    'frontend-pilot/src/services/interview-sync.ts',
    'frontend-pilot/src/services/sync-types.ts',
    'frontend-pilot/src/services/interview-types.ts',
    'frontend-pilot/src/services/interview-strategy.ts',
    'frontend-pilot/src/services/online-observation-controller.ts',
}

def assert_closed_capture(data, after_stop=False):
    up.need(all(up.SHA256.fullmatch(value) for value in (CLOSED_CAPTURE_SHA,CLOSED_STREAM_SHA,CLOSED_STREAM_SOURCE_SHA)),'CURRENT_PAGE_STATE_UNCONFIRMED')
    captures,interviews=up.capture_occupancy(data)
    records={};active_streams={};stream_sources={}
    with up.readonly_database(data/'online-interviews.sqlite') as db:
        for identity,raw in db.execute('SELECT id,data FROM interviews'):
            if json.loads(raw)['state']=='recording':records[identity]=hashlib.sha256(raw.encode()).hexdigest()
        for raw, in db.execute('SELECT data FROM interview_speech_streams'):
            stream=json.loads(raw)
            stream_sources[stream['id']]={k:v for k,v in stream.items() if k not in ('state','errorCode','pendingOperation')}
            if stream['state'] in ('opening','open','finishing'):
                active_streams[stream['id']]=hashlib.sha256(raw.encode()).hexdigest()
            if stream['state']=='prepared':up.need(stream['nextSequence']==1 and stream['endMs']==stream['offsetMs'],'PREPARED_STREAM_HAS_AUDIO')
        up.need(not any(json.loads(r[0])['state']=='running' for r in db.execute('SELECT data FROM interview_speech_operations')),'SPEECH_OPERATION_STILL_RUNNING')
    source_digest=hashlib.sha256(json.dumps(stream_sources,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    up.need(source_digest==CLOSED_STREAM_SOURCE_SHA,'CLOSED_CLOUD_SOURCE_CHANGED')
    if active_streams:
        up.need(not after_stop,'CLOUD_STREAM_NOT_SETTLED_AFTER_CLOSE')
        digest=hashlib.sha256(json.dumps(active_streams,sort_keys=True,separators=(',',':')).encode()).hexdigest()
        up.need(digest==CLOSED_STREAM_SHA,'CLOSED_CLOUD_STREAM_CHANGED')
    value={'captures':captures,'interviews':interviews,'records':records}
    digest=hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()
    up.need(digest==CLOSED_CAPTURE_SHA,'CLOSED_CAPTURE_CHANGED')


def verify_reviewed_changes(old_bundle,old_manifest,new_bundle,new_manifest):
    for role,filename,key,expected in [
        ('frontend','build-manifest.json','sourceInputs',FRONTEND_CHANGES),
        ('api','backend/core-build-manifest.json','inputs',{'backend/core/interview-speech.mts','backend/core/iflytek-realtime.mts','backend/types/interview-speech.ts'}),
    ]:
        a=up.component_path(old_bundle,old_manifest['components'][role],role)
        b=up.component_path(new_bundle,new_manifest['components'][role],role)
        x=up.read_json(a/filename)[key];y=up.read_json(b/filename)[key]
        if isinstance(x,list):x={r['path']:r['sha256'] for r in x};y={r['path']:r['sha256'] for r in y}
        up.need({p for p in set(x)|set(y) if x.get(p)!=y.get(p)}==expected,'UNREVIEWED_SOURCE_CHANGE:'+role)

def execute(archive):
    up.need(os.geteuid()==0 and socket.gethostname()==up.HOSTNAME,'PINNED_SHANGHAI_ROOT_REQUIRED')
    cfg=up.read_json(up.CONFIG);record=up.read_json(up.DEPLOYMENT);old=Path(record['releaseDirectory'])
    up.need(cfg.get('iflytekConfigPath')==str(act.CONFIG_PRIVATE),'EXPECTED_CLOUD_CONFIG_REQUIRED')
    up.validate_current({k:v for k,v in cfg.items() if k!='iflytekConfigPath'},record,old)
    up.need(record['applicationManifestSha256']==OLD_MANIFEST and record['launcherSha256']==act.NEW_LAUNCHER_SHA,'UNREVIEWED_PREVIOUS_RELEASE')
    launcher=Path(record['launcherPath']);up.need(launcher.parent.parent==up.BASE/'launchers' and up.sha(launcher)==act.NEW_LAUNCHER_SHA,'CURRENT_LAUNCHER_CHANGED')
    old_manifest=up.verify_bundle(old/'bundle',OLD_MANIFEST)
    act.validate_trial(up.read_json(act.CONFIG_PRIVATE));before=act.wait_enabled(cfg)
    protected=up.protected_snapshot();limits=up.kernel_limits(int(before['MainPID']))
    secrets=(*up.PERSISTENT_SECRETS,act.CONFIG_PRIVATE,*(up.ETC/name for name in act.KEY_NAMES.values()))
    secret_hashes={str(p):up.sha(p) for p in secrets}
    assert_closed_capture(up.DATA)
    with up.readonly_database(up.DATA/'online-interviews.sqlite') as db:
        up.need(not any(json.loads(r[0]).get('state')=='running' for r in db.execute('SELECT data FROM interview_speech_operations')),'SPEECH_OPERATION_STILL_RUNNING')
    source_size=sum(p.stat().st_size for p in up.DATA.rglob('*') if p.is_file())
    up.need(shutil.disk_usage('/root').free>1024**3+3*source_size,'INSUFFICIENT_BACKUP_DISK_HEADROOM')
    members=up.inspect_archive(archive,ARCHIVE_SHA)
    stamp=dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    target=up.BASE/'releases'/('preview-interview-deep-'+stamp+'-'+ARCHIVE_SHA[:12])
    up.extract_archive(archive,target,members)
    manifest=up.verify_bundle(target/'bundle',NEW_MANIFEST)
    up.need(up.sha(target/'launcher/start-preview.mjs')==act.NEW_LAUNCHER_SHA,'PACKAGED_LAUNCHER_CHANGED')
    for name in ('collectionContractSha256','taskExecution'):
        up.need(manifest['compatibility'][name]==old_manifest['compatibility'][name],'PUBLIC_CONTRACT_CHANGED')
    up.need(manifest['components']['legacy']['manifestSha256']==old_manifest['components']['legacy']['manifestSha256'],'LEGACY_FRONTEND_CHANGED')
    verify_reviewed_changes(old/'bundle',old_manifest,target/'bundle',manifest)
    next_cfg={**cfg,'apiRoot':str(up.component_path(target/'bundle',manifest['components']['api'],'api')),
              'frontendStage':str(up.component_path(target/'bundle',manifest['components']['frontend'],'frontend'))}
    originals={p:p.read_bytes() for p in (up.CONFIG,up.UNIT,up.DEPLOYMENT)}
    info={str(p):up.metadata(p) for p in originals};unit=originals[up.UNIT].decode()
    up.need(unit.count('WorkingDirectory='+str(old)+'\n')==1 and unit.count(str(old))==1 and unit.count(str(launcher))==1,'UNIT_SCOPE_CHANGED')
    next_unit=unit.replace('WorkingDirectory='+str(old)+'\n','WorkingDirectory='+str(target)+'\n')
    up.run('runuser','-u','kdl-preview','--',str(up.NODE),'--check',str(Path(next_cfg['apiRoot'])/'backend/m025-server.mjs'))
    backup=up.BACKUPS/('interview-deep-'+stamp);backup.mkdir(mode=0o700)
    for p in (*originals,*secrets):shutil.copy2(p,backup/p.name);(backup/p.name).chmod(0o600)
    # Keep the original cloud-stream state as well as the consistent backup
    # after graceful close settles the exact abandoned streams without replay.
    with up.readonly_database(up.DATA/'online-interviews.sqlite') as db:
        target_db=up.sqlite3.connect(backup/'interviews-before-close.sqlite')
        try:db.backup(target_db)
        finally:target_db.close()
    journal={'schema':'kdl.preview.interview-deep-update.v1','status':'VERIFIED_BEFORE_STOP','backupDirectory':str(backup),
      'oldRelease':str(old),'newRelease':str(target),'manifestSha256':NEW_MANIFEST,'archiveSha256':ARCHIVE_SHA,'dataRestorationPerformed':False}
    def persist():up.private_json(backup/'update.private.json',journal)
    persist();stopped=False;lock=None
    try:
        assert_closed_capture(up.DATA);stopped=True
        up.run('systemctl','stop','kdl-preview.service',timeout=90)
        state=up.service('kdl-preview.service')
        up.need(state['MainPID']=='0' and state['ActiveState']=='inactive' and state['Result']=='success' and state['ExecMainStatus']=='0','PREVIEW_NOT_GRACEFULLY_STOPPED')
        lock=(up.STATE/'instance.lock').open('r+b');up.fcntl.flock(lock.fileno(),up.fcntl.LOCK_EX|up.fcntl.LOCK_NB)
        assert_closed_capture(up.DATA,after_stop=True)
        raw=up.tree_files(up.DATA);shutil.copytree(up.DATA,backup/'data-original')
        up.need(up.tree_files(backup/'data-original')==raw,'RAW_BACKUP_MISMATCH')
        baseline=up.sqlite_backups(up.DATA,backup/'sqlite-consistent')
        stable={k:v for k,v in raw.items() if not k.endswith(('.sqlite','.sqlite-wal','.sqlite-shm','.sqlite-journal')) and k!='runtime-status.private.json'}
        journal.update(status='STOPPED_BACKED_UP',logicalDatabasesBefore=baseline);persist()
        up.atomic(up.CONFIG,(json.dumps(next_cfg,indent=2)+'\n').encode(),info[str(up.CONFIG)])
        up.atomic(up.UNIT,next_unit.encode(),info[str(up.UNIT)])
        up.run('systemd-analyze','verify',str(up.UNIT));up.run('systemctl','daemon-reload')
        lock.close();lock=None
        up.run('systemctl','start','kdl-preview.service',timeout=90);running=act.wait_enabled(next_cfg)
        after={n:up.logical_database(up.DATA/n) for n in up.DATABASES}
        up.need(after==baseline,'DATABASE_OR_CLOUD_USAGE_CHANGED')
        up.need(up.kernel_limits(int(running['MainPID']))==limits,'RESOURCE_LIMITS_CHANGED')
        current=up.tree_files(up.DATA);up.need(all(current.get(k)==v for k,v in stable.items()),'ORIGINAL_STATE_CHANGED')
        up.need({str(p):up.sha(p) for p in secrets}==secret_hashes,'SECRETS_OR_ALLOWANCE_CHANGED')
        up.assert_protected(protected)
        updated={**record,'releaseDirectory':str(target),'archiveSha256':ARCHIVE_SHA,'applicationManifestSha256':NEW_MANIFEST,
          'applicationReleaseId':manifest['releaseId'],'frozenFileCount':len(manifest['files']),
          'updates':[*record.get('updates',[]),{'at':stamp,'oldRelease':str(old),'newRelease':str(target),'backupDirectory':str(backup),'reason':'WebKit audio storage, bounded transcription, recovery and stable status'}]}
        updated['changes']=[{**v,'installedSha256':up.sha(up.UNIT)} if v.get('path')==str(up.UNIT) else v for v in record['changes']]
        up.atomic(up.DEPLOYMENT,(json.dumps(updated,indent=2)+'\n').encode(),info[str(up.DEPLOYMENT)])
        journal.update(status='RUNNING_DATA_AND_ALLOWANCE_PRESERVED',logicalDatabasesAfter=after);persist()
        return {'ok':True,'status':journal['status'],'backupDirectory':str(backup),'newRelease':str(target),'manifestSha256':NEW_MANIFEST,
                'fiveDatabasesPreserved':True,'allowanceAndUsagePreserved':True,'otherWebsitesPreserved':True,'cloudCallsDuringUpdate':0}
    except Exception as error:
        if lock:lock.close()
        if stopped:
            try:
                up.run('systemctl','stop','kdl-preview.service',timeout=90)
                for p,data in originals.items():up.atomic(p,data,info[str(p)])
                up.run('systemctl','daemon-reload');up.run('systemctl','reset-failed','kdl-preview.service');up.run('systemctl','start','kdl-preview.service',timeout=90)
                act.wait_enabled(cfg);up.assert_protected(protected)
            except Exception as recovery:
                journal.update(status='RECOVERY_REQUIRES_OPERATOR',failure=up.failure_code(error),recovery=up.failure_code(recovery));persist();raise
        journal.update(status='ORIGINAL_CODE_RESUMED_DATA_PRESERVED',failure=up.failure_code(error));persist();raise

if __name__=='__main__':
    os.umask(0o077);parser=argparse.ArgumentParser();parser.add_argument('--archive',required=True);args=parser.parse_args()
    try:print(json.dumps(execute(Path(args.archive))))
    except Exception as e:print(json.dumps({'ok':False,'error':up.failure_code(e)}));raise SystemExit(1)
