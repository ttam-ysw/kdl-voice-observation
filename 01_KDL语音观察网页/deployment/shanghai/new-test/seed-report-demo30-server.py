#!/usr/bin/env python3
"""Preview-only fictional class. Credentials and command journal stay on the server."""
import datetime
import hashlib
import importlib.util
import json
import os
from pathlib import Path
import sys
import urllib.error
import uuid

ROOT = Path('/var/lib/kdl-preview/demo-private')
JOURNAL = ROOT / 'full-report-30-20261022.private.json'
EXPECTED_SHA = '14ce99d2a67de5c2a8cc6916ebf35f2e9c41b2cd1f87beb5f53033973ee72933'
OWNER = 'shanghai-preview-admin'
PERSONAL = '/api/tgmd/commands'
SHARED = '/api/tgmd/collaboration/commands'
checks = []

def need(condition, code):
    if not condition:
        raise RuntimeError(code)

def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()

def write_private(path, value):
    need(not path.is_symlink(), 'JOURNAL_LINK_REJECTED')
    temporary = path.with_name(path.name + '.' + str(uuid.uuid4()) + '.tmp')
    descriptor = os.open(temporary, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, 'w') as stream:
        json.dump(value, stream)
        stream.flush()
        os.fsync(stream.fileno())
    os.replace(temporary, path)

