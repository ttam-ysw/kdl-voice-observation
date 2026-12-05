"""No services or network: current PCM, unknown charges and exact proxy are guarded."""
import contextlib, importlib.util, json, sqlite3, tempfile, unittest
from pathlib import Path
from unittest import mock
HERE=Path(__file__).resolve().parent
spec=importlib.util.spec_from_file_location('cache_update',HERE/'update-preview-interview-cache-20261025.py')
mod=importlib.util.module_from_spec(spec);spec.loader.exec_module(mod)
class CacheUpdate(unittest.TestCase):
    def setUp(self):
        self.temp=tempfile.TemporaryDirectory(prefix='.tmp-cache-update-',dir=HERE)
        self.root=Path(self.temp.name).resolve()
        for name in mod.up.DATABASES:
            with contextlib.closing(sqlite3.connect(self.root/name)) as db,db:
                db.executescript('CREATE TABLE canonical(id TEXT,pcm BLOB); CREATE TABLE attempts(id TEXT,state TEXT,usage REAL);')
                db.execute('INSERT INTO canonical VALUES(?,?)',('fictional',b'\x00\x02\x00\x03'))
                db.execute('INSERT INTO attempts VALUES(?,?,?)',('fictional','unknown',15603.625))
        self.before={name:mod.up.logical_database(self.root/name) for name in mod.up.DATABASES}
    def tearDown(self): self.temp.cleanup()
    def verify(self): return mod.verify_databases(self.before,self.root,[],[])
    def test_existing_pcm_and_unknown_usage_preserved(self): self.assertEqual(self.verify(),self.before)
    def test_audio_change_rejected(self):
        with contextlib.closing(sqlite3.connect(self.root/'online-interviews.sqlite')) as db,db: db.execute("UPDATE canonical SET pcm=X'00'")
        with self.assertRaisesRegex(RuntimeError,'ORIGINAL_SCHEMA_OR_ROWS_CHANGED'): self.verify()
    def test_unknown_cannot_be_cleared(self):
        with contextlib.closing(sqlite3.connect(self.root/'online-interviews.sqlite')) as db,db: db.execute("UPDATE attempts SET state='completed'")
        with self.assertRaisesRegex(RuntimeError,'ORIGINAL_SCHEMA_OR_ROWS_CHANGED'): self.verify()
    def test_schema_change_rejected(self):
        with contextlib.closing(sqlite3.connect(self.root/'online-interviews.sqlite')) as db,db: db.execute('CREATE TABLE extra(id TEXT)')
        with self.assertRaisesRegex(RuntimeError,'ORIGINAL_SCHEMA_OR_ROWS_CHANGED'): self.verify()
    def test_proxy_upgrade_scope_unchanged(self):
        original=('server {\n    client_max_body_size 16m;\n'+mod.STREAM_BLOCK+'    location / {\n        proxy_set_header Upgrade "";\n    }\n}\n').encode()
        maintenance,new=mod.proxy_versions(original)
        self.assertEqual(new,original);self.assertEqual(maintenance.count(b'return 503;'),1)
        with self.assertRaises(RuntimeError):mod.proxy_versions(original.replace(mod.STREAM_BLOCK.encode(),b''))
    def test_only_four_reviewed_backend_inputs_and_no_schema_changes(self):
        p=HERE/'interview-stream-cache-review-20261025.json';r=json.loads(p.read_text())
        self.assertEqual(mod.up.sha(p),mod.REVIEW_SHA);self.assertEqual(r['addedSchema'],[]);self.assertEqual(r['changes']['frontend'],[])
        self.assertEqual(len(r['changes']['api']),4)
if __name__=='__main__':unittest.main(verbosity=2)
