#!/usr/bin/env python3
"""Pinned two-input punctuation display preview update; original bytes/unknown receipts stay intact.

All five current databases, including canonical PCM and unknown outcomes, are
backed up and rehearsed without cloud calls. No schema or stored row may change.
Compensation never copies an old database over current data. Once new PCM exists,
only a reader-compatible package with providers disabled may be selected.
"""
import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import shutil
import socket

HERE = Path(__file__).resolve().parent
for helper, expected in {
    'update-preview-interview-deep-20261024.py': '4a3dad6f9c3bd3e8e8ad705f7e9867e89627d8a7b65a237f3cee342c09d1875a',
    'activate-preview-iflytek-20261024.py': '6a154ea3d57d868d92360522a225604383545b79f6a8a7fa1fea45ad0fa8dbd2',
    'rehearse-interview-cache-20261025.mjs': 'd2b93346aff7adff74d03ad21f071e85d7444d6a3038b93f4d1b327ddd7587fe',
}.items():
    if hashlib.sha256((HERE / helper).read_bytes()).hexdigest() != expected:
        raise RuntimeError('REVIEWED_HELPER_BYTES_CHANGED')
spec = importlib.util.spec_from_file_location('stream_previous', HERE / 'update-preview-interview-deep-20261024.py')
previous = importlib.util.module_from_spec(spec)
spec.loader.exec_module(previous)
act, up = previous.act, previous.up
OLD_MANIFEST = 'ea820ee86c06582737ca333179b654b8d25a49bfe59f355379d132180ad9cfa9'
NEW_MANIFEST = '7402f796f2a8eb4654dc29f4557c5891680ef7f89e72e1e625ac99d843e44f15'
ARCHIVE_SHA = '90022c9876276b5005eb4088659187955f6da49f58f56719007f93c5665f400d'
REVIEW_SHA = 'b9762b71bd9e1da49579e91a1a512cf7110ffdb3aac4bb7f831e62ef6c002a4f'
OLD_NGINX_SHA = 'f5f9bf48d6a9717085e6ed2c5dc0b144b4dd8b6568ae06cc134a47c1bf281272'
NGINX = Path('/etc/nginx/conf.d/zz-kdl-preview-tls.conf')
STREAM_BLOCK = '''    location = /api/online/interviews/stream {
        proxy_pass https://127.0.0.1:8445;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Connection "upgrade";
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Forwarded "";
        proxy_set_header X-Real-IP "";
        proxy_set_header X-Forwarded-For "";
        proxy_set_header X-Forwarded-Host "";
        proxy_set_header X-Forwarded-Proto "";
        proxy_set_header X-Forwarded-Port "";
        proxy_set_header X-Forwarded-Prefix "";
        proxy_set_header X-Forwarded-Server "";
        proxy_set_header X-Forwarded-Ssl "";
        proxy_ssl_server_name on;
        proxy_ssl_name preview.kdl-observe.cn;
        proxy_ssl_trusted_certificate /etc/kdl-preview/tls/server.crt;
        proxy_ssl_verify on;
        proxy_ssl_verify_depth 1;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_cache off;
        proxy_connect_timeout 5s;
        proxy_read_timeout 75s;
        proxy_send_timeout 60s;
    }
'''


def proxy_versions(original):
    text = original.decode('utf-8')
    up.need(text.count(STREAM_BLOCK) == 1 and text.count('    location / {\n') == 1, 'PROXY_TEMPLATE_CHANGED')
    up.need(text.count('    client_max_body_size 16m;\n') == 1, 'PROXY_SERVER_SCOPE_CHANGED')
    maintenance = text.replace('    client_max_body_size 16m;\n', '    client_max_body_size 16m;\n    return 503; # bounded preview update\n')
    return maintenance.encode(), original


def verify_databases(baseline, directory, old_schema, expected):
    up.need(expected == [], 'SCHEMA_CHANGES_NOT_AUTHORIZED')
    result = {name: up.logical_database(directory / name) for name in up.DATABASES}
    up.need(result == baseline, 'ORIGINAL_SCHEMA_OR_ROWS_CHANGED')
    return result


def assert_other_sites(original, nginx_sha):
    expected = json.loads(json.dumps(original))
    expected['files'][str(NGINX)] = nginx_sha
    up.assert_protected(expected)


