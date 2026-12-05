#!/usr/bin/env python3
"""Exact preview-only response-timeout fix, preserving active cloud allowance."""
import argparse
import datetime as dt
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import socket

HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('activation',HERE/'activate-preview-iflytek-20261024.py')
act=importlib.util.module_from_spec(spec);spec.loader.exec_module(act)
up=act.up
OLD_MANIFEST='1a61bc2737e17ab64897311762b62a53ad6dbe97f868d66fc4a255326eddf1ae'
NEW_MANIFEST='06ace47e41fbff0571756a9c06c5cda9e4315e1f4699fc52ce736755d534de02'
ARCHIVE_SHA='79df5184768381f9a8ec4fe7300c74d3509626fe5bc22ebb31c0ecbfa75f0cb6'

def verify_frontend_unchanged(old_bundle,old_manifest,new_bundle,new_manifest):
    a=up.component_path(old_bundle,old_manifest['components']['frontend'],'frontend')
    b=up.component_path(new_bundle,new_manifest['components']['frontend'],'frontend')
    x=up.read_json(a/'build-manifest.json');y=up.read_json(b/'build-manifest.json')
    up.need(x['sourceInputs']==y['sourceInputs'] and set(x['files'])==set(y['files']),'FRONTEND_SOURCE_CHANGED')
    for path in x['files']:
        if x['files'][path]==y['files'][path]:continue
        up.need(path.startswith('app/') and path.endswith('/index.html'),'FRONTEND_ASSET_CHANGED')
        def normalize(p):
            value=p.read_text(encoding='utf-8')
            value,n=re.subn(r'buildId:"[a-f0-9-]{36}"','buildId:"BUILD"',value)
            up.need(n==1,'UNEXPECTED_BUILD_METADATA')
            value,n=re.subn(r'(\{"prerenderedAt":1,"serverRendered":2\},)[0-9]{13}',r'\g<1>TIME',value)
            up.need(n==1,'UNEXPECTED_RENDER_METADATA');return value
        up.need(normalize(a/path)==normalize(b/path),'FRONTEND_HTML_CHANGED')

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
    up.assert_no_capture(up.DATA)
    with up.readonly_database(up.DATA/'online-interviews.sqlite') as db:
        up.need(not any(json.loads(r[0]).get('state')=='running' for r in db.execute('SELECT data FROM interview_speech_operations')),'SPEECH_OPERATION_STILL_RUNNING')
    source_size=sum(p.stat().st_size for p in up.DATA.rglob('*') if p.is_file())
    up.need(shutil.disk_usage('/root').free>1024**3+3*source_size,'INSUFFICIENT_BACKUP_DISK_HEADROOM')
    members=up.inspect_archive(archive,ARCHIVE_SHA)
    stamp=dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    target=up.BASE/'releases'/('preview-speech-timeout-'+stamp+'-'+ARCHIVE_SHA[:12])
    up.extract_archive(archive,target,members)
    manifest=up.verify_bundle(target/'bundle',NEW_MANIFEST)
    up.need(up.sha(target/'launcher/start-preview.mjs')==act.NEW_LAUNCHER_SHA,'PACKAGED_LAUNCHER_CHANGED')
    for name in ('collectionContractSha256','taskExecution'):
        up.need(manifest['compatibility'][name]==old_manifest['compatibility'][name],'PUBLIC_CONTRACT_CHANGED')
    up.need(manifest['components']['legacy']['manifestSha256']==old_manifest['components']['legacy']['manifestSha256'],'LEGACY_FRONTEND_CHANGED')
    verify_frontend_unchanged(old/'bundle',old_manifest,target/'bundle',manifest)
    next_cfg={**cfg,'apiRoot':str(up.component_path(target/'bundle',manifest['components']['api'],'api')),
              'frontendStage':str(up.component_path(target/'bundle',manifest['components']['frontend'],'frontend'))}
    originals={p:p.read_bytes() for p in (up.CONFIG,up.UNIT,up.DEPLOYMENT)}
    info={str(p):up.metadata(p) for p in originals};unit=originals[up.UNIT].decode()
    up.need(unit.count('WorkingDirectory='+str(old)+'\n')==1 and unit.count(str(old))==1 and unit.count(str(launcher))==1,'UNIT_SCOPE_CHANGED')
    next_unit=unit.replace('WorkingDirectory='+str(old)+'\n','WorkingDirectory='+str(target)+'\n')
    up.run('runuser','-u','kdl-preview','--',str(up.NODE),'--check',str(Path(next_cfg['apiRoot'])/'backend/m025-server.mjs'))
    backup=up.BACKUPS/('speech-timeout-'+stamp);backup.mkdir(mode=0o700)
    for p in (*originals,*secrets):shutil.copy2(p,backup/p.name);(backup/p.name).chmod(0o600)
    journal={'schema':'kdl.preview.speech-timeout-update.v1','status':'VERIFIED_BEFORE_STOP','backupDirectory':str(backup),
      'oldRelease':str(old),'newRelease':str(target),'manifestSha256':NEW_MANIFEST,'archiveSha256':ARCHIVE_SHA,'dataRestorationPerformed':False}
    def persist():up.private_json(backup/'update.private.json',journal)
    persist();stopped=False;lock=None
    try:
        up.assert_no_capture(up.DATA);stopped=True
        up.run('systemctl','stop','kdl-preview.service',timeout=90)
        state=up.service('kdl-preview.service')
        up.need(state['MainPID']=='0' and state['ActiveState']=='inactive' and state['Result']=='success' and state['ExecMainStatus']=='0','PREVIEW_NOT_GRACEFULLY_STOPPED')
        lock=(up.STATE/'instance.lock').open('r+b');up.fcntl.flock(lock.fileno(),up.fcntl.LOCK_EX|up.fcntl.LOCK_NB)
        up.assert_no_capture(up.DATA)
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
          'updates':[*record.get('updates',[]),{'at':stamp,'oldRelease':str(old),'newRelease':str(target),'backupDirectory':str(backup),'reason':'authenticated speech response timeout'}]}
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
