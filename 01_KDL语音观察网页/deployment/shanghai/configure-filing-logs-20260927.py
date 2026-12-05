#!/usr/bin/python3
"""Add scoped security logs; retain original configuration for rollback."""
import grp, hashlib, json, os, pathlib, pwd, subprocess, time

base = pathlib.Path('/var/log/kdl-security')
backup = pathlib.Path('/etc/kdl-observe/filing-20260927-log-backup')
stream = pathlib.Path('/etc/nginx/stream-conf.d/kdl.conf')
site = pathlib.Path('/etc/nginx/sites-available/kdl-observe')
http_format = pathlib.Path('/etc/nginx/conf.d/kdl-security-format.conf')
syslog = pathlib.Path('/etc/rsyslog.d/21-kdl-security.conf')
rotation = pathlib.Path('/etc/logrotate.d/kdl-security')
assert not any(p.exists() for p in [backup, http_format, syslog, rotation, base])
original = {p: p.read_bytes() for p in [stream, site]}
assert original[stream].count(b'proxy_pass 127.0.0.1:8443;') == 1
assert original[site].count(b'access_log off;') == 2

def run(*args):
    return subprocess.run(args, capture_output=True, text=True, check=True)

def write(path, value, mode=0o644):
    temporary = path.with_name(path.name + '.filing-next')
    fd = os.open(temporary, os.O_CREAT | os.O_EXCL | os.O_WRONLY, mode)
    with os.fdopen(fd, 'wb') as f:
        f.write(value); f.flush(); os.fsync(f.fileno())
    os.chown(temporary, 0, 0); os.replace(temporary, path)

backup.mkdir(mode=0o700)
for path, contents in original.items():
    saved = backup / path.name
    saved.write_bytes(contents); saved.chmod(0o600)
base.mkdir(mode=0o750)
os.chown(base, pwd.getpwnam('syslog').pw_uid, grp.getgrnam('adm').gr_gid)
for name in ['tls-connections.log', 'http-connections.log', 'system-events.log']:
    p = base/name; p.touch(mode=0o640)
    os.chown(p, pwd.getpwnam('syslog').pw_uid, grp.getgrnam('adm').gr_gid)

stream_format = b'''log_format kdl_connection escape=json '{"at":"$time_iso8601","ip":"$remote_addr","port":"$remote_port","protocol":"$protocol","status":"$status","sent":$bytes_sent,"received":$bytes_received,"seconds":$session_time}';
'''
http_definition = b'''log_format kdl_http_security escape=json '{"at":"$time_iso8601","ip":"$remote_addr","method":"$request_method","status":"$status","sent":$bytes_sent,"seconds":$request_time}';
'''
syslog_definition = b'''# Separate retained copy of authentication, firewall and KDL service lifecycle events.
if ($syslogfacility-text == 'auth' or $syslogfacility-text == 'authpriv'
    or ($syslogfacility-text == 'kern' and $msg contains '[UFW ')
    or ($programname == 'systemd' and $msg contains 'kdl-observe')
    or ($programname == 'node' and $msg contains '"status":' and $msg contains 'M02')) then {
    action(type="omfile" file="/var/log/kdl-security/system-events.log"
           fileOwner="syslog" fileGroup="adm" fileCreateMode="0640")
}
'''
rotation_definition = b'''/var/log/kdl-security/*.log {
    daily
    rotate 210
    missingok
    notifempty
    compress
    delaycompress
    create 0640 syslog adm
    sharedscripts
    postrotate
        /usr/sbin/invoke-rc.d nginx rotate >/dev/null 2>&1
        /usr/lib/rsyslog/rsyslog-rotate
    endscript
}
'''
try:
    write(http_format, http_definition)
    write(stream, stream_format + original[stream].replace(b'    proxy_pass', b'    access_log /var/log/kdl-security/tls-connections.log kdl_connection;\n    proxy_pass'), 0o640)
    write(site, original[site].replace(b'access_log off;', b'access_log /var/log/kdl-security/http-connections.log kdl_http_security;'))
    write(syslog, syslog_definition)
    write(rotation, rotation_definition)
    run('nginx', '-t'); run('rsyslogd', '-N1'); run('logrotate', '--debug', '/etc/logrotate.conf')
    run('systemctl', 'reload', 'nginx')
    run('systemctl', 'restart', 'rsyslog')
    run('logger', '-p', 'authpriv.notice', '-t', 'kdl-security-check', 'Registration maintenance: security log routing verified.')
    for _ in range(20):
        if 'Registration maintenance: security log routing verified.' in (base/'system-events.log').read_text(errors='replace'):
            break
        time.sleep(.2)
    else:
        raise RuntimeError('SECURITY_LOG_ROUTE_FAILED')
    assert run('systemctl', 'is-active', 'nginx', 'rsyslog').stdout.strip().splitlines() == ['active', 'active']
    print(json.dumps({'status':'SECURITY_LOGS_CONFIGURED','rotation':'daily, 210 archives, delayed compression',
        'startsNow':True,'historicalLogsNotRecreated':True,'nginxSyntax':True,'rsyslogSyntax':True,
        'logrotateSyntax':True,'securityEventRouting':True,
        'accessFields':'time, IP, connection metadata only; no URL/query/cookie/body',
        'files':{str(p):hashlib.sha256(p.read_bytes()).hexdigest() for p in [stream,site,http_format,syslog,rotation]},
        'backup':str(backup)}))
except Exception as error:
    for path, contents in original.items():
        write(path, contents, 0o640 if path == stream else 0o644)
    for path in [http_format, syslog, rotation]:
        if path.exists(): path.unlink()
    run('nginx', '-t'); run('systemctl', 'reload', 'nginx'); run('systemctl', 'restart', 'rsyslog')
    print(json.dumps({'status':'SECURITY_LOG_SETUP_FAILED_CONFIGURATION_RESTORED','reason':type(error).__name__}))
    raise SystemExit(1)
