"""Fictional guard checks; no service, network, credentials or real data."""
import contextlib
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest

path=Path(__file__).with_name('update-preview-interview-stability-20261024.py')
spec=importlib.util.spec_from_file_location('stability',path)
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)

class ClosedCaptureGuard(unittest.TestCase):
    def setUp(self):
        self.original=(mod.up.capture_occupancy,mod.up.readonly_database,mod.CLOSED_CAPTURE_SHA)
        self.captures=[{'captureId':'fictional-capture'}]
        self.interviews=[{'interviewId':'fictional-interview'}]
        self.raw=json.dumps({'state':'recording','chunkCount':0})
        self.streams=[{'state':'prepared','nextSequence':1,'endMs':0,'offsetMs':0}]
        self.operations=[{'state':'completed'}]
        mod.up.capture_occupancy=lambda _: (self.captures,self.interviews)
        fixture=self
        class Database:
            def execute(self,query):
                if query=='SELECT id,data FROM interviews':return [('fictional-interview',fixture.raw)] if fixture.interviews else []
                if 'interview_speech_streams' in query:return [(json.dumps(row),) for row in fixture.streams]
                if 'interview_speech_operations' in query:return [(json.dumps(row),) for row in fixture.operations]
                raise AssertionError(query)
        @contextlib.contextmanager
        def database(_):yield Database()
        mod.up.readonly_database=database
        value={'captures':self.captures,'interviews':self.interviews,'records':{'fictional-interview':hashlib.sha256(self.raw.encode()).hexdigest()}}
        mod.CLOSED_CAPTURE_SHA=hashlib.sha256(json.dumps(value,sort_keys=True,separators=(',',':')).encode()).hexdigest()

    def tearDown(self):
        mod.up.capture_occupancy,mod.up.readonly_database,mod.CLOSED_CAPTURE_SHA=self.original

    def check(self):mod.assert_closed_capture(Path('fictional-data'))

    def test_exact_closed_record_survives_without_mutation(self):
        raw=self.raw;self.check();self.assertEqual(self.raw,raw)
        self.streams[0]['state']='failed';self.check()

    def test_new_capture_is_blocked(self):
        self.captures.append({'captureId':'new-capture'})
        with self.assertRaisesRegex(RuntimeError,'CLOSED_CAPTURE_CHANGED'):self.check()

    def test_new_original_audio_is_blocked(self):
        self.raw=json.dumps({'state':'recording','chunkCount':1})
        with self.assertRaisesRegex(RuntimeError,'CLOSED_CAPTURE_CHANGED'):self.check()

    def test_active_cloud_connection_is_blocked(self):
        self.streams[0]['state']='open'
        with self.assertRaisesRegex(RuntimeError,'ACTIVE_CLOUD_STREAM'):self.check()

    def test_running_cloud_operation_is_blocked(self):
        self.operations[0]['state']='running'
        with self.assertRaisesRegex(RuntimeError,'SPEECH_OPERATION_STILL_RUNNING'):self.check()

    def test_prepared_stream_with_audio_is_blocked(self):
        self.streams[0]['nextSequence']=2
        with self.assertRaisesRegex(RuntimeError,'PREPARED_STREAM_HAS_AUDIO'):self.check()

    def test_completed_capture_is_allowed_but_cloud_work_is_not(self):
        self.captures.clear();self.interviews.clear();self.check()
        self.streams[0]['state']='finishing'
        with self.assertRaisesRegex(RuntimeError,'ACTIVE_CLOUD_STREAM'):self.check()

if __name__=='__main__':unittest.main()
