"""Isolated SQLite guards; no network, service or real data access."""
import contextlib, importlib.util, json, sqlite3, unittest
from pathlib import Path
HERE=Path(__file__).resolve().parent
def load(name,path):
    spec=importlib.util.spec_from_file_location(name,HERE/path)
    value=importlib.util.module_from_spec(spec);spec.loader.exec_module(value);return value
mod=load('timeline_update','update-preview-interview-simple-20261026.py')
base=load('cache_guard_checks','test-update-preview-interview-cache.py')
base.mod=mod

class TimelineUpdate(base.CacheUpdate):
    def test_only_four_reviewed_backend_inputs_and_no_schema_changes(self):
        review=HERE/'interview-simple-real-review-20261026.json';value=json.loads(review.read_text())
        self.assertEqual(mod.up.sha(review),mod.REVIEW_SHA)
        self.assertEqual(value['addedSchema'],[]);self.assertEqual(value['changes']['api'],[])
        self.assertEqual(value['changes']['frontend'],['frontend-pilot/src/components/InterviewCapturePanel.vue', 'frontend-pilot/src/components/InterviewConversation.vue', 'frontend-pilot/src/components/InterviewSheet.vue', 'frontend-pilot/src/components/InterviewTools.vue', 'frontend-pilot/src/components/InterviewWorkspace.vue', 'frontend-pilot/src/components/LocalInterview.vue', 'frontend-pilot/src/local-interview.ts', 'frontend-pilot/src/services/interview-conversation.ts', 'frontend-pilot/src/ui/motion/interview-sheet.ts'])
        self.assertTrue(value['compatibilityUnchanged'] and value['legacyUnchanged'])
    def occupancy(self,active=False,recording=False,epoch='ended'):
        with contextlib.closing(sqlite3.connect(self.root/'online-classrooms.sqlite')) as db,db:
            db.executescript('CREATE TABLE online_state(id INTEGER,data TEXT);')
            db.execute('INSERT INTO online_state VALUES(1,?)',(json.dumps({'classes':[{'id':'fictional-class','captureLeases':[{'active':active,'captureId':'fictional-capture'}]}]}),))
        with contextlib.closing(sqlite3.connect(self.root/'online-interviews.sqlite')) as db,db:
            db.executescript('CREATE TABLE interviews(id TEXT,class_id TEXT,author_id TEXT,data TEXT); CREATE TABLE interview_stream_epochs(id TEXT,state TEXT);')
            db.execute('INSERT INTO interviews VALUES(?,?,?,?)',('fictional','fictional-class','fictional-actor',json.dumps({'state':'recording' if recording else 'completed'})))
            db.execute('INSERT INTO interview_stream_epochs VALUES(?,?)',('fictional',epoch))
    def test_idle_with_unknown_receipts_is_read_only(self):
        self.occupancy(epoch='unknown');before={name:mod.up.logical_database(self.root/name) for name in mod.up.DATABASES}
        mod.assert_idle(self.root)
        self.assertEqual(before,{name:mod.up.logical_database(self.root/name) for name in mod.up.DATABASES})
    def test_active_phone_capture_blocks_before_restart(self):
        self.occupancy(active=True)
        with self.assertRaisesRegex(RuntimeError,'ACTIVE_RECORDING'):mod.assert_idle(self.root)
    def test_recording_interview_blocks_even_without_device_lease(self):
        self.occupancy(recording=True)
        with self.assertRaisesRegex(RuntimeError,'ACTIVE_RECORDING'):mod.assert_idle(self.root)
    def test_background_transcription_blocks_update(self):
        self.occupancy(epoch='open')
        with self.assertRaisesRegex(RuntimeError,'ACTIVE_STREAM'):mod.assert_idle(self.root)

if __name__=='__main__':unittest.main(verbosity=2)
