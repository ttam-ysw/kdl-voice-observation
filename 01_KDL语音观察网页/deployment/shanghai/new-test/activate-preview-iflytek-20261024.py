#!/usr/bin/env python3
"""Activate the user-authorized, bounded Iflytek trial on the exact preview release.

Original records are compared table by table. Only the seven empty speech
tables may be added. Failure restores code/config, never restores old data.
"""
import argparse
import contextlib
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket
import sqlite3
import time

HERE = Path(__file__).resolve().parent
UPDATER_SHA = 'abdf6f679ba9cb4952daeb3b69d31c9ec2d2798ffec3749a840383ea09dcf43c'
MANIFEST_SHA = '1a61bc2737e17ab64897311762b62a53ad6dbe97f868d66fc4a255326eddf1ae'
OLD_LAUNCHER_SHA = 'a887b7995e8185d6617da29b06ba990591d43b6f16772e5c46647f00eb47d010'
NEW_LAUNCHER_SHA = '9514ebe31e0b6d655609d834bc0041ab185962eb9da71ff50bf8981f1db1af3b'
STAGED_PRIVATE = Path('/root/kdl-preview-iflytek-stage-20261024')
CONFIG_PRIVATE = Path('/etc/kdl-preview/iflytek.private.json')
KEY_NAMES = {'appId': 'iflytek-appid.txt', 'apiKey': 'iflytek-apikey.txt', 'apiSecret': 'iflytek-apisecret.txt'}
SPEECH_DDL = '''
CREATE TABLE interview_speech_streams(id TEXT PRIMARY KEY,interview_id TEXT NOT NULL,data TEXT NOT NULL);
CREATE TABLE interview_speech_operations(actor TEXT NOT NULL,operation_id TEXT NOT NULL,signature TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(actor,operation_id));
CREATE TABLE interview_speech_frames(stream_id TEXT NOT NULL,sequence INTEGER NOT NULL,data TEXT NOT NULL,audio BLOB NOT NULL,PRIMARY KEY(stream_id,sequence));
CREATE TABLE interview_speech_events(stream_id TEXT NOT NULL,event_id TEXT NOT NULL,data TEXT NOT NULL,PRIMARY KEY(stream_id,event_id));
CREATE TABLE interview_speech_features(profile_id TEXT PRIMARY KEY,data TEXT NOT NULL);
CREATE TABLE interview_speech_usage(id INTEGER PRIMARY KEY CHECK(id=1),data TEXT NOT NULL);
CREATE TABLE interview_speech_groups(id TEXT PRIMARY KEY,data TEXT NOT NULL);
'''
source = HERE / 'update-preview-release.py'
if hashlib.sha256(source.read_bytes()).hexdigest() != UPDATER_SHA:
    raise RuntimeError('REVIEWED_UPDATER_BYTES_CHANGED')
spec = importlib.util.spec_from_file_location('preview_update', source)
up = importlib.util.module_from_spec(spec)
spec.loader.exec_module(up)


def schemas(path):
    with up.readonly_database(path) as db:
        return db.execute('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').fetchall()


def verify_added_speech(before, after, old_schema, new_schema):
    up.need(before['userVersion'] == after['userVersion'], 'INTERVIEW_USER_VERSION_CHANGED')
    up.need(all(after['tables'].get(k) == v for k, v in before['tables'].items()), 'ORIGINAL_INTERVIEW_ROWS_CHANGED')
    with contextlib.closing(sqlite3.connect(':memory:')) as db:
        db.executescript(SPEECH_DDL)
        expected = db.execute('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').fetchall()
    up.need(all(row in new_schema for row in old_schema), 'ORIGINAL_INTERVIEW_SCHEMA_CHANGED')
    up.need(sorted(row for row in new_schema if row not in old_schema) == sorted(expected), 'UNEXPECTED_SPEECH_SCHEMA_ADDITION')
    tables = {row[1] for row in expected if row[0] == 'table'}
    up.need(set(after['tables']) - set(before['tables']) == tables, 'UNEXPECTED_NEW_TABLES')
    up.need(all(after['tables'][name]['rows'] == 0 for name in tables), 'UNEXPECTED_SPEECH_CALL_DURING_START')


