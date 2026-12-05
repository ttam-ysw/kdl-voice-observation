#!/usr/bin/env python3
"""Run on the preview server. Credentials and sessions never leave this process."""
import datetime
import hashlib
import http.cookiejar
import json
from pathlib import Path
import ssl
import urllib.error
import urllib.request
import urllib.parse
import uuid

ORIGIN = 'https://preview.kdl-observe.cn'
checks = []
def check(label, condition):
    if not condition: raise RuntimeError(label)
    checks.append(label)
def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()
def new_id(kind): return 'tgmd-' + kind + '-' + str(uuid.uuid4())
class Session:
    def __init__(self):
        self.client = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()), urllib.request.HTTPSHandler(context=ssl.create_default_context()))
        self.csrf = None
    def request(self, path, body=None):
        headers = {'x-kdl-request': '1', 'Origin': ORIGIN, 'Referer': ORIGIN + '/app/', 'Sec-Fetch-Site': 'same-origin', 'Sec-Fetch-Mode': 'cors', 'User-Agent': 'KDL-Preview-Verification/1.0'}
        if self.csrf: headers['x-csrf-token'] = self.csrf
        if body is not None: headers['Content-Type'] = 'application/json'
        request = urllib.request.Request(ORIGIN + path, data=None if body is None else json.dumps(body).encode(), headers=headers)
        with self.client.open(request, timeout=20) as response:
            return json.loads(response.read())
    def command(self, path, command, payload, revision=None):
        body = {'operationId': str(uuid.uuid4()), 'command': command, 'payload': payload}
        if revision is not None: body['expectedRevision'] = revision
        return self.request(path, body)