def verify_inputs(old, old_manifest, new, new_manifest, review):
    for role, filename, key in [('api', 'backend/core-build-manifest.json', 'inputs'), ('frontend', 'build-manifest.json', 'sourceInputs')]:
        a = up.read_json(up.component_path(old, old_manifest['components'][role], role) / filename)[key]
        b = up.read_json(up.component_path(new, new_manifest['components'][role], role) / filename)[key]
        if isinstance(a, list):
            a, b = ({r['path']: r['sha256'] for r in value} for value in (a, b))
        up.need(sorted(k for k in a.keys() | b.keys() if a.get(k) != b.get(k)) == review['changes'][role],
                'UNREVIEWED_SOURCE_CHANGE:' + role)


def has_canonical_audio(directory):
    with up.readonly_database(directory / 'online-interviews.sqlite') as db:
        exists = db.execute("SELECT 1 FROM sqlite_schema WHERE name='interview_stream_blocks' AND type='table'").fetchone()
        return bool(exists and db.execute('SELECT 1 FROM interview_stream_blocks LIMIT 1').fetchone())


def assert_idle(directory):
    up.assert_no_capture(directory)
    with up.readonly_database(directory / 'online-interviews.sqlite') as db:
        active = db.execute("SELECT count(*) FROM interview_stream_epochs WHERE state IN ('opening','open')").fetchone()[0]
        up.need(active == 0, 'ACTIVE_STREAM_TRANSCRIPTION_UPDATE_BLOCKED')