def validate_trial(value):
    up.need(value.get('schema') == 'kdl.iflytek.configuration.v1' and value.get('keyFiles') ==
            {key: str(up.ETC / name) for key, name in KEY_NAMES.items()}, 'TRIAL_CONFIGURATION_INVALID')
    auth = value['authorization']
    up.need(auth['id'] == 'preview-iflytek-20261024-month1' and auth['maxAudioMs'] == 18000000
            and auth['maxVoiceprintRequests'] == 10000 and auth['approvalRef'] == 'user-20261024-5-hours-10000-requests-one-month', 'TRIAL_LIMITS_NOT_AUTHORIZED')
    expiry = dt.datetime.fromisoformat(auth['expiresAt'].replace('Z', '+00:00'))
    local = expiry.astimezone(dt.timezone(dt.timedelta(hours=8)))
    up.need(local.date().isoformat() == '2026-11-24' and expiry > dt.datetime.now(dt.timezone.utc), 'TRIAL_EXPIRY_NOT_AUTHORIZED')
    up.need(value['voiceprints'] == {'enabled': True, 'matchThreshold': 0.85, 'matchMargin': 0.1, 'allowStitchedSamples': False}, 'TRIAL_VOICEPRINT_POLICY_CHANGED')


def wait_enabled(config):
    deadline = time.monotonic() + 90
    while time.monotonic() < deadline:
        state = up.service('kdl-preview.service')
        if state.get('ActiveState') == 'active':
            try:
                up.probe(config, timeout=min(12, max(1, deadline-time.monotonic())))
                status = up.read_json(up.DATA / 'runtime-status.private.json')
                up.need(status['pid'] == int(state['MainPID']) and status['running'] is True, 'NEW_RUNTIME_NOT_CURRENT')
                up.need(status['paidServicesEnabled'] is True and status['configuredRealProviders'] == 1
                        and status['iflytek']['available'] is True and status['voiceprintCloud']['enabled'] is True
                        and status['providerGuardInvocations'] == 0 and status['analysis']['enabled'] is False
                        and status['asr']['enabled'] is False and status['worker'] == {'started': False, 'executionRole': 'enqueue-only'}, 'UNEXPECTED_PROVIDER_CONFIGURATION')
                return state
            except (OSError, RuntimeError, KeyError):
                pass
        time.sleep(0.5)
    raise RuntimeError('IFLYTEK_PREVIEW_HEALTH_TIMEOUT')


def install_private(src, dst, uid, gid):
    up.no_links(src)
    up.need(src.is_file() and src.stat().st_nlink == 1 and 0 < src.stat().st_size < 8192, 'PRIVATE_INPUT_INVALID')
    if dst.exists():
        up.need(up.sha(src) == up.sha(dst), 'PRIVATE_CONFIGURATION_ALREADY_DIFFERS')
        info = up.metadata(dst)
        up.need(info['uid'] == uid and info['gid'] == gid and info['mode'] == 0o600, 'PRIVATE_PERMISSIONS_INVALID')
    else:
        up.atomic(dst, src.read_bytes(), {'uid': uid, 'gid': gid, 'mode': 0o600})


