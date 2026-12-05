"""Migration protection checks using fictional SQLite, never a real service."""
import contextlib
import copy
import importlib.util
import json
from pathlib import Path
import sqlite3
import tempfile
import unittest
from unittest import mock

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('stream_update', HERE / 'update-preview-interview-stream-20261025.py')
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)


class StreamMigration(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory(prefix='.tmp-stream-update-', dir=HERE)
        self.root = Path(self.temporary.name).resolve()
        self.path = self.root / 'online-interviews.sqlite'
        self.run_patch = mock.patch.object(mod.up, 'run', side_effect=AssertionError('NO_SERVICES_OR_NETWORK'))
        self.run_patch.start()
        self.review = mod.up.read_json(HERE / 'interview-stream-review-20261025.json')
        with contextlib.closing(sqlite3.connect(self.path)) as db, db:
            db.executescript('CREATE TABLE original_audio(id TEXT PRIMARY KEY,audio BLOB); CREATE TABLE original_receipts(id TEXT,data TEXT);')
            db.execute('INSERT INTO original_audio VALUES(?,?)', ('fictional', b'original-bytes\x00\x01'))
            db.execute('INSERT INTO original_receipts VALUES(?,?)', ('fictional-unknown', '{"state":"unknown","usage":39036}'))
        self.before, self.old_schema = mod.up.logical_database(self.path), mod.act.schemas(self.path)
        with contextlib.closing(sqlite3.connect(self.path)) as db, db:
            db.executescript('\n'.join(row[3] + ';' for row in sorted(self.review['addedSchema'], key=lambda row: row[0] != 'table')
                                      if row[3] and row[1] != 'sqlite_sequence'))

    def tearDown(self):
        self.run_patch.stop()
        self.assertEqual(self.root.parent, HERE)
        self.temporary.cleanup()

    def verify(self):
        mod.verify_additions(self.before, mod.up.logical_database(self.path), self.old_schema,
                             mod.act.schemas(self.path), self.review['addedSchema'])

    def test_only_twelve_empty_tables_added_original_audio_and_unknown_usage_unchanged(self):
        self.verify()
        self.assertFalse(mod.has_canonical_audio(self.root))

    def test_original_bytes_overwrite_rejected(self):
        with contextlib.closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE original_audio SET audio=X'00'")
        with self.assertRaisesRegex(RuntimeError, 'ORIGINAL_TABLE_ROWS_CHANGED'): self.verify()

    def test_unknown_receipt_cannot_be_rewritten_as_success(self):
        with contextlib.closing(sqlite3.connect(self.path)) as db, db:
            db.execute("UPDATE original_receipts SET data='completed'")
        with self.assertRaisesRegex(RuntimeError, 'ORIGINAL_TABLE_ROWS_CHANGED'): self.verify()

    def test_undocumented_table_or_index_rejected(self):
        for statement in ('CREATE TABLE unreviewed(value TEXT)', 'CREATE INDEX unreviewed ON original_audio(audio)'):
            with self.subTest(statement=statement):
                with contextlib.closing(sqlite3.connect(self.path)) as db, db: db.execute(statement)
                with self.assertRaisesRegex(RuntimeError, 'UNREVIEWED_SCHEMA_ADDITION'): self.verify()
                with contextlib.closing(sqlite3.connect(self.path)) as db, db:
                    db.execute('DROP ' + ('TABLE' if 'TABLE' in statement else 'INDEX') + ' unreviewed')

    def test_new_pcm_requires_reader_compatible_compensation(self):
        with contextlib.closing(sqlite3.connect(self.path)) as db, db:
            db.execute('INSERT INTO interview_stream_blocks VALUES(?,?,?,?,?,?,?)', ('fictional', 1, 'segment', 0, 1, '{}', b'\x00\x00'))
        self.assertTrue(mod.has_canonical_audio(self.root))
        with self.assertRaisesRegex(RuntimeError, 'NEW_WORK_DURING_MIGRATION'): self.verify()

    def test_original_schema_drop_rejected(self):
        with contextlib.closing(sqlite3.connect(self.path)) as db, db: db.execute('DROP TABLE original_audio')
        with self.assertRaises(RuntimeError): self.verify()


class ProxyScope(unittest.TestCase):
    def test_exact_stream_route_only_general_upgrade_stays_disabled(self):
        original = b'server {\n    client_max_body_size 16m;\n    location / {\n        proxy_set_header Upgrade "";\n    }\n}\n'
        maintenance, new = mod.proxy_versions(original)
        self.assertEqual(new.replace(mod.STREAM_BLOCK.encode(), b''), original)
        self.assertEqual(new.count(b'location = /api/online/interviews/stream'), 1)
        self.assertIn(b'return 503;', maintenance)
        self.assertNotIn(b'return 503;', new)
        self.assertIn(b'proxy_set_header Upgrade "";', new)
        self.assertIn(b'proxy_ssl_verify on;', new)
        self.assertIn(b'proxy_set_header X-Forwarded-For "";', new)

    def test_changed_or_already_upgraded_proxy_is_not_overwritten(self):
        for value in (b'', b'location / {}', mod.STREAM_BLOCK.encode()):
            with self.assertRaises(RuntimeError): mod.proxy_versions(value)

    def test_review_hash_matches_pinned_artifact_and_only_interview_sources(self):
        self.assertEqual(mod.up.sha(HERE / 'interview-stream-review-20261025.json'), mod.REVIEW_SHA)
        review = mod.up.read_json(HERE / 'interview-stream-review-20261025.json')
        self.assertFalse(any('tgmd' in name for paths in review['changes'].values() for name in paths))


if __name__ == '__main__': unittest.main(verbosity=2)
