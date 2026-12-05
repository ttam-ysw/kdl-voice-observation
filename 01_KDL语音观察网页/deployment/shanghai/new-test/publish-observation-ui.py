"""Switch only the reviewed observation release on the existing Shanghai preview.

Installation boots the new, old, then new release behind the preview maintenance
gate. Rollback repeats the same idle and integrity checks against current data.
"""
import argparse
import datetime as dt
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import re
import shutil
import socket
import subprocess
import time

here = Path(__file__).resolve().parent
helper = here / 'update-preview-release.py'
if hashlib.sha256(helper.read_bytes()).hexdigest() != 'abdf6f679ba9cb4952daeb3b69d31c9ec2d2798ffec3749a840383ea09dcf43c':
    raise RuntimeError('RELEASE_HELPER_CHANGED')
spec = importlib.util.spec_from_file_location('release', helper)
up = importlib.util.module_from_spec(spec)
spec.loader.exec_module(up)
OLD = '7402f796f2a8eb4654dc29f4557c5891680ef7f89e72e1e625ac99d843e44f15'
OBSERVATION_UI = '603e0af378298193d00bdfb7b216c0a61bce67cfa740e8b191f01ed3befdd753'
RECORDING_STARTUP = '2f6b4703dd6f8e57bd1ae7468a3df8e45dc705c9d270ffa2d452fed36984e73e'
SPEAKER_CONFIRMATION = 'f5905c21bda5faf72676e39e5cae425716d53936c5b2c338942c4313290a4d21'
BASE_PINS = (OLD, OBSERVATION_UI, RECORDING_STARTUP, SPEAKER_CONFIRMATION)
NGINX = Path('/etc/nginx/conf.d/zz-kdl-preview-tls.conf')
SERVICE = 'kdl-preview.service'


def check_idle():
    up.assert_no_capture(up.DATA)
    with up.readonly_database(up.DATA / 'online-interviews.sqlite') as db:
        up.need(db.execute("SELECT count(*) FROM interview_stream_epochs WHERE state IN ('open','opening')").fetchone()[0] == 0, 'ONGOING_INTERVIEW_STREAM')


def describe(directory, pin):
    bundle = directory / 'bundle'
    manifest = up.verify_bundle(bundle, pin)
    paths = {key: up.component_path(bundle, manifest['components'][key], key) for key in ('frontend', 'api')}
    stage = up.read_json(paths['frontend'] / 'frontend-stage.json')
    return {'directory': str(directory), 'manifest': manifest, 'pin': pin, 'apiRoot': str(paths['api']),
            'frontendStage': str(paths['frontend']), 'stageId': stage['id'], 'build': stage['buildSha256']}


def check_pair(old, new):
    before, after = old['manifest'], new['manifest']
    up.assert_compatible(before, after)
    for role in ('legacy', 'worker'):
        up.need(before['tuple'][role] == after['tuple'][role], 'UNRELATED_COMPONENT_CHANGED:' + role)
    def backend(release):
        files = up.read_json(Path(release['apiRoot']) / 'release-manifest.json')['files']
        return {k: v for k, v in files.items() if not k.startswith('public/')}
    up.need(backend(old) == backend(new), 'BACKEND_BYTES_CHANGED')
    a, b = [up.read_json(Path(x['frontendStage']) / 'frontend-stage.json') for x in (old, new)]
    up.need(all(a[k] == b[k] for k in ('legacyFiles','compatibility','release','pairingScript')), 'ROUTES_OR_COMPATIBILITY_CHANGED')
    up.need(old['build'] != new['build'], 'NO_NEW_UI')