def execute(archive):
    up.need(os.geteuid() == 0 and socket.gethostname() == up.HOSTNAME, 'PINNED_PREVIEW_HOST_REQUIRED')
    review_path = HERE / 'interview-punctuation-review-20261027.json'
    up.need(up.sha(review_path) == REVIEW_SHA, 'MIGRATION_REVIEW_CHANGED')
    review = up.read_json(review_path)
    up.need(review['oldManifest'] == OLD_MANIFEST and review['newManifest'] == NEW_MANIFEST, 'MIGRATION_REVIEW_MISMATCH')
    cfg, record = up.read_json(up.CONFIG), up.read_json(up.DEPLOYMENT)
    old = Path(record['releaseDirectory'])
    up.validate_current({k: v for k, v in cfg.items() if k != 'iflytekConfigPath'}, record, old)
    up.need(record['applicationManifestSha256'] == OLD_MANIFEST and record['launcherSha256'] == act.NEW_LAUNCHER_SHA,
            'CURRENT_RELEASE_CHANGED')
    up.need(cfg.get('iflytekConfigPath') == str(act.CONFIG_PRIVATE), 'EXISTING_TRIAL_CONFIGURATION_REQUIRED')
    launcher = Path(record['launcherPath'])
    up.need(launcher.parent.parent == up.BASE / 'launchers' and up.sha(launcher) == act.NEW_LAUNCHER_SHA, 'LAUNCHER_CHANGED')
    up.need(up.sha(NGINX) == OLD_NGINX_SHA, 'CURRENT_PROXY_CHANGED')
    act.validate_trial(up.read_json(act.CONFIG_PRIVATE))
    running = act.wait_enabled(cfg)
    # No legacy abandonment exception: every capture and provider epoch must be idle.
    assert_idle(up.DATA)
    protected, limits = up.protected_snapshot(), up.kernel_limits(int(running['MainPID']))
    secrets = (*up.PERSISTENT_SECRETS, act.CONFIG_PRIVATE, *(up.ETC / n for n in act.KEY_NAMES.values()))
    secret_hashes = {str(p): up.sha(p) for p in secrets}
    source_size = sum(p.stat().st_size for p in up.DATA.rglob('*') if p.is_file())
    up.need(shutil.disk_usage('/root').free > 1024**3 + 5*source_size, 'INSUFFICIENT_BACKUP_SPACE')
    old_manifest = up.verify_bundle(old / 'bundle', OLD_MANIFEST)
    members = up.inspect_archive(archive, ARCHIVE_SHA)
    stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    target = up.BASE / 'releases' / ('preview-interview-punctuation-' + stamp + '-' + ARCHIVE_SHA[:12])
    up.extract_archive(archive, target, members)
    manifest = up.verify_bundle(target / 'bundle', NEW_MANIFEST)
    up.need(up.sha(target / 'launcher/start-preview.mjs') == act.NEW_LAUNCHER_SHA, 'PACKAGED_LAUNCHER_CHANGED')
    for field in ('collectionContractSha256', 'coreSourceInputsHash', 'taskExecution'):
        up.need(manifest['compatibility'][field] == old_manifest['compatibility'][field], 'OLD_CONTRACT_CHANGED')
    up.need(manifest['components']['legacy']['manifestSha256'] == old_manifest['components']['legacy']['manifestSha256'], 'LEGACY_FRONTEND_CHANGED')
    verify_inputs(old / 'bundle', old_manifest, target / 'bundle', manifest, review)
    next_cfg = {**cfg, 'apiRoot': str(up.component_path(target / 'bundle', manifest['components']['api'], 'api')),
                'frontendStage': str(up.component_path(target / 'bundle', manifest['components']['frontend'], 'frontend'))}
    originals = {p: p.read_bytes() for p in (up.CONFIG, up.UNIT, up.DEPLOYMENT, NGINX)}
    info = {p: up.metadata(p) for p in originals}
    unit = originals[up.UNIT].decode()
    up.need(unit.count('WorkingDirectory=' + str(old) + '\n') == 1 and unit.count(str(old)) == 1
            and unit.count(str(launcher)) == 1, 'UNIT_TEMPLATE_CHANGED')
    next_unit = unit.replace('WorkingDirectory=' + str(old) + '\n', 'WorkingDirectory=' + str(target) + '\n')
    maintenance, next_proxy = proxy_versions(originals[NGINX])
    backup = up.BACKUPS / ('interview-punctuation-' + stamp)
    backup.mkdir(mode=0o700)
    for p in (*originals, *secrets):
        shutil.copy2(p, backup / p.name)
        (backup / p.name).chmod(0o600)
    rollback_cfg = {k: v for k, v in cfg.items() if k != 'iflytekConfigPath'}
    up.private_json(backup / 'compatible-reader.config.json', rollback_cfg)
    up.private_json(backup / 'compatible-reader.reference.json', {'directory': str(old / 'bundle'), 'manifestSha256': OLD_MANIFEST})
    journal = {'schema': 'kdl.preview.stream-update.v1', 'status': 'PREPARED', 'backupDirectory': str(backup),
               'oldRelease': str(old), 'newRelease': str(target), 'manifestSha256': NEW_MANIFEST,
               'dataRestorationPerformed': False, 'noActiveRecording': True, 'cloudCallsDuringUpdate': 0}
    def persist(): up.private_json(backup / 'update.private.json', journal)
    def proxy(content):
        up.atomic(NGINX, content, info[NGINX])
        up.run('nginx', '-t')
        up.run('systemctl', 'reload', 'nginx.service')
    persist()
    stopped = False
    lock = None
    maintenance_installed = False
    try:
        maintenance_installed = True
        proxy(maintenance)
        assert_idle(up.DATA)
        stopped = True
        up.run('systemctl', 'stop', 'kdl-preview.service', timeout=90)
        state = up.service('kdl-preview.service')
        up.need(state['MainPID'] == '0' and state['ActiveState'] == 'inactive' and state['Result'] == 'success'
                and state['ExecMainStatus'] == '0', 'PREVIEW_NOT_GRACEFULLY_STOPPED')
        lock = (up.STATE / 'instance.lock').open('r+b')
        up.fcntl.flock(lock.fileno(), up.fcntl.LOCK_EX | up.fcntl.LOCK_NB)
        assert_idle(up.DATA)
        raw = up.tree_files(up.DATA)
        shutil.copytree(up.DATA, backup / 'data-original')
        up.need(up.tree_files(backup / 'data-original') == raw, 'RAW_BACKUP_MISMATCH')
        baseline = up.sqlite_backups(up.DATA, backup / 'sqlite-consistent')
        old_schema = act.schemas(up.DATA / 'online-interviews.sqlite')
        stable = {k: v for k, v in raw.items() if not k.endswith(('.sqlite', '.sqlite-wal', '.sqlite-shm', '.sqlite-journal'))
                  and k != 'runtime-status.private.json'}
        journal.update(status='STOPPED_BACKED_UP', logicalDatabasesBefore=baseline)
        persist()
        shutil.copytree(backup / 'data-original', backup / 'rehearsal-data')
        up.run(str(up.NODE), str(HERE / 'rehearse-interview-cache-20261025.mjs'), next_cfg['apiRoot'],
               str(backup / 'rehearsal-data'), timeout=90)
        verify_databases(baseline, backup / 'rehearsal-data', old_schema, review['addedSchema'])
        up.need(has_canonical_audio(backup / 'rehearsal-data'), 'CANONICAL_AUDIO_MUST_REMAIN_READABLE')
        journal.update(status='PRIVATE_COPY_MIGRATION_VERIFIED', isolatedRestoreVerified=True)
        persist()
        up.atomic(up.CONFIG, (json.dumps(next_cfg, indent=2) + '\n').encode(), info[up.CONFIG])
        up.atomic(up.UNIT, next_unit.encode(), info[up.UNIT])
        up.run('systemd-analyze', 'verify', str(up.UNIT))
        up.run('systemctl', 'daemon-reload')
        lock.close()
        lock = None
        up.run('systemctl', 'start', 'kdl-preview.service', timeout=90)
        current = act.wait_enabled(next_cfg)
        after = verify_databases(baseline, up.DATA, old_schema, review['addedSchema'])
        assert_idle(up.DATA)
        up.need(up.kernel_limits(int(current['MainPID'])) == limits, 'RESOURCE_LIMITS_CHANGED')
        files = up.tree_files(up.DATA)
        up.need(all(files.get(k) == v for k, v in stable.items()), 'ORIGINAL_FILES_CHANGED')
        up.need({str(p): up.sha(p) for p in secrets} == secret_hashes, 'CREDENTIALS_OR_ALLOWANCE_CHANGED')
        assert_other_sites(protected, hashlib.sha256(maintenance).hexdigest())
        updated = {**record, 'releaseDirectory': str(target), 'archiveSha256': ARCHIVE_SHA,
                   'applicationManifestSha256': NEW_MANIFEST, 'applicationReleaseId': manifest['releaseId'],
                   'frozenFileCount': len(manifest['files']), 'compatibleReaderConfig': str(backup / 'compatible-reader.config.json'),
                   'updates': [*record.get('updates', []), {'at': stamp, 'oldRelease': str(old), 'newRelease': str(target),
                     'backupDirectory': str(backup), 'reason': 'Filter punctuation-only transcript display before speaker grouping; retain backend, original data and usage'}]}
        updated['changes'] = [{**v, 'installedSha256': hashlib.sha256(next_proxy).hexdigest() if v.get('path') == str(NGINX)
                               else up.sha(up.UNIT)} if v.get('path') in (str(NGINX), str(up.UNIT)) else v for v in record['changes']]
        up.atomic(up.DEPLOYMENT, (json.dumps(updated, indent=2) + '\n').encode(), info[up.DEPLOYMENT])
        journal.update(status='NEW_CODE_VERIFIED_BEFORE_PUBLIC_OPEN', logicalDatabasesAfter=after)
        persist()
        proxy(next_proxy)
        assert_other_sites(protected, hashlib.sha256(next_proxy).hexdigest())
        journal.update(status='RUNNING_ORIGINAL_DATA_AND_USAGE_PRESERVED', publicWssProxy=True)
        persist()
        return {'ok': True, 'status': journal['status'], 'manifestSha256': NEW_MANIFEST, 'backupDirectory': str(backup),
                'fiveOriginalDatabasesPreserved': True, 'canonicalAudioAndUnknownReceiptsPreserved': True, 'isolatedRestoreVerified': True,
                'noActiveRecording': True, 'allowanceAndUsagePreserved': True, 'otherWebsitesPreserved': True}
    except Exception as error:
        if lock:
            lock.close()
        try:
            if stopped:
                proxy(maintenance)
                up.run('systemctl', 'stop', 'kdl-preview.service', timeout=90)
                if has_canonical_audio(up.DATA):
                    for p in (up.UNIT, up.DEPLOYMENT): up.atomic(p, originals[p], info[p])
                    up.run('systemctl', 'daemon-reload')
                    up.atomic(up.CONFIG, (json.dumps(rollback_cfg, indent=2) + '\n').encode(), info[up.CONFIG])
                    up.run('systemctl', 'start', 'kdl-preview.service', timeout=90)
                    up.wait_healthy(rollback_cfg)
                    proxy(next_proxy)
                    journal.update(status='COMPATIBLE_READER_RUNNING_CLOUD_DISABLED')
                else:
                    for p in (up.CONFIG, up.UNIT, up.DEPLOYMENT): up.atomic(p, originals[p], info[p])
                    up.run('systemctl', 'daemon-reload')
                    up.run('systemctl', 'reset-failed', 'kdl-preview.service')
                    up.run('systemctl', 'start', 'kdl-preview.service', timeout=90)
                    act.wait_enabled(cfg)
                    proxy(originals[NGINX])
                    journal.update(status='ORIGINAL_CODE_RESUMED_NO_NEW_PCM_DATA_PRESERVED')
            elif maintenance_installed:
                proxy(originals[NGINX])
                journal.update(status='ORIGINAL_RUNTIME_UNCHANGED')
        except Exception as recovery:
            journal.update(status='RECOVERY_REQUIRES_OPERATOR', recovery=up.failure_code(recovery))
        journal.update(failure=up.failure_code(error))
        persist()
        raise


if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('--archive', required=True)
    args = parser.parse_args()
    try: print(json.dumps(execute(Path(args.archive))))
    except Exception as error:
        print(json.dumps({'ok': False, 'error': up.failure_code(error)}))
        raise SystemExit(1)
