#!/usr/bin/python3
"""One synthetic ASR submission, never automatically retry a cloud request."""
import datetime as dt
import hashlib
import json
import os
import pathlib
import subprocess
import time
import urllib.request
import uuid

ORIGIN = 'https://kdl-observe.cn'
WORK = pathlib.Path('/opt/kdl-observe/maintenance/m025-renewal-20261018')
STATE = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
MARKER = WORK / 'live-attempt.json'
RESULT = WORK / 'live-result.json'
report = {'environment': 'SHANGHAI_PUBLIC_HTTPS_REAL_ASR_SYNTHETIC_SPEECH',
          'physicalMicrophoneTested': False, 'browserExportTested': False,
          'automaticCloudRetry': False}

def call(path, body=None, method=None, cookie=None, page=None, content_type='application/json'):
    headers = {'Origin': ORIGIN, 'Sec-Fetch-Site': 'same-origin', 'X-KDL-Request': '1'}
    if cookie:
        headers['Cookie'] = cookie
    if page:
        headers['X-KDL-Page'] = page
    if body is not None:
        headers['Content-Type'] = content_type
        if not isinstance(body, bytes):
            body = json.dumps(body).encode()
    req = urllib.request.Request(ORIGIN + path, data=body, method=method, headers=headers)
    with urllib.request.urlopen(req, timeout=15) as response:
        return response.status, response.headers, json.loads(response.read())

try:
    # Fail before authentication/submission if a prior attempt exists.
    fd = os.open(MARKER, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    session = str(uuid.uuid4())
    with os.fdopen(fd, 'w') as output:
        json.dump({'startedAt': dt.datetime.now(dt.timezone.utc).isoformat(), 'session': session}, output)
        output.flush()
        os.fsync(output.fileno())
    audio = WORK / 'fictional.webm'
    subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-n', '-i', '/tmp/kdl-renewal-fictional-20261018.wav',
                    '-ac', '1', '-ar', '48000', '-c:a', 'libopus', str(audio)], check=True, capture_output=True)
    duration = float(subprocess.check_output(['ffprobe', '-v', 'error', '-show_entries', 'format=duration',
                                             '-of', 'default=noprint_wrappers=1:nokey=1', str(audio)], text=True))
    data = audio.read_bytes()
    before = {str(path): hashlib.sha256(path.read_bytes()).hexdigest() for path in (STATE / 'dispatch').glob('*.json')}
    entries = json.loads(pathlib.Path('/etc/kdl-observe/team-entries.json').read_text())
    token = entries['KDL021'].split('#member=')[1]
    code, headers, _ = call('/m025-connect', {'token': token})
    assert code == 200
    cookie = headers['Set-Cookie'].split(';')[0]
    code, _, connection = call('/api/m014/connect', {'sessionId': session, 'createdAt': dt.datetime.now(dt.timezone.utc).isoformat()}, cookie=cookie)
    assert code == 200 and connection['ready'] is True
    metadata = dict(version='kdl.asr.v1', instanceId=connection['instanceId'], sessionId=session,
                    draftId=str(uuid.uuid4()), sourceAttemptId=str(uuid.uuid4()), asrJobId=str(uuid.uuid4()),
                    retryNumber=0, expectedAsrGeneration=0, sourceSha256=hashlib.sha256(data).hexdigest(),
                    mimeType='audio/webm;codecs=opus', durationMs=round(duration * 1000), byteLength=len(data),
                    captureState='saved-valid', stopReason='user-release')
    code, _, reserved = call('/api/v1/asr/jobs', metadata, cookie=cookie, page=connection['pageNonce'])
    assert code == 201
    ticket = reserved['job']['ticket']
    MARKER.write_text(json.dumps({'session': session, 'ticket': ticket, 'metadata': metadata}, indent=2) + '\n')
    code, _, uploaded = call('/api/v1/asr/jobs/' + ticket + '/audio', data, method='PUT',
                             cookie=cookie, page=connection['pageNonce'], content_type=metadata['mimeType'])
    assert code == 202
    deadline = time.monotonic() + 85
    while time.monotonic() < deadline:
        code, _, response = call('/api/v1/asr/jobs/' + ticket, cookie=cookie, page=connection['pageNonce'])
        job = response['job']
        if job['state'] in ['succeeded', 'failed', 'cancelled']:
            break
        time.sleep(2)
    assert job['state'] == 'succeeded', 'ASR_DID_NOT_SUCCEED'
    assert job['result']['text'].strip()
    after = list((STATE / 'dispatch').glob('*.json'))
    assert len(after) == len(before) + 1
    assert all(hashlib.sha256(pathlib.Path(path).read_bytes()).hexdigest() == checksum for path, checksum in before.items())
    report.update(passed=True, member='KDL021', connect=200, classroom=200, reserve=201, upload=202,
                  jobState=job['state'], fictionalTranscript=job['result']['text'], durationMs=metadata['durationMs'],
                  priorDispatchesPreserved=len(before), dispatchesAfter=len(after), cloudSubmissionsThisCheck=1)
except Exception as error:
    # Error response text may contain sensitive data; retain only its class/code.
    report.update(passed=False, error=type(error).__name__)
    RESULT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
    print(json.dumps(report, ensure_ascii=False))
    raise SystemExit(1)
RESULT.write_text(json.dumps(report, ensure_ascii=False, indent=2) + '\n')
print(json.dumps(report, ensure_ascii=False))