def retained_resources(old, new, retained=None):
    """Serve version-specific immutable assets from both sealed releases across reloads."""
    sources = [up.read_json(Path(v['frontendStage']) / 'frontend-stage.json')['files'] for v in (old, new)]
    names = sorted(k for k in sources[0].keys() | sources[1].keys() if k.startswith('app/_nuxt/'))
    block = ['    # BEGIN KDL observation UI immutable resources ' + new['pin'] + '\n']
    probes = {}
    for name in names:
        a,b = (files.get(name) for files in sources)
        if retained and name in retained:
            up.need(all(value == retained[name] for value in (a,b) if value), 'HASHED_ASSET_COLLISION')
            continue
        if a and b:
            up.need(a == b, 'HASHED_ASSET_COLLISION')
            continue
        up.need(re.fullmatch(r'app/_nuxt/[A-Za-z0-9_.-]+\.(?:js|mjs|css|png|svg)', name), 'UNEXPECTED_PUBLIC_FILENAME')
        owner = old if a else new
        path = Path(owner['frontendStage']) / name
        up.need(re.fullmatch(r'/opt/kdl-preview/releases/[A-Za-z0-9_./-]+', str(path)) and up.sha(path) == (a or b), 'RESOURCE_MISMATCH')
        mime = {'.js':'text/javascript','.mjs':'text/javascript','.css':'text/css','.png':'image/png','.svg':'image/svg+xml'}[path.suffix]
        block.append(f'''    location = /{name} {{
        if ($request_uri != "/{name}") {{ return 404; }}
        limit_except GET {{ deny all; }}
        alias {path};
        types {{ }}
        default_type {mime};
        add_header Cache-Control "no-store" always;
        add_header X-Content-Type-Options nosniff always;
        add_header Referrer-Policy no-referrer always;
        add_header X-Frame-Options DENY always;
        add_header Cross-Origin-Resource-Policy same-origin always;
        add_header Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'; font-src 'none'; connect-src 'self'; media-src blob:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'" always;
        add_header Permissions-Policy "microphone=(self), camera=(), geolocation=(), payment=()" always;
        add_header Strict-Transport-Security max-age=31536000 always;
        add_header X-KDL-Transport M025-team-HTTPS always;
        add_header X-KDL-Build-Sha256 {owner['build']} always;
    }}
''')
        probes[name] = a or b
    block.append('    # END KDL observation UI immutable resources\n')
    return ''.join(block).encode(), probes


def previous_resources(before, config):
    """Verify each previously installed immutable rule against its original sealed files."""
    release_dirs = ('preview-interview-punctuation-20261026T161856840815Z-90022c987627',
                    'preview-observation-' + OBSERVATION_UI[:16],
                    'preview-observation-' + RECORDING_STARTUP[:16])
    count = BASE_PINS.index(before['pin'])
    chain = [describe(up.BASE / 'releases' / name, pin)
             for name, pin in zip(release_dirs[:count], BASE_PINS[:count])] + [before]
    inherited = {}
    for prior, following in zip(chain, chain[1:]):
        block, additions = retained_resources(prior, following, inherited)
        up.need(config.count(block) == 1, 'PREVIOUS_RESOURCE_RULES_CHANGED')
        inherited.update(additions)
    return inherited, count


EDGE_CURL = ['curl','--noproxy','*','--silent','--show-error','--max-time','5',
             '--resolve', up.DOMAIN + ':443:127.0.0.1']


def wait_edge(build=None):
    # nginx reload returns before every listener has switched generation.
    # Observe HTTPS from outside the service, including the maintenance barrier.
    deadline = time.monotonic() + 20
    last = ''
    while time.monotonic() < deadline:
        r = subprocess.run([*EDGE_CURL, '--dump-header','-', '--output','/dev/null',
                            '--write-out','%{http_code}', up.ORIGIN + '/app/'], capture_output=True, text=True, timeout=7)
        last = r.stdout.strip()[-3:]
        if not r.returncode:
            if build is None and last == '503':
                return
            if build and last == '200' and ('x-kdl-build-sha256: ' + build) in r.stdout.lower():
                return
        time.sleep(.25)
    raise RuntimeError('PUBLIC_ENTRY_NOT_READY:' + (last if last.isdigit() else 'NO_RESPONSE'))


def edge_probe(version, assets):
    wait_edge(version['build'])
    for name, digest in assets.items():
        r = subprocess.run([*EDGE_CURL, '--fail', up.ORIGIN + '/' + name], capture_output=True, timeout=10)
        up.need(r.returncode == 0 and hashlib.sha256(r.stdout).hexdigest() == digest, 'PUBLISHED_RESOURCE_MISMATCH:' + Path(name).name)