def main():
    data = json.loads(Path('/etc/kdl-preview/accounts.private.json').read_text())
    accounts = data['accounts']
    sessions = {}
    for role in ('admin', 'android', 'iphone'):
        client = Session()
        client.request('/api/auth/login', {k: accounts[role][k] for k in ('username', 'password')})
        current = client.request('/api/online/session'); client.csrf = current['csrfToken']
        check(role + ' original account login', current['member']['role'] == ('admin' if role == 'admin' else 'observer'))
        check(role + ' personal TGMD readable', client.request('/api/tgmd/workspace')['protocol'] == 'kdl.tgmd.v1')
        check(role + ' collaboration identity matches', client.request('/api/tgmd/collaboration')['memberId'] == current['member']['id'])
        sessions[role] = (client, current)
    client, identity = sessions['admin']; owner = identity['member']['id']
    personal = client.request('/api/tgmd/workspace'); shared_before = client.request('/api/tgmd/collaboration')
    old_personal = {kind: {row['id']: digest(row) for row in personal[kind]} for kind in ('rosters', 'assessments')}
    old_shared = {row['id']: digest(row) for row in shared_before['assessments']}
    students = [{'id': new_id('student'), 'name': name, 'number': str(i+1).zfill(3), 'sex': 'female', 'birthDate': '2018-09-01'} for i, name in enumerate(('示例甲', '示例乙'))]
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%H%M%S')
    roster = {'id': new_id('roster'), 'ownerId': owner, 'version': 0, 'schoolName': '虚构测试学校', 'className': '新版报告检查（虚构）' + stamp, 'students': students, 'archived': False}
    personal = client.command('/api/tgmd/commands', 'saveRoster', {'roster': roster}, personal['revision'])['workspace']
    saved = next(r for r in personal['rosters'] if r['id'] == roster['id'])
    scores = [1]*33 + [0]*13 + [1]*47 + [0]*7
    now = datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z')
    assessment = {'id': new_id('assessment'), 'ownerId': owner, 'version': 0, 'name': '新版报告检查（虚构）' + stamp, 'date': '2026-10-22', 'rosterId': roster['id'], 'rosterVersion': saved['version'], 'students': [{**s, 'scores': list(scores), 'attendance': 'present', 'note': '', 'cursor': {'skill': 0, 'trial': 0}} for s in students], 'status': 'ongoing', 'archived': False, 'ruleVersion': 'tgmd3-cn-record-20261019', 'createdAt': now, 'updatedAt': now, 'schoolName': roster['schoolName'], 'className': roster['className'], 'teacherName': '测试教师', 'note': ''}
    assessment['students'][0]['scores'][0] = None; assessment['students'][0]['missing'] = {'0': 'missed-observation'}
    personal = client.command('/api/tgmd/commands', 'saveAssessment', {'assessment': assessment}, personal['revision'])['workspace']
    saved_assessment = next(a for a in personal['assessments'] if a['id'] == assessment['id'])
    check('personal original blank and reason saved separately', saved_assessment['students'][0]['scores'][0] is None and saved_assessment['students'][0]['missing']['0'] == 'missed-observation')
    # Old clients omit the new field; the server must preserve existing reasons.
    legacy = json.loads(json.dumps(saved_assessment)); del legacy['students'][0]['missing']
    personal = client.command('/api/tgmd/commands', 'saveAssessment', {'assessment': legacy}, personal['revision'])['workspace']
    check('old personal payload retains optional missing reasons', next(a for a in personal['assessments'] if a['id'] == assessment['id'])['students'][0]['missing']['0'] == 'missed-observation')
    shared_id = new_id('assessment'); path = '/api/tgmd/collaboration/commands'
    client.command(path, 'createAssessment', {'assessmentId': shared_id, 'rosterId': roster['id'], 'studentIds': [s['id'] for s in students], 'name': '空缺定位检查（虚构）' + stamp, 'date': '2026-10-22'})
    for i, student in enumerate(students):
        client.command(path, 'claimStudent', {'assessmentId': shared_id, 'studentId': student['id'], 'expectedAssignmentEpoch': 0})
        shared = next(a for a in client.request('/api/tgmd/collaboration')['assessments'] if a['id'] == shared_id)
        record = {'scores': list(scores), 'attendance': 'present', 'note': '', 'cursor': {'skill': 0, 'trial': 0}}
        if i == 0: record['scores'][0] = None; record['missing'] = {'0': 'missed-observation'}
        client.command(path, 'saveStudent', {'assessmentId': shared_id, 'studentId': student['id'], 'expectedVersion': shared['studentVersions'][student['id']], 'assignmentEpoch': shared['assignments'][student['id']]['epoch'], 'student': record})
    shared = next(a for a in client.request('/api/tgmd/collaboration')['assessments'] if a['id'] == shared_id)
    check('collaboration original blank and reason saved', shared['students'][0]['scores'][0] is None and shared['students'][0]['missing']['0'] == 'missed-observation')
    first = students[0]['id']; record = {k: shared['students'][0][k] for k in ('scores', 'attendance', 'note', 'cursor')}
    client.command(path, 'saveStudent', {'assessmentId': shared_id, 'studentId': first, 'expectedVersion': shared['studentVersions'][first], 'assignmentEpoch': shared['assignments'][first]['epoch'], 'student': record})
    shared = next(a for a in client.request('/api/tgmd/collaboration')['assessments'] if a['id'] == shared_id)
    check('old collaborative payload retains missing reasons', shared['students'][0]['missing']['0'] == 'missed-observation')
    after = client.request('/api/tgmd/workspace'); shared_after = client.request('/api/tgmd/collaboration')
    for kind, originals in old_personal.items():
        present = {r['id']: digest(r) for r in after[kind]}
        check('existing personal ' + kind + ' preserved', all(present.get(k) == v for k,v in originals.items()))
    present = {r['id']: digest(r) for r in shared_after['assessments']}
    check('existing collaboration assessments preserved', all(present.get(k) == v for k,v in old_shared.items()))
    runtime = json.loads(Path('/var/lib/kdl-preview/data/runtime-status.private.json').read_text())
    check('paid providers remain disabled', runtime.get('paidServicesEnabled') is False and runtime.get('configuredRealProviders') == 0 and runtime.get('providerGuardInvocations') == 0)
    return {'ok': True, 'certificateVerified': True, 'checks': checks, 'fixture': {'className': roster['className'], 'personalAssessmentId': assessment['id'], 'collaborationAssessmentId': shared_id}, 'credentialsExported': False, 'realProviderCalls': 0}

if __name__ == '__main__':
    try: print(json.dumps(main(), ensure_ascii=False))
    except Exception as error:
        # Never print HTTP bodies, credentials, cookies, CSRF tokens or locals.
        print(json.dumps({'ok': False, 'errorType': type(error).__name__, 'checks': checks,
                          **({'httpStatus': error.code, 'path': urllib.parse.urlsplit(error.url).path} if isinstance(error, urllib.error.HTTPError) else {}),
                          **({'checkFailure': str(error)} if type(error) is RuntimeError else {})}, ensure_ascii=False))
        raise SystemExit(1)
