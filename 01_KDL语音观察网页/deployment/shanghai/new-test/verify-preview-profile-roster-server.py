#!/usr/bin/env python3
"""Fictional TGMD roster synchronization checks on preview; all credentials stay on the server."""
import datetime
import importlib.util
import json
from pathlib import Path
import urllib.error
import urllib.parse

spec = importlib.util.spec_from_file_location('verification', Path(__file__).with_name('verify-preview-tgmd-server.py'))
v = importlib.util.module_from_spec(spec)
spec.loader.exec_module(v)


def without_profile(student):
    return {key: value for key, value in student.items() if key not in ('sex', 'birthDate')}


def rejected(client, path, command, payload, revision=None):
    try:
        client.command(path, command, payload, revision)
    except urllib.error.HTTPError as error:
        return 400 <= error.code < 500
    return False


def main():
    accounts = json.loads(Path('/etc/kdl-preview/accounts.private.json').read_text())['accounts']
    sessions = {}
    for role in ('admin', 'android', 'iphone'):
        client = v.Session()
        client.request('/api/auth/login', {key: accounts[role][key] for key in ('username', 'password')})
        current = client.request('/api/online/session')
        client.csrf = current['csrfToken']
        v.check(role + ' original login', current['member']['role'] == ('admin' if role == 'admin' else 'observer'))
        personal = client.request('/api/tgmd/workspace')
        shared = client.request('/api/tgmd/collaboration')
        originals = {'rosters': {row['id']: v.digest(row) for row in personal['rosters']},
                     'assessments': {row['id']: v.digest(row) for row in personal['assessments']},
                     'collaboration': {row['id']: v.digest(row) for row in shared['assessments']}}
        sessions[role] = (client, current['member']['id'], originals)
    client, owner, _ = sessions['admin']
    personal = client.request('/api/tgmd/workspace')
    stamp = datetime.datetime.now(datetime.timezone.utc).strftime('%H%M%S')
    students = [{'id': v.new_id('student'), 'name': name, 'number': str(i+1).zfill(3), 'sex': 'unknown', 'birthDate': ''}
                for i, name in enumerate(('补填示例甲', '补填示例乙'))]
    roster = {'id': v.new_id('roster'), 'ownerId': owner, 'version': 0, 'schoolName': '虚构测试学校',
              'className': '名单同步检查（虚构）' + stamp, 'students': students, 'archived': False}
    personal = client.command('/api/tgmd/commands', 'saveRoster', {'roster': roster}, personal['revision'])['workspace']
    saved_roster = next(row for row in personal['rosters'] if row['id'] == roster['id'])
    now = datetime.datetime.now(datetime.timezone.utc).isoformat().replace('+00:00', 'Z')
    scores = [1]*33 + [0]*13 + [1]*47 + [0]*7
    assessment = {'id': v.new_id('assessment'), 'ownerId': owner, 'version': 0, 'name': '名单同步检查（虚构）' + stamp,
                  'date': '2026-10-22', 'rosterId': roster['id'], 'rosterVersion': saved_roster['version'],
                  'students': [{**student, 'scores': list(scores), 'attendance': 'present', 'note': '虚构保留检查',
                                'cursor': {'skill': 4, 'trial': 1}} for student in students],
                  'status': 'completed', 'archived': False, 'ruleVersion': 'tgmd3-cn-record-20261019',
                  'createdAt': now, 'updatedAt': now, 'schoolName': roster['schoolName'], 'className': roster['className'],
                  'teacherName': '测试教师', 'note': ''}
    assessment['students'][0]['scores'][0] = None
    assessment['students'][0]['missing'] = {'0': 'missed-observation'}
    personal = client.command('/api/tgmd/commands', 'saveAssessment', {'assessment': assessment}, personal['revision'])['workspace']
    old = next(row for row in personal['assessments'] if row['id'] == assessment['id'])
    payload = {'assessmentId': old['id'], 'studentId': students[0]['id'], 'expectedVersion': old['version'],
               'profile': {'sex': 'female', 'birthDate': '2018-09-01'}, 'syncRoster': True}
    personal = client.command('/api/tgmd/commands', 'saveStudentProfile', payload, personal['revision'])['workspace']
    fixed = next(row for row in personal['assessments'] if row['id'] == old['id'])
    v.check('completed personal profile saved', fixed['status'] == 'completed' and fixed['students'][0]['sex'] == 'female' and fixed['students'][0]['birthDate'] == '2018-09-01')
    v.check('all personal scoring and student identity retained', list(map(without_profile, fixed['students'])) == list(map(without_profile, old['students'])))
    v.check('unselected student profile retained', fixed['students'][1] == old['students'][1])
    updated_roster = next(row for row in personal['rosters'] if row['id'] == roster['id'])
    v.check('class profile synchronized without changing other students', updated_roster['students'][0] == {**saved_roster['students'][0], **payload['profile']} and updated_roster['students'][1:] == saved_roster['students'][1:] and updated_roster['version'] == saved_roster['version'] + 1)
    v.check('stale profile rejected', rejected(client, '/api/tgmd/commands', 'saveStudentProfile', payload, personal['revision']))
    invalid = {**payload, 'expectedVersion': fixed['version'], 'profile': {'sex': 'female', 'birthDate': '2030-01-01'}}
    v.check('future birth date rejected', rejected(client, '/api/tgmd/commands', 'saveStudentProfile', invalid, personal['revision']))
    v.check('rejections preserve completed personal assessment', next(row for row in client.request('/api/tgmd/workspace')['assessments'] if row['id'] == old['id']) == fixed)

    path = '/api/tgmd/collaboration/commands'
    shared_id = v.new_id('assessment')
    client.command(path, 'createAssessment', {'assessmentId': shared_id, 'rosterId': roster['id'], 'studentIds': [student['id'] for student in students], 'name': '协作名单同步（虚构）' + stamp, 'date': '2026-10-22'})
    get_shared = lambda: next(row for row in client.request('/api/tgmd/collaboration')['assessments'] if row['id'] == shared_id)
    student_id = students[0]['id']
    client.command(path, 'claimStudent', {'assessmentId': shared_id, 'studentId': student_id, 'expectedAssignmentEpoch': 0})
    shared = get_shared()
    record = {key: assessment['students'][0][key] for key in ('scores', 'missing', 'attendance', 'note', 'cursor')}
    client.command(path, 'saveStudent', {'assessmentId': shared_id, 'studentId': student_id, 'expectedVersion': shared['studentVersions'][student_id], 'assignmentEpoch': shared['assignments'][student_id]['epoch'], 'student': record})
    shared = get_shared()
    client.command(path, 'setStatus', {'assessmentId': shared_id, 'expectedVersion': shared['version'], 'status': 'completed'})
    before = get_shared()
    profile = {'assessmentId': shared_id, 'studentId': student_id, 'expectedVersion': before['studentVersions'][student_id], 'assignmentEpoch': before['assignments'][student_id]['epoch'], 'profile': {'sex': 'female', 'birthDate': '2018-09-01'}, 'syncRoster': True}
    profile['profile']['birthDate'] = '2018-09-02'
    v.check('non-participant profile access denied', rejected(sessions['iphone'][0], path, 'saveStudentProfile', profile))
    client.command(path, 'saveStudentProfile', profile)
    shared = get_shared()
    v.check('completed collaboration profile saved', shared['status'] == 'completed' and shared['students'][0]['sex'] == 'female' and shared['students'][0]['birthDate'] == '2018-09-02')
    v.check('collaborative scores and missing reasons retained', list(map(without_profile, shared['students'])) == list(map(without_profile, before['students'])))
    v.check('assignments and score authors retained', shared['assignments'] == before['assignments'] and shared['studentAuthors'] == before['studentAuthors'])
    v.check('stale collaborative profile rejected', rejected(client, path, 'saveStudentProfile', profile))
    v.check('rejected collaborative update leaves assessment unchanged', get_shared() == shared)
    after = client.request('/api/tgmd/workspace')
    synced_roster = next(row for row in after['rosters'] if row['id'] == roster['id'])
    v.check('collaboration correction synchronizes organizer roster', synced_roster['students'][0]['birthDate'] == '2018-09-02' and synced_roster['version'] == updated_roster['version'] + 1)
    v.check('other started personal assessment stays unchanged', next(row for row in after['assessments'] if row['id'] == fixed['id']) == fixed)
    fresh_id = v.new_id('assessment')
    client.command(path, 'createAssessment', {'assessmentId': fresh_id, 'rosterId': roster['id'], 'studentIds': [student['id'] for student in students], 'name': '名单同步后新测评（虚构）' + stamp, 'date': '2026-10-22'})
    fresh = next(row for row in client.request('/api/tgmd/collaboration')['assessments'] if row['id'] == fresh_id)
    v.check('new assessment inherits latest roster profile with empty scores', fresh['students'][0]['sex'] == 'female' and fresh['students'][0]['birthDate'] == '2018-09-02' and all(score is None for student in fresh['students'] for score in student['scores']))
    v.check('previous collaborative assessment stays unchanged', get_shared() == shared)
    for role, (session, _, originals) in sessions.items():
        personal = session.request('/api/tgmd/workspace')
        collaboration = session.request('/api/tgmd/collaboration')
        for kind, hashes in originals.items():
            rows = collaboration['assessments'] if kind == 'collaboration' else personal[kind]
            present = {row['id']: v.digest(row) for row in rows}
            v.check(role + ' existing ' + kind + ' retained', all(present.get(key) == digest for key, digest in hashes.items()))
    runtime = json.loads(Path('/var/lib/kdl-preview/data/runtime-status.private.json').read_text())
    v.check('paid providers remain disabled', runtime.get('paidServicesEnabled') is False and runtime.get('configuredRealProviders') == 0 and runtime.get('providerGuardInvocations') == 0)
    return {'ok': True, 'certificateVerified': True, 'checks': v.checks,
            'fixture': {'className': roster['className'], 'personalAssessmentId': assessment['id'], 'collaborationAssessmentId': shared_id},
            'credentialsExported': False, 'realProviderCalls': 0}


if __name__ == '__main__':
    try:
        print(json.dumps(main(), ensure_ascii=False))
    except Exception as error:
        print(json.dumps({'ok': False, 'errorType': type(error).__name__, 'checks': v.checks,
                          **({'httpStatus': error.code, 'path': urllib.parse.urlsplit(error.url).path} if isinstance(error, urllib.error.HTTPError) else {}),
                          **({'checkFailure': str(error)} if type(error) is RuntimeError else {})}, ensure_ascii=False))
        raise SystemExit(1)