def check_running(cfg, version, features):
    deadline = time.monotonic() + 65
    while time.monotonic() < deadline:
        try:
            current = up.service(SERVICE)
            status = up.read_json(up.DATA / 'runtime-status.private.json')
            if (current['ActiveState'] == 'active' and int(current['MainPID']) == status['pid']
                    and status['running'] and status['frontendStageId'] == version['stageId']
                    and all(status.get(k) == v for k, v in features.items())):
                up.probe(cfg, timeout=6)
                header = up.run('curl', '--fail', '--noproxy', '*', '--silent', '--show-error', '--max-time', '5',
                                '--cacert', cfg['certificatePath'], '--resolve', up.DOMAIN + ':8445:127.0.0.1',
                                '--header', 'Host: ' + up.DOMAIN, '--dump-header', '-', '--output', '/dev/null', up.ORIGIN + ':8445/app/')
                if ('x-kdl-build-sha256: ' + version['build']) in header.lower():
                    return
        except (ValueError, OSError, RuntimeError):
            pass
        time.sleep(0.4)
    raise RuntimeError('EXPECTED_BUILD_NOT_READY')


def execute(args):
    up.need(os.geteuid() == 0 and socket.gethostname() == up.HOSTNAME, 'WRONG_PREVIEW_HOST')
    os.umask(0o077)
    with (up.STATE / 'observation-ui-operator.lock').open('a+b') as operator_lock:
        up.fcntl.flock(operator_lock.fileno(), up.fcntl.LOCK_EX | up.fcntl.LOCK_NB)
        return locked(args)


