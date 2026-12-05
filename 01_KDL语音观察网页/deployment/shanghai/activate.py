#!/usr/bin/python3
"""Read one bounded credential payload from SSH stdin. Never print it."""
import datetime, json, os, pathlib, pwd, re, secrets, subprocess, sys, uuid

def private_json(path, value, uid, gid):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as file:
        json.dump(value, file)
    os.chown(path, uid, gid)

try:
    raw = sys.stdin.buffer.read(4097)
    if len(raw) > 4096: raise ValueError()
    payload = json.loads(raw)
    key, maximum = payload.get('apiKey', ''), payload.get('maxCalls')
    if not isinstance(key, str) or not re.fullmatch(r'[A-Za-z0-9._~+/-]+=*', key) or not 20 <= len(key) <= 256:
        raise ValueError()
    if type(maximum) is not int or not 1 <= maximum <= 200: raise ValueError()
    release = pathlib.Path('/etc/kdl-observe/release-path').read_text().strip()
    if not re.fullmatch(r'/opt/kdl-observe/releases/m024-[A-Za-z0-9-]+', release): raise ValueError()
    if pathlib.Path('/etc/kdl-observe/service.env').exists():
        print('M024_ALREADY_CONFIGURED_NO_QUOTA_RESET'); sys.exit(2)
    account = pwd.getpwnam('kdl')
    batch = str(uuid.uuid4())
    state = pathlib.Path('/var/lib/kdl/state') / batch
    state.mkdir(mode=0o700)
    os.chown(state, account.pw_uid, account.pw_gid)
    issued = datetime.datetime.now(datetime.timezone.utc)
    expires = issued + datetime.timedelta(days=7)
    private_json(state / 'authorization.json', {
        'version': 'kdl.m024.authorization.v1', 'batchId': batch, 'authorized': True,
        'scope': 'fictional-deployment-validation', 'maxCalls': maximum, 'maxDurationMs': 25000,
        'issuedAt': issued.isoformat(), 'expiresAt': expires.isoformat(),
    }, account.pw_uid, account.pw_gid)
    values = {
        'KDL_DEPLOYMENT_MODE': 'controlled-production', 'KDL_DEPLOYMENT_ORIGIN': 'https://kdl-observe.cn',
        'KDL_DEPLOYMENT_PORT': '8443', 'KDL_DEPLOYMENT_STATE_DIR': str(state),
        'KDL_DEPLOYMENT_AUTH_FILE': str(state / 'authorization.json'), 'KDL_DEPLOYMENT_BUILD_DIR': release + '/public',
        'KDL_DEPLOYMENT_CERT_FILE': '/etc/kdl-observe/tls/fullchain.pem',
        'KDL_DEPLOYMENT_KEY_FILE': '/etc/kdl-observe/tls/privkey.pem',
        'KDL_ASR_ENABLE': '1', 'KDL_ASR_PROVIDER': 'doubao', 'KDL_ASR_MODEL': 'doubao-recording-file-recognition-2.0',
        'KDL_ASR_AUDIO_MODE': 'wav', 'KDL_ASR_FFMPEG': '/usr/bin/ffmpeg', 'KDL_ASR_FFPROBE': '/usr/bin/ffprobe',
        'KDL_ASR_HOTWORDS_ENABLE': '1', 'KDL_DOUBAO_BOOSTING_TABLE_ID': 'd1d5d621-84ca-4eaa-a1ad-b3a632f88eb3',
        'KDL_ASR_CLIENT_TOKEN': secrets.token_urlsafe(32), 'KDL_DOUBAO_API_KEY': key,
    }
    fd = os.open('/etc/kdl-observe/service.env', os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w') as file:
        file.write(''.join(name + '=' + value + '\n' for name, value in values.items()))
    pathlib.Path('/etc/kdl-observe/state-path').write_text(str(state) + '\n')
    os.chmod('/etc/kdl-observe/state-path', 0o600)
    result = subprocess.run(['systemctl', 'enable', '--now', 'kdl-observe.service'], capture_output=True)
    print('M024_ACTIVATED' if result.returncode == 0 else 'M024_START_FAILED_CONFIGURATION_RETAINED')
    sys.exit(result.returncode)
except Exception:
    print('M024_ACTIVATION_FAILED_NO_SECRET_DETAILS')
    sys.exit(1)