def execute():
    import pwd
    up.need(os.geteuid() == 0 and socket.gethostname() == up.HOSTNAME, 'PINNED_SHANGHAI_ROOT_REQUIRED')
    cfg, record = up.read_json(up.CONFIG), up.read_json(up.DEPLOYMENT)
    release = Path(record['releaseDirectory'])
    up.validate_current(cfg, record, release)
    up.need(record['applicationManifestSha256'] == MANIFEST_SHA and record['launcherSha256'] == OLD_LAUNCHER_SHA, 'UNREVIEWED_CURRENT_RELEASE')
    up.need(up.sha(release/'launcher/start-preview.mjs') == OLD_LAUNCHER_SHA, 'CURRENT_STARTER_SHA256_MISMATCH')
    up.verify_bundle(release/'bundle', MANIFEST_SHA)
    launcher = HERE / 'start-preview.mjs'
    up.need(up.sha(launcher) == NEW_LAUNCHER_SHA, 'UNREVIEWED_NEW_LAUNCHER')
    up.run(str(up.NODE), '--check', str(launcher))
    trial = up.read_json(STAGED_PRIVATE/'iflytek.private.json')
    validate_trial(trial)
    before_state = up.service('kdl-preview.service')
    up.runtime_status(cfg, int(before_state['MainPID'])); up.probe(cfg); up.assert_no_capture(up.DATA)
    before_limits = up.kernel_limits(int(before_state['MainPID']))
    protected = up.protected_snapshot()
    secret_hashes = {str(p): up.sha(p) for p in up.PERSISTENT_SECRETS}
    source_size = sum(p.stat().st_size for p in up.DATA.rglob('*') if p.is_file())
    up.need(shutil.disk_usage('/root').free > 1024**3 + 3*source_size, 'INSUFFICIENT_BACKUP_DISK_HEADROOM')
    stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup = up.BACKUPS / ('iflytek-' + stamp); backup.mkdir(mode=0o700)
    info = {str(p): up.metadata(p) for p in (up.CONFIG, up.UNIT, up.DEPLOYMENT)}
    originals = {p: p.read_bytes() for p in (up.CONFIG, up.UNIT, up.DEPLOYMENT)}
    for p in (*originals, *up.PERSISTENT_SECRETS):
        shutil.copy2(p, backup/p.name); (backup/p.name).chmod(0o600)
    launchparent = up.BASE/'launchers'; up.no_links(launchparent)
    launchparent.mkdir(mode=0o755, exist_ok=True); launchparent.chmod(0o755)
    launchdir = launchparent/('iflytek-20261024-'+NEW_LAUNCHER_SHA[:12]+'-'+stamp)
    launchdir.mkdir(mode=0o755, exist_ok=False); launchdir.chmod(0o755)
    shutil.copyfile(launcher, launchdir/'start-preview.mjs'); (launchdir/'start-preview.mjs').chmod(0o644)
    up.run('runuser','-u','kdl-preview','--',str(up.NODE),'--check',str(launchdir/'start-preview.mjs'))
    new_unit = originals[up.UNIT].decode()
    old_token = str(release/'launcher/start-preview.mjs')
    up.need(new_unit.count(old_token) == 1 and new_unit.count('IPAddressDeny=any\n') == 1, 'UNREVIEWED_UNIT_TEMPLATE')
    # Provider URLs are fixed in reviewed code; permit their outbound TLS/DNS.
    # Loopback listener, service user, inaccessible sites and all limits remain.
    new_unit = new_unit.replace(old_token, str(launchdir/'start-preview.mjs')).replace('IPAddressDeny=any\n','')
    new_unit = new_unit.replace('(no paid providers)', '(bounded Iflytek trial)')
    uid = pwd.getpwnam('kdl-preview')
    for name in KEY_NAMES.values(): install_private(STAGED_PRIVATE/name, up.ETC/name, uid.pw_uid, uid.pw_gid)
    install_private(STAGED_PRIVATE/'iflytek.private.json', CONFIG_PRIVATE, uid.pw_uid, uid.pw_gid)
    # Validate private settings as the service user without opening a provider.
    precheck = """import {pathToFileURL} from 'node:url';
const [api,config,directory,publicDirectory]=process.argv.slice(1);
const {openIflytekRuntime}=await import(pathToFileURL(api+'/backend/core/iflytek-runtime.mjs').href);
const result=await openIflytekRuntime({KDL_IFLYTEK:'1',KDL_IFLYTEK_CONFIG:config},{directory,publicDirectory,check:true});
if(!result.status.available||!result.status.voiceprintAvailable)process.exit(2);
console.log('PRIVATE_CONFIGURATION_VALID');"""
    up.need(up.run('runuser','-u','kdl-preview','--',str(up.NODE),'--input-type=module','-e',precheck,
                  cfg['apiRoot'],str(CONFIG_PRIVATE),str(up.DATA),cfg['frontendStage']) == 'PRIVATE_CONFIGURATION_VALID', 'PRIVATE_CONFIGURATION_NOT_VALID')
    new_cfg = {**cfg, 'iflytekConfigPath': str(CONFIG_PRIVATE)}
    journal = {'schema':'kdl.preview.iflytek-activation.v1','status':'VERIFIED_BEFORE_STOP','backupDirectory':str(backup),
        'authorization':trial['authorization'],'manifestSha256':MANIFEST_SHA,'launcherSha256':NEW_LAUNCHER_SHA,
        'originalWebsites':protected,'networkChange':'preview outbound enabled for fixed Iflytek TLS endpoints; loopback listener retained',
        'dataRestorationPerformed':False}
    up.private_json(backup/'activation.private.json', journal)
    stopped=False; lock=None
    try:
        up.assert_no_capture(up.DATA); stopped=True
        up.run('systemctl','stop','kdl-preview.service',timeout=90)
        state = up.service('kdl-preview.service')
        up.need(state['MainPID']=='0' and state['ActiveState']=='inactive' and state['Result']=='success' and state['ExecMainStatus']=='0','PREVIEW_NOT_GRACEFULLY_STOPPED')
        lock=(up.STATE/'instance.lock').open('r+b');up.fcntl.flock(lock.fileno(),up.fcntl.LOCK_EX|up.fcntl.LOCK_NB)
        up.assert_no_capture(up.DATA)
        before_files=up.tree_files(up.DATA)
        shutil.copytree(up.DATA,backup/'data-original')
        up.need(up.tree_files(backup/'data-original')==before_files,'RAW_BACKUP_MISMATCH')
        baseline=up.sqlite_backups(up.DATA,backup/'sqlite-consistent')
        old_schema=schemas(up.DATA/'online-interviews.sqlite')
        up.need(not any(name.startswith('interview_speech_') for name in baseline['online-interviews.sqlite']['tables']), 'EXISTING_SPEECH_TRIAL_REQUIRES_REVIEW')
        stable={k:v for k,v in before_files.items() if not k.endswith(('.sqlite','.sqlite-wal','.sqlite-shm','.sqlite-journal')) and k!='runtime-status.private.json'}
        journal.update(status='STOPPED_BACKED_UP',logicalDatabasesBefore=baseline,rawStateFilesSha256=before_files)
        up.private_json(backup/'activation.private.json',journal)
        up.atomic(up.CONFIG,(json.dumps(new_cfg,indent=2)+'\n').encode(),info[str(up.CONFIG)])
        up.atomic(up.UNIT,new_unit.encode(),info[str(up.UNIT)])
        up.run('systemd-analyze','verify',str(up.UNIT));up.run('systemctl','daemon-reload')
        lock.close();lock=None
        up.run('systemctl','start','kdl-preview.service',timeout=90)
        running=wait_enabled(new_cfg)
        up.need(up.kernel_limits(int(running['MainPID']))==before_limits,'RESOURCE_LIMITS_CHANGED')
        after={name:up.logical_database(up.DATA/name) for name in up.DATABASES}
        for name in up.DATABASES:
            if name=='online-interviews.sqlite':verify_added_speech(baseline[name],after[name],old_schema,schemas(up.DATA/name))
            else:up.need(after[name]==baseline[name],'ORIGINAL_DATABASE_CHANGED:'+name)
        current=up.tree_files(up.DATA)
        up.need(all(current.get(k)==v for k,v in stable.items()),'ORIGINAL_STATE_CHANGED')
        up.need({str(p):up.sha(p) for p in up.PERSISTENT_SECRETS}==secret_hashes,'ORIGINAL_ACCOUNT_OR_CERTIFICATE_CHANGED')
        up.assert_protected(protected)
        updated={**record,'launcherSha256':NEW_LAUNCHER_SHA,'launcherPath':str(launchdir/'start-preview.mjs'),
            'iflytekActivation':{'at':stamp,'authorization':trial['authorization'],'backupDirectory':str(backup)}}
        updated['changes']=[{**v,'installedSha256':up.sha(up.UNIT)} if v.get('path')==str(up.UNIT) else v for v in record['changes']]
        up.atomic(up.DEPLOYMENT,(json.dumps(updated,indent=2)+'\n').encode(),info[str(up.DEPLOYMENT)])
        journal.update(status='ENABLED_DATA_VERIFIED',logicalDatabasesAfter=after,originalDataPreserved=True)
        up.private_json(backup/'activation.private.json',journal)
        return {'ok':True,'status':journal['status'],'backupDirectory':str(backup),'authorization':trial['authorization'],
            'originalDatabasesPreserved':5,'newEmptySpeechTables':7,'credentialsPreserved':True,'otherWebsitesPreserved':True,
            'limitsPreserved':True,'launcherSha256':NEW_LAUNCHER_SHA,'realCallsDuringActivation':0}
    except Exception as error:
        if lock:lock.close()
        if stopped:
            try:
                up.run('systemctl','stop','kdl-preview.service',timeout=90)
                for p,content in originals.items():up.atomic(p,content,info[str(p)])
                up.run('systemctl','daemon-reload');up.run('systemctl','reset-failed','kdl-preview.service');up.run('systemctl','start','kdl-preview.service',timeout=90)
                up.wait_healthy(cfg);up.assert_protected(protected)
            except Exception as recovery:
                journal.update(status='RECOVERY_REQUIRES_OPERATOR',failure=up.failure_code(error),recovery=up.failure_code(recovery))
                up.private_json(backup/'activation.private.json',journal);raise RuntimeError('IFLYTEK_RECOVERY_REQUIRES_OPERATOR') from recovery
        journal.update(status='ORIGINAL_CODE_RESUMED_DATA_PRESERVED' if stopped else 'FAILED_BEFORE_STOP',failure=up.failure_code(error))
        up.private_json(backup/'activation.private.json',journal);raise


if __name__=='__main__':
    os.umask(0o077)
    parser=argparse.ArgumentParser();parser.add_argument('--activate',action='store_true');args=parser.parse_args()
    try:
        up.need(args.activate,'EXPLICIT_ACTIVATION_REQUIRED')
        print(json.dumps(execute(),ensure_ascii=False))
    except Exception as error:
        print(json.dumps({'ok':False,'error':up.failure_code(error)}));raise SystemExit(1)