def main():
    need(sys.platform == 'linux' and len(sys.argv) == 2, 'SERVER_ARGUMENTS_REQUIRED')
    raw = Path(sys.argv[1]).read_bytes()
    need(hashlib.sha256(raw).hexdigest() == EXPECTED_SHA, 'FIXTURE_SHA_MISMATCH')
    fixture = json.loads(raw)
    need(fixture['schema'] == 'kdl.tgmd.full-report-demo30.v1' and fixture['fictional'] is True, 'FICTIONAL_FIXTURE_REQUIRED')
    roster, expected = fixture['roster'], fixture['assessment']
    need(roster['ownerId'] == expected['ownerId'] == OWNER and len(expected['students']) == 30, 'FIXTURE_OWNER_MISMATCH')
    need('虚构' in roster['className'] and '虚构' in expected['name'], 'FICTIONAL_LABEL_REQUIRED')
    for row in expected['students']:
        need(row['name'].startswith('演示学生') and row['sex'] in ('male', 'female') and row['birthDate'], 'INCOMPLETE_PROFILE')
        need(len(row['scores']) == 100 and all(type(v) is int and v in (0, 1) for v in row['scores']), 'INCOMPLETE_SCORES')
    need(ROOT.is_dir() and not ROOT.is_symlink() and ROOT.stat().st_mode & 0o077 == 0, 'PRIVATE_ROOT_REQUIRED')
    spec = importlib.util.spec_from_file_location('preview_verify', '/tmp/verify-preview-tgmd-server.py')
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    need(module.ORIGIN == 'https://preview.kdl-observe.cn', 'PREVIEW_ONLY')
    credentials = json.loads(Path('/etc/kdl-preview/accounts.private.json').read_text())['accounts']['admin']
    client = module.Session()
    client.request('/api/auth/login', {k: credentials[k] for k in ('username', 'password')})
    identity = client.request('/api/online/session')
    need(identity['member']['id'] == OWNER and identity['member']['role'] == 'admin', 'ADMIN_IDENTITY_MISMATCH')
    client.csrf = identity['csrfToken']

    def workspace():
        return client.request('/api/tgmd/workspace'), client.request('/api/tgmd/collaboration')

    personal, collaboration = workspace()
    if JOURNAL.exists():
        need(not JOURNAL.is_symlink() and JOURNAL.stat().st_mode & 0o077 == 0, 'PRIVATE_JOURNAL_REQUIRED')
        journal = json.loads(JOURNAL.read_text())
        need(journal['fixtureSha256'] == EXPECTED_SHA and journal['ownerId'] == OWNER, 'JOURNAL_BINDING_MISMATCH')
    else:
        need(not any(r['id'] == roster['id'] or r['className'] == roster['className'] for r in personal['rosters']), 'DEMO_ALREADY_EXISTS_KEEP_JOURNAL')
        need(not any(a['id'] == expected['id'] or a['name'] == expected['name'] for a in collaboration['assessments']), 'DEMO_ALREADY_EXISTS_KEEP_JOURNAL')
        journal = {'schema': 'kdl.tgmd.full-report-demo30.journal.v1', 'ownerId': OWNER, 'fixtureSha256': EXPECTED_SHA,
                   'createdAt': datetime.datetime.now(datetime.timezone.utc).isoformat(), 'completed': False, 'commands': {},
                   'before': {'rosters': {r['id']: digest(r) for r in personal['rosters']},
                              'personalAssessments': {a['id']: digest(a) for a in personal['assessments']},
                              'collaborationAssessments': {a['id']: digest(a) for a in collaboration['assessments']},
                              'invitations': digest(collaboration.get('invitations', []))}}
        write_private(JOURNAL, journal)

    def command(key, path, name, payload, revision=None):
        item = journal['commands'].get(key)
        if item is None:
            body = {'operationId': 'report-demo30-' + str(uuid.uuid4()), 'command': name, 'payload': payload}
            if revision is not None:
                body['expectedRevision'] = revision
            item = {'path': path, 'body': body, 'signature': digest(body), 'dispatched': False, 'confirmed': False}
            journal['commands'][key] = item
            write_private(JOURNAL, journal)
        need(item['path'] == path and item['body']['command'] == name and item['signature'] == digest(item['body']), 'COMMAND_BINDING_MISMATCH')
        if item['confirmed']:
            return
        if item['dispatched']:
            result = client.request(path + '/reconcile', item['body'])
            need(result.get('status') == 'confirmed', 'ORIGINAL_COMMAND_STILL_UNKNOWN')
        else:
            item['dispatched'] = True
            write_private(JOURNAL, journal)
            result = client.request(path, item['body'])
            need(result.get('ok') is True, 'COMMAND_NOT_CONFIRMED')
        item['confirmed'] = True
        write_private(JOURNAL, journal)

    command('roster', PERSONAL, 'saveRoster', {'roster': roster}, personal['revision'])
    command('assessment', SHARED, 'createAssessment', {'assessmentId': expected['id'], 'rosterId': roster['id'],
            'studentIds': [s['id'] for s in expected['students']], 'name': expected['name'], 'date': expected['date']})

    def current():
        return next(a for a in client.request('/api/tgmd/collaboration')['assessments'] if a['id'] == expected['id'])

    for index, student in enumerate(expected['students']):
        saved = current()
        student_id = student['id']
        assignment = saved['assignments'][student_id]
        need(assignment['memberId'] in ('', OWNER), 'UNEXPECTED_ASSIGNMENT')
        command('claim-' + student_id, SHARED, 'claimStudent', {'assessmentId': expected['id'], 'studentId': student_id,
                'expectedAssignmentEpoch': assignment['epoch']})
        saved = current()
        command('scores-' + student_id, SHARED, 'saveStudent', {'assessmentId': expected['id'], 'studentId': student_id,
                'expectedVersion': saved['studentVersions'][student_id], 'assignmentEpoch': saved['assignments'][student_id]['epoch'],
                'student': {k: student[k] for k in ('scores', 'attendance', 'note', 'cursor')}})
        if (index + 1) % 10 == 0:
            print(json.dumps({'progress': 'fictional_students_saved', 'count': index + 1}), flush=True)
    saved = current()
    need(all(s['scores'] == e['scores'] for s, e in zip(saved['students'], expected['students'])), 'SCORE_READBACK_MISMATCH')
    command('complete', SHARED, 'setStatus', {'assessmentId': expected['id'], 'status': 'completed', 'expectedVersion': saved['version']})
    personal, collaboration = workspace()
    saved_roster = next(r for r in personal['rosters'] if r['id'] == roster['id'])
    saved = next(a for a in collaboration['assessments'] if a['id'] == expected['id'])
    need(saved_roster['students'] == roster['students'], 'ROSTER_READBACK_MISMATCH')
    need(saved['students'] == expected['students'], 'STUDENT_READBACK_MISMATCH')
    need(saved['status'] == 'completed' and saved['date'] == expected['date'] and saved['rosterVersion'] == saved_roster['version'], 'REPORT_STATE_MISMATCH')
    need(len(saved['members']) == 1 and saved['members'][0]['id'] == OWNER, 'UNEXPECTED_MEMBER')
    checks.extend(['30 roster profiles match fixture', '30 assessment profiles and 3000 binary score cells match fixture', 'assessment completed', 'roster and assessment snapshot agree', 'one organizer and no invitations sent'])
    for label, rows in [('rosters', personal['rosters']), ('personalAssessments', personal['assessments']), ('collaborationAssessments', collaboration['assessments'])]:
        actual = {r['id']: digest(r) for r in rows}
        need(all(actual.get(key) == value for key, value in journal['before'][label].items()), 'EXISTING_DATA_CHANGED_' + label)
        checks.append('all pre-existing ' + label + ' unchanged')
    need(journal['before']['invitations'] == digest(collaboration.get('invitations', [])), 'INVITATIONS_CHANGED')
    checks.append('pre-existing invitations unchanged')
    runtime = json.loads(Path('/var/lib/kdl-preview/data/runtime-status.private.json').read_text())
    need(runtime.get('paidServicesEnabled') is False and runtime.get('configuredRealProviders') == 0 and runtime.get('providerGuardInvocations') == 0, 'PROVIDER_STATE_CHANGED')
    checks.append('paid providers remain disabled')
    journal['completed'] = True
    journal['finalAssessmentSha256'] = digest(saved)
    write_private(JOURNAL, journal)
    # This report contains only newly generated fictional data, never old records or credentials.
    result = {'ok': True, 'checks': checks, 'fixtureSha256': EXPECTED_SHA, 'commandsConfirmed': len(journal['commands']),
              'assessment': saved, 'roster': saved_roster, 'credentialsExported': False, 'invitesSent': 0, 'realProviderCalls': 0}
    write_private(ROOT / 'full-report-30-20261022-result.json', result)
    print(json.dumps({'ok': True, 'checks': checks, 'commandsConfirmed': len(journal['commands']), 'studentCount': 30,
          'assessmentId': saved['id'], 'rosterId': saved_roster['id'], 'version': saved['version'], 'status': saved['status']}, ensure_ascii=False))

if __name__ == '__main__':
    try:
        main()
    except Exception as error:
        # Do not print response bodies, credentials, sessions, or other students' data.
        print(json.dumps({'ok': False, 'errorType': type(error).__name__,
              **({'httpStatus': error.code} if isinstance(error, urllib.error.HTTPError) else {}),
              **({'checkFailure': str(error)} if type(error) is RuntimeError else {})}))
        raise SystemExit(1)