def locked(args):
    rollback = args.action == 'rollback'
    record, cfg = up.read_json(up.DEPLOYMENT), up.read_json(up.CONFIG)
    current_dir = Path(record['releaseDirectory'])
    up.validate_current({k: v for k, v in cfg.items() if k != 'iflytekConfigPath'}, record, current_dir)
    current = describe(current_dir, record['applicationManifestSha256'])
    up.need(all(current[k] == cfg[k] for k in ('apiRoot','frontendStage')), 'CURRENT_SELECTION_DRIFT')
    launcher = Path(record['launcherPath'])
    up.need(launcher.parent.parent == up.BASE / 'launchers' and up.sha(launcher) == record['launcherSha256'], 'LAUNCHER_CHANGED')
    if rollback:
        p = args.receipt
        up.need(p.name == 'transition.json' and p.parent.parent == up.BACKUPS, 'RECEIPT_PATH_INVALID')
        history = up.read_json(p)
        up.need(history['oldPin'] in BASE_PINS and history['newPin'] == current['pin'] and history['newDirectory'] == str(current_dir), 'ROLLBACK_VERSION_CONFLICT')
        target = describe(Path(history['oldDirectory']), history['oldPin'])
        archive_sha = history['oldArchive']
    else:
        up.need(current['pin'] == args.base and up.SHA256.fullmatch(args.manifest), 'BASE_VERSION_CHANGED')
        members = up.inspect_archive(args.archive, args.archive_sha)
        dest = up.BASE / 'releases' / ('preview-observation-' + args.manifest[:16])
        if not dest.exists():
            up.extract_archive(args.archive, dest, members)
        target = describe(dest, args.manifest)
        archive_sha = args.archive_sha
    if rollback:
        check_pair(target, current)
    else:
        check_pair(current, target)
    up.need(up.sha(Path(target['directory']) / 'launcher/start-preview.mjs') == record['launcherSha256'], 'PACKAGED_LAUNCHER_CHANGED')
    status = up.read_json(up.DATA / 'runtime-status.private.json')
    features = {k: status[k] for k in ('nitroSha256','paidServicesEnabled','configuredRealProviders','worker','asr','analysis','voiceprintCloud')}
    check_running(cfg, current, features)
    check_idle()
    protected = up.protected_snapshot()
    originals = {p: p.read_bytes() for p in (up.CONFIG, up.UNIT, up.DEPLOYMENT, NGINX)}
    info = {p: up.metadata(p) for p in originals}
    marker = b'    client_max_body_size 16m;\n'
    up.need(originals[NGINX].count(marker) == 1 and originals[NGINX].count(b'    location = /api/online/interviews/stream {') == 1, 'PROXY_TEMPLATE_CHANGED')
    before, after = (target, current) if rollback else (current, target)
    inherited, prior_blocks = previous_resources(before, originals[NGINX])
    edge, assets = retained_resources(before, after, inherited)
    assets.update(inherited)
    if rollback:
        up.need(originals[NGINX].count(edge) == 1, 'RETAINED_RESOURCE_RULES_CHANGED')
        deployed_proxy = originals[NGINX]
    else:
        up.need(originals[NGINX].count(b'# BEGIN KDL observation UI immutable resources') == prior_blocks, 'PREVIOUS_RESOURCE_RULES_CHANGED')
        deployed_proxy = originals[NGINX].replace(marker, marker + edge)
    gated = originals[NGINX].replace(marker, marker + b'    return 503; # observation interface update\n')
    src = ('WorkingDirectory=' + current['directory'] + '\n').encode()
    up.need(originals[up.UNIT].count(src) == originals[up.UNIT].count(current['directory'].encode()) == 1
            and originals[up.UNIT].count(str(launcher).encode()) == 1, 'SERVICE_TEMPLATE_CHANGED')
    target_unit = originals[up.UNIT].replace(src, ('WorkingDirectory=' + target['directory'] + '\n').encode())
    target_cfg = {**cfg, **{k: target[k] for k in ('apiRoot','frontendStage')}}
    stamp = dt.datetime.now(dt.timezone.utc).strftime('%Y%m%dT%H%M%S%fZ')
    backup = up.BACKUPS / ('observation-ui-' + stamp)
    up.need(shutil.disk_usage(up.BACKUPS).free > 512*1024**2 + 3*sum(f.stat().st_size for f in up.DATA.rglob('*') if f.is_file()), 'INSUFFICIENT_BACKUP_SPACE')
    backup.mkdir(mode=0o700)
    for p in originals:
        (backup / p.name).write_bytes(originals[p])
    private_files = [p for p in up.ETC.rglob('*') if p.is_file() and p != up.CONFIG]
    private_hashes = {str(p): up.sha(p) for p in private_files}
    j = {'oldPin': current['pin'], 'newPin': target['pin'], 'oldDirectory': current['directory'],
         'newDirectory': target['directory'], 'oldArchive': record['archiveSha256'], 'action': args.action,
         'receipt': str(backup / 'transition.json'), 'status': 'PREPARED'}
    def save(state):
        j['status'] = state
        up.private_json(backup / 'transition.json', j)
    def proxy(data):
        up.atomic(NGINX, data, info[NGINX])
        up.run('nginx','-t')
        up.run('systemctl','reload','nginx')
        if data == gated:
            wait_edge()
    def select(configuration, unit, version):
        up.atomic(up.CONFIG, configuration, info[up.CONFIG])
        up.atomic(up.UNIT, unit, info[up.UNIT])
        up.run('systemd-analyze','verify',str(up.UNIT))
        up.run('systemctl','daemon-reload')
        up.run('systemctl','reset-failed',SERVICE)
        up.run('systemctl','start', SERVICE)
        check_running(json.loads(configuration), version, features)
    def stop():
        up.run('systemctl','stop',SERVICE)
        s = up.service(SERVICE)
        up.need(s['ActiveState'] == 'inactive' and s['MainPID'] == '0' and s['Result'] == 'success', 'SERVICE_STOP_FAILED')
    save('PREPARED')
    stopped = False
    try:
        proxy(gated)
        check_idle()
        stopped = True
        stop()
        with (up.STATE / 'instance.lock').open('r+b') as lock:
            up.fcntl.flock(lock.fileno(), up.fcntl.LOCK_EX | up.fcntl.LOCK_NB)
            check_idle()
            baseline = up.sqlite_backups(up.DATA, backup / 'sqlite-consistent')
            shutil.copytree(up.DATA, backup / 'data-original')
            original_data = up.tree_files(up.DATA)
            up.need(up.tree_files(backup / 'data-original') == original_data, 'BACKUP_MISMATCH')
            stable = {k:v for k,v in original_data.items() if not k.endswith(('.sqlite','.sqlite-wal','.sqlite-shm','.sqlite-journal'))
                      and k != 'runtime-status.private.json'}
        save('BACKED_UP')
        candidate = (json.dumps(target_cfg, indent=2) + '\n').encode()
        select(candidate, target_unit, target)
        if not rollback:
            stop()
            select(originals[up.CONFIG], originals[up.UNIT], current)
            save('OLD_RELEASE_RESTART_VERIFIED')
            stop()
            select(candidate, target_unit, target)
            j['rehearsedOldBuild'] = current['build']
        up.need(all(up.logical_database(up.DATA / n) == baseline[n] for n in up.DATABASES), 'DATABASE_CONTENT_CHANGED')
        after_data = up.tree_files(up.DATA)
        up.need(all(after_data.get(k) == v for k,v in stable.items()), 'STATE_FILES_CHANGED')
        up.need(all(up.sha(Path(k)) == v for k,v in private_hashes.items()), 'PRIVATE_CONFIGURATION_CHANGED')
        updated = {**record, 'releaseDirectory': target['directory'], 'archiveSha256': archive_sha,
                   'applicationManifestSha256': target['pin'], 'applicationReleaseId': target['manifest']['releaseId'],
                   'frozenFileCount': len(target['manifest']['files']),
                   'updates': [*record.get('updates',[]), {'at': stamp, 'reason': 'Observation UI ' + args.action,
                               'oldRelease': current['directory'], 'newRelease': target['directory'], 'backupDirectory': str(backup)}]}
        expected_proxy = hashlib.sha256(deployed_proxy).hexdigest()
        updated['changes'] = [{**item, 'installedSha256': expected_proxy if item['path'] == str(NGINX) else up.sha(up.UNIT)}
                              if item.get('path') in (str(up.UNIT), str(NGINX)) else item for item in record.get('changes',[])]
        up.atomic(up.DEPLOYMENT, (json.dumps(updated, indent=2) + '\n').encode(), info[up.DEPLOYMENT])
        proxy(deployed_proxy)
        edge_probe(target, assets)
        protected['files'][str(NGINX)] = expected_proxy
        up.assert_protected(protected)
        j.update(build=target['build'], databasesChecked=len(baseline), retainedAssetsChecked=len(assets))
        save('RUNNING')
        return j
    except Exception as error:
        j['failure'] = up.failure_code(error)
        save('RESTORING')
        try:
            if stopped:
                proxy(gated)
                up.run('systemctl','stop',SERVICE)
                up.need(up.service(SERVICE)['MainPID'] == '0', 'CANDIDATE_STILL_RUNNING')
                up.run('systemctl','reset-failed',SERVICE)
                up.atomic(up.DEPLOYMENT, originals[up.DEPLOYMENT], info[up.DEPLOYMENT])
                select(originals[up.CONFIG], originals[up.UNIT], current)
            if j['failure'] in ('DATABASE_CONTENT_CHANGED','STATE_FILES_CHANGED'):
                save('ORIGINAL_RUNNING_DATA_REVIEW_REQUIRED')
                raise RuntimeError('DATA_REVIEW_REQUIRED')
            proxy(originals[NGINX])
            wait_edge(current['build'])
            save('ORIGINAL_RUNNING')
        except Exception as recovery:
            j['recoveryError'] = up.failure_code(recovery)
            save('RECOVERY_REQUIRES_OPERATOR')
            raise RuntimeError('RECOVERY_REQUIRES_OPERATOR') from recovery
        raise


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest='action', required=True)
    install = commands.add_parser('install')
    install.add_argument('--manifest', required=True)
    install.add_argument('--base', choices=BASE_PINS, default=OLD)
    install.add_argument('--archive', type=Path, required=True)
    install.add_argument('--archive-sha', required=True)
    commands.add_parser('rollback').add_argument('--receipt', type=Path, required=True)
    try:
        print(json.dumps(execute(parser.parse_args())))
    except Exception as error:
        print(json.dumps({'ok': False, 'error': up.failure_code(error)}))
        raise SystemExit(1)
