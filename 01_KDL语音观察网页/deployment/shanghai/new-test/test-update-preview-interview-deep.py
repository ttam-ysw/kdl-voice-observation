"""Fictional SQLite guards only; never execute an updater, service or network call."""
import contextlib
import copy
import hashlib
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest import mock

SOURCE = Path(__file__).with_name('update-preview-interview-deep-20261024.py')
SPEC = importlib.util.spec_from_file_location('interview_deep_update', SOURCE)
mod = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(mod)
WORKSPACE = Path(__file__).resolve().parents[4]


def digest(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':')).encode()).hexdigest()


class ClosedInterviewGuard(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='.tmp-preview-deep-guard-', dir=WORKSPACE)
        self.data = Path(self.temporary.name).resolve()
        # TemporaryDirectory only removes its own checked workspace child.
        self.assertEqual(self.data.parent, WORKSPACE)
        self.old_pins = mod.CLOSED_CAPTURE_SHA, mod.CLOSED_STREAM_SHA, mod.CLOSED_STREAM_SOURCE_SHA
        self.forbid_run = mock.patch.object(mod.up, 'run', side_effect=AssertionError('SERVICE_OR_COMMAND_NOT_ALLOWED'))
        self.forbid_run.start()
        self.capture = {'active': True, 'captureId': 'fictional-capture', 'memberId': 'fictional-observer',
                        'deviceId': 'fictional-device', 'startedAt': '2030-01-01T00:00:00Z'}
        self.classes = [{'id': 'fictional-class', 'captureLeases': [self.capture]}]
        self.record = {'id': 'fictional-interview', 'state': 'recording', 'revision': 7,
                       'chunkCount': 2, 'byteLength': 108642, 'durationMs': 4010, 'fixture': True}
        self.records = [('fictional-interview', 'fictional-class', 'fictional-observer', self.record)]
        self.stream = {'id': 'fictional-stream', 'state': 'open', 'nextSequence': 2, 'endMs': 2058,
                       'offsetMs': 0, 'lastEventSequence': 1}
        self.streams = [self.stream]
        self.operations = [{'state': 'completed', 'operationId': 'fictional-operation'}]
        self.write_databases()
        self.pin_current()

    def tearDown(self):
        mod.CLOSED_CAPTURE_SHA, mod.CLOSED_STREAM_SHA, mod.CLOSED_STREAM_SOURCE_SHA = self.old_pins
        self.forbid_run.stop()
        self.temporary.cleanup()

    def write_databases(self):
        with contextlib.closing(sqlite3.connect(self.data / 'online-classrooms.sqlite')) as db:
            with db:
                db.execute('CREATE TABLE IF NOT EXISTS online_state(id INTEGER PRIMARY KEY,data TEXT)')
                db.execute('DELETE FROM online_state')
                db.execute('INSERT INTO online_state VALUES(1,?)', (json.dumps({'classes': self.classes}),))
        with contextlib.closing(sqlite3.connect(self.data / 'online-interviews.sqlite')) as db:
            with db:
                db.execute('CREATE TABLE IF NOT EXISTS interviews(id TEXT PRIMARY KEY,class_id TEXT,author_id TEXT,data TEXT)')
                db.execute('CREATE TABLE IF NOT EXISTS interview_speech_streams(id TEXT PRIMARY KEY,data TEXT)')
                db.execute('CREATE TABLE IF NOT EXISTS interview_speech_operations(id INTEGER PRIMARY KEY,data TEXT)')
                for table in ('interviews', 'interview_speech_streams', 'interview_speech_operations'):
                    db.execute('DELETE FROM ' + table)
                db.executemany('INSERT INTO interviews VALUES(?,?,?,?)', [(key, classroom, observer, json.dumps(row))
                                for key, classroom, observer, row in self.records])
                db.executemany('INSERT INTO interview_speech_streams VALUES(?,?)', [(row['id'], json.dumps(row)) for row in self.streams])
                db.executemany('INSERT INTO interview_speech_operations(data) VALUES(?)', [(json.dumps(row),) for row in self.operations])

    def pin_current(self):
        captures = [{'classId': classroom['id'], **{key: lease.get(key) for key in ('captureId', 'memberId', 'deviceId', 'startedAt')}}
                    for classroom in self.classes for lease in classroom['captureLeases'] if lease['active']]
        interviews = [{'interviewId': key, 'classId': classroom, 'authorId': observer}
                      for key, classroom, observer, row in self.records if row['state'] == 'recording']
        records = {key: hashlib.sha256(json.dumps(row).encode()).hexdigest()
                   for key, _, _, row in self.records if row['state'] == 'recording'}
        streams = {row['id']: hashlib.sha256(json.dumps(row).encode()).hexdigest()
                   for row in self.streams if row['state'] in ('opening', 'open', 'finishing')}
        mod.CLOSED_CAPTURE_SHA = digest({'captures': captures, 'interviews': interviews, 'records': records})
        mod.CLOSED_STREAM_SHA = digest(streams)
        mod.CLOSED_STREAM_SOURCE_SHA = digest({row['id']: {key: value for key, value in row.items()
            if key not in ('state', 'errorCode', 'pendingOperation')} for row in self.streams})

    def check(self, after_stop=False):
        mod.assert_closed_capture(self.data, after_stop=after_stop)

    def reject(self, code, after_stop=False):
        self.write_databases()
        with self.assertRaisesRegex(RuntimeError, '^' + code + '$'):
            self.check(after_stop)

    def test_exact_confirmed_capture_and_active_stream_are_read_only(self):
        before = {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in self.data.iterdir()}
        self.check()
        self.assertEqual(before, {path.name: hashlib.sha256(path.read_bytes()).hexdigest() for path in self.data.iterdir()})

    def test_graceful_cloud_close_preserves_original_capture_and_record(self):
        original_capture, original_record = copy.deepcopy(self.capture), copy.deepcopy(self.record)
        self.stream['state'] = 'unknown'
        self.stream['errorCode'] = 'SPEECH_PROCESS_CLOSED'
        self.stream['pendingOperation'] = None
        self.write_databases()
        self.check(after_stop=True)
        self.assertEqual(self.capture, original_capture)
        self.assertEqual(self.record, original_record)

    def test_exact_previously_closed_cloud_stream_is_allowed(self):
        self.stream['state'] = 'completed'
        self.write_databases()
        self.check()
        self.check(after_stop=True)

    def test_new_capture_is_rejected(self):
        self.classes[0]['captureLeases'].append({**self.capture, 'captureId': 'fictional-new-capture'})
        self.reject('CLOSED_CAPTURE_CHANGED')

    def test_changed_capture_device_is_rejected(self):
        self.capture['deviceId'] = 'fictional-other-device'
        self.reject('CLOSED_CAPTURE_CHANGED')

    def test_new_recording_interview_is_rejected(self):
        self.records.append(('fictional-new-interview', 'fictional-class', 'fictional-observer', {**self.record, 'id': 'fictional-new-interview'}))
        self.reject('CLOSED_CAPTURE_CHANGED')

    def test_original_audio_revision_change_is_rejected(self):
        self.record['revision'] += 1
        self.reject('CLOSED_CAPTURE_CHANGED')

    def test_original_audio_count_or_size_change_is_rejected(self):
        for field in ('chunkCount', 'byteLength', 'durationMs'):
            with self.subTest(field=field):
                self.record[field] += 1
                try:self.reject('CLOSED_CAPTURE_CHANGED')
                finally:self.record[field] -= 1

    def test_unknown_new_active_stream_is_rejected(self):
        for state in ('opening', 'open', 'finishing', 'prepared', 'completed', 'unknown', 'failed'):
            with self.subTest(state=state):
                self.streams.append({**self.stream, 'id': 'fictional-new-stream', 'state': state, 'nextSequence': 1, 'endMs': 0})
                try:self.reject('CLOSED_CLOUD_SOURCE_CHANGED')
                finally:self.streams.pop()

    def test_same_stream_changed_pcm_sequence_time_or_event_is_rejected(self):
        for field in ('nextSequence', 'endMs', 'lastEventSequence'):
            with self.subTest(field=field):
                self.stream[field] += 1
                try:self.reject('CLOSED_CLOUD_SOURCE_CHANGED')
                finally:self.stream[field] -= 1

    def test_running_operation_is_rejected_before_or_after_stop(self):
        self.operations.append({'state': 'running', 'operationId': 'fictional-new-running'})
        self.reject('SPEECH_OPERATION_STILL_RUNNING')
        self.stream['state'] = 'completed'
        self.reject('SPEECH_OPERATION_STILL_RUNNING', after_stop=True)

    def test_no_active_stream_is_allowed_after_stop_even_when_exactly_pinned(self):
        for state in ('opening', 'open', 'finishing'):
            with self.subTest(state=state):
                self.stream['state'] = state
                self.write_databases()
                self.pin_current()
                self.reject('CLOUD_STREAM_NOT_SETTLED_AFTER_CLOSE', after_stop=True)

    def test_prepared_stream_with_audio_is_rejected(self):
        self.stream.update(state='prepared', nextSequence=2)
        self.reject('PREPARED_STREAM_HAS_AUDIO')
        self.stream.update(nextSequence=1, endMs=1)
        self.reject('PREPARED_STREAM_HAS_AUDIO')

    def test_empty_prepared_stream_has_no_audio_or_active_cloud_occupancy(self):
        self.stream.update(state='prepared', nextSequence=1, endMs=0, offsetMs=0)
        self.write_databases()
        self.pin_current()
        self.check(after_stop=True)

    def test_after_stop_cannot_remove_both_original_capture_and_record(self):
        self.capture['active'] = False
        self.record['state'] = 'completed'
        self.stream['state'] = 'completed'
        self.reject('CLOSED_CAPTURE_CHANGED', after_stop=True)

    def test_after_stop_cannot_change_original_record_revision(self):
        self.record['revision'] += 1
        self.stream['state'] = 'completed'
        self.reject('CLOSED_CAPTURE_CHANGED', after_stop=True)

    def test_fully_idle_requires_its_exact_empty_pin(self):
        self.classes[0]['captureLeases'] = []
        self.records = []
        self.streams = []
        self.write_databases()
        self.pin_current()
        self.check()
        self.check(after_stop=True)

    def test_unconfirmed_pending_pins_reject_even_fully_idle(self):
        self.classes[0]['captureLeases'] = []
        self.records = []
        self.streams = []
        self.write_databases()
        self.pin_current()
        mod.CLOSED_CAPTURE_SHA = 'PENDING_CURRENT_PAGE_CONFIRMATION'
        self.reject('CURRENT_PAGE_STATE_UNCONFIRMED')
        self.reject('CURRENT_PAGE_STATE_UNCONFIRMED', after_stop=True)

    def test_unconfirmed_pending_cloud_pin_rejects_active_stream(self):
        mod.CLOSED_STREAM_SHA = 'PENDING_CURRENT_PAGE_CONFIRMATION'
        self.reject('CURRENT_PAGE_STATE_UNCONFIRMED')

    def test_unconfirmed_source_pin_rejects_every_state(self):
        mod.CLOSED_STREAM_SOURCE_SHA = 'PENDING_CURRENT_PAGE_CONFIRMATION'
        self.reject('CURRENT_PAGE_STATE_UNCONFIRMED')
        self.stream['state'] = 'unknown'
        self.reject('CURRENT_PAGE_STATE_UNCONFIRMED', after_stop=True)

    def test_unconfirmed_cloud_pin_rejects_even_when_no_stream_is_active(self):
        self.classes[0]['captureLeases'] = []
        self.records = []
        self.streams = []
        self.write_databases()
        self.pin_current()
        mod.CLOSED_STREAM_SHA = 'PENDING_CURRENT_PAGE_CONFIRMATION'
        with self.assertRaises(RuntimeError):self.check()

    def test_removing_original_stream_is_rejected_after_stop(self):
        self.streams = []
        self.reject('CLOSED_CLOUD_SOURCE_CHANGED', after_stop=True)

    def test_active_stream_settlement_fields_cannot_change_before_stop(self):
        self.stream['pendingOperation'] = 'fictional-new-pending'
        self.reject('CLOSED_CLOUD_STREAM_CHANGED')


class ReviewedSourceAllowlist(unittest.TestCase):
    def test_exporter_is_reviewed_at_its_actual_service_path(self):
        self.assertIn('frontend-pilot/src/services/local-interview-export.ts', mod.FRONTEND_CHANGES)
        self.assertNotIn('frontend-pilot/src/local-interview-export.ts', mod.FRONTEND_CHANGES)


if __name__ == '__main__':
    unittest.main(verbosity=2)
