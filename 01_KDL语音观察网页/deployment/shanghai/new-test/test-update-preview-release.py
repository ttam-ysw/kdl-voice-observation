"""Isolated updater checks; no network, systemd or real account data."""
import argparse
import contextlib
import hashlib
import importlib.util
import json
from pathlib import Path
import shutil
import sqlite3
import tarfile
import tempfile
import types
import unittest
from unittest import mock

SPEC = importlib.util.spec_from_file_location("preview_update", Path(__file__).with_name("update-preview-release.py"))
updater = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(updater)


def write_json(path, value):
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value), encoding="utf-8")


@contextlib.contextmanager
def db(path):
    with contextlib.closing(sqlite3.connect(path)) as connection:
        with connection:
            yield connection


def make_bundle(path, label):
    paths = ["components/api/releases/api/backend.mjs",
             "components/frontend/releases/frontend/public/app.html",
             "components/worker/worker.mjs", "components/legacy/page.html"]
    files = {}
    for name in paths:
        item = path / name
        item.parent.mkdir(parents=True, exist_ok=True)
        item.write_text(label + name, encoding="utf-8")
        files[name] = updater.sha(item)
    components = {name: {"home": "components/" + name, "releaseId": name,
                         "manifestSha256": hashlib.sha256(name.encode()).hexdigest()}
                  for name in ("api", "frontend", "worker", "legacy")}
    components["frontend"]["directory"] = "releases/frontend/public"
    value = {"schema": "kdl.application.release.v1", "releaseId": "fictional-" + label,
             "files": files, "components": components,
             "tuple": {name: component["manifestSha256"] for name, component in components.items()},
             "compatibility": {"coreSourceInputsHash": "a" * 64,
                               "collectionContractSha256": "b" * 64, "taskExecution": "external"}}
    write_json(path / "application-release.json", value)
    return updater.sha(path / "application-release.json")


def make_databases(data):
    data.mkdir(parents=True)
    for name in updater.DATABASES:
        with db(data / name) as database:
            database.execute("CREATE TABLE scores(student TEXT,score INTEGER,audio BLOB)")
            database.execute("INSERT INTO scores VALUES(?,?,?)", ("fictional", 7, b"original-audio"))
            if name == "online-classrooms.sqlite":
                database.execute("CREATE TABLE online_state(id INTEGER PRIMARY KEY, data TEXT)")
                database.execute("INSERT INTO online_state VALUES(1,?)", (json.dumps({"classes": []}),))
            if name == "online-interviews.sqlite":
                database.execute("CREATE TABLE interviews(id TEXT,class_id TEXT,author_id TEXT,data TEXT)")
    write_json(data / "initialization.private.json", {"completed": True, "accounts": {"admin": "fictional-id"}})
    write_json(data / "team-members.json", {"members": ["fictional-id"]})
    write_json(data / "runtime-status.private.json", {"fictional": True})


class UpdaterTests(unittest.TestCase):
    def setUp(self):
        parent = Path(__file__).resolve().parent / ".test-state"
        parent.mkdir(exist_ok=True)
        self.temporary = tempfile.TemporaryDirectory(prefix="kdl-preview-updater-check-", dir=parent)
        self.root = Path(self.temporary.name).resolve()
        def cleanup():
            # Check the exact boundary before Python's recursive temp cleanup.
            self.assertEqual(self.root.parent, parent.resolve())
            self.temporary.cleanup()
        self.addCleanup(cleanup)

    def test_tar_rejects_traversal_links_duplicates_and_special_files(self):
        for name in ("../bundle/x", "/bundle/x", "bundle/../../etc/x", "bundle\\x"):
            with self.subTest(name=name), self.assertRaises(RuntimeError):
                updater.validate_members([tarfile.TarInfo(name)])
        link = tarfile.TarInfo("bundle/link")
        link.type = tarfile.SYMTYPE
        with self.assertRaises(RuntimeError):
            updater.validate_members([link])
        hard_link = tarfile.TarInfo("bundle/hard")
        hard_link.type = tarfile.LNKTYPE
        with self.assertRaises(RuntimeError):
            updater.validate_members([hard_link])
        with self.assertRaises(RuntimeError):
            updater.validate_members([tarfile.TarInfo("bundle/x"), tarfile.TarInfo("bundle/x")])

    def test_dynamic_manifest_hashes_all_files_and_rejects_extra(self):
        bundle = self.root / "bundle"
        expected = make_bundle(bundle, "new")
        self.assertEqual(len(updater.verify_bundle(bundle, expected)["files"]), 4)
        (bundle / "unlisted.txt").write_text("unexpected")
        with self.assertRaisesRegex(RuntimeError, "UNLISTED"):
            updater.verify_bundle(bundle, expected)

    def test_frozen_tamper_and_backend_change_are_rejected(self):
        bundle = self.root / "bundle"
        expected = make_bundle(bundle, "new")
        manifest = updater.verify_bundle(bundle, expected)
        (bundle / next(iter(manifest["files"]))).write_text("modified")
        with self.assertRaisesRegex(RuntimeError, "HASH_MISMATCH"):
            updater.verify_bundle(bundle, expected)
        changed = json.loads(json.dumps(manifest))
        changed["compatibility"]["coreSourceInputsHash"] = "c" * 64
        with self.assertRaisesRegex(RuntimeError, "SEPARATE_REVIEW"):
            updater.assert_compatible(manifest, changed)

    def test_unit_rewrite_preserves_every_other_byte(self):
        old, new = Path("/opt/kdl-preview/releases/preview-old"), Path("/opt/kdl-preview/releases/preview-new")
        unit = f"[Service]\nWorkingDirectory={old}\nExecStart=/usr/bin/flock --no-fork /state/lock node {old}/launcher/start-preview.mjs --config=/etc/kdl-preview/config.json\nMemoryMax=512M\nCPUQuota=50%\nIPAddressDeny=any\n"
        rewritten = updater.update_unit(unit, old, new)
        self.assertEqual(rewritten.replace(str(new), str(old)), unit)
        with self.assertRaises(RuntimeError):
            updater.update_unit(unit + "# " + str(old) + "\n", old, new)

    def test_stale_active_capture_is_blocked_and_not_cleared(self):
        data = self.root / "data"
        make_databases(data)
        state = {"classes": [{"id": "fictional-class", "captureLeases": [{"active": True,
                 "captureId": "fictional-capture", "memberId": "fictional-id", "startedAt": "2000-01-01T00:00:00Z"}]}]}
        with db(data / "online-classrooms.sqlite") as database:
            database.execute("UPDATE online_state SET data=?", (json.dumps(state),))
        before = updater.logical_database(data / "online-classrooms.sqlite")
        with self.assertRaises(updater.UpgradeBlocked) as blocked:
            updater.assert_no_capture(data)
        self.assertEqual(blocked.exception.summary["captureLeases"][0]["captureId"], "fictional-capture")
        self.assertEqual(before, updater.logical_database(data / "online-classrooms.sqlite"))

    def test_recording_interview_blocks_without_classroom_lease(self):
        data = self.root / "data"
        make_databases(data)
        with db(data / "online-interviews.sqlite") as database:
            database.execute("INSERT INTO interviews VALUES(?,?,?,?)", ("fictional-interview", "class", "teacher", '{"state":"recording"}'))
        with self.assertRaises(updater.UpgradeBlocked):
            updater.assert_no_capture(data)

    def test_sqlite_backup_preserves_committed_wal_audio_and_all_five_databases(self):
        data = self.root / "data"
        make_databases(data)
        writer = sqlite3.connect(data / "online-classrooms.sqlite")
        self.addCleanup(writer.close)
        writer.execute("PRAGMA journal_mode=WAL")
        writer.execute("INSERT INTO scores VALUES(?,?,?)", ("fictional-wal", 9, b"wal-audio"))
        writer.commit()
        result = updater.sqlite_backups(data, self.root / "sqlite-backup")
        self.assertEqual(len(result), 5)
        with db(self.root / "sqlite-backup/online-classrooms.sqlite") as saved:
            self.assertEqual(saved.execute("SELECT score,audio FROM scores WHERE student='fictional-wal'").fetchone(), (9, b"wal-audio"))

    def fixture(self):
        base, etc, state = self.root / "opt", self.root / "etc", self.root / "state"
        old = base / "releases/preview-old"
        old_manifest = make_bundle(old / "bundle", "old")
        (old / "launcher").mkdir()
        (old / "launcher/start-preview.mjs").write_text("// unchanged fictional launcher\n")
        source = self.root / "candidate"
        new_manifest = make_bundle(source / "bundle", "new")
        shutil.copytree(old / "launcher", source / "launcher")
        etc.mkdir()
        (etc / "tls").mkdir()
        for name in ("seed.private.json", "accounts.private.json", "tls/server.crt", "tls/server.key"):
            (etc / name).write_text("fictional-private-value")
        data = state / "data"
        make_databases(data)
        (state / "instance.lock").write_bytes(b"")
        config = {"schema": "kdl.shanghai-preview.config.v1", "apiRoot": str(old / "bundle/components/api/releases/api"),
                  "frontendStage": str(old / "bundle/components/frontend/releases/frontend/public"),
                  "stateDirectory": str(data), "certificatePath": str(etc / "tls/server.crt"),
                  "keyPath": str(etc / "tls/server.key"), "seedPath": str(etc / "seed.private.json"),
                  "origin": updater.ORIGIN, "port": 8445}
        write_json(etc / "config.json", config)
        unit = self.root / "kdl-preview.service"
        unit.write_text(f"[Service]\nWorkingDirectory={old}\nExecStart=/usr/bin/flock --no-fork /state/lock node {old}/launcher/start-preview.mjs --config=/etc/kdl-preview/config.json\nMemoryMax=512M\n", encoding="utf-8")
        write_json(state / "deployment.private.json", {"schema": "kdl.shanghai-preview.install.v1", "hostname": updater.HOSTNAME,
            "origin": updater.ORIGIN, "releaseDirectory": str(old), "applicationManifestSha256": old_manifest,
            "launcherSha256": updater.sha(old / "launcher/start-preview.mjs"), "changes": [{"path": str(unit)}]})
        trace, active = [], {"value": True}
        def fake_service(name, **kwargs):
            on = active["value"] if name == "kdl-preview.service" else True
            return {"ActiveState": "active" if on else "inactive", "MainPID": "123" if on else "0",
                    "Result": "success", "ExecMainStatus": "0", "NRestarts": "0", "ExecMainStartTimestamp": "fictional"}
        def fake_run(*args, **kwargs):
            trace.append(args)
            if args[:2] == ("systemctl", "stop"):
                active["value"] = False
            elif args[:2] == ("systemctl", "start"):
                active["value"] = True
            return ""
        def extract(archive, target, members):
            shutil.copytree(source, target)
        patches = {"BASE": base, "ETC": etc, "STATE": state, "DATA": data,
                   "CONFIG": etc / "config.json", "DEPLOYMENT": state / "deployment.private.json",
                   "UNIT": unit, "BACKUPS": self.root / "backups", "PROTECTED": (),
                   "PERSISTENT_SECRETS": tuple(etc / name for name in ("seed.private.json", "accounts.private.json", "tls/server.crt", "tls/server.key")),
                   "fcntl": types.SimpleNamespace(LOCK_EX=1, LOCK_NB=2, flock=lambda *args: None),
                   "service": fake_service, "run": fake_run, "inspect_archive": lambda *args: [],
                   "extract_archive": extract, "kernel_limits": lambda pid: {"fictional": "unchanged"},
                   "runtime_status": lambda *args: {}, "probe": lambda *args: None,
                   "wait_healthy": lambda *args: fake_service("kdl-preview.service")}
        args = argparse.Namespace(archive="/tmp/kdl-preview-fictional.tar.gz", sha256="d" * 64, manifest_sha256=new_manifest)
        return types.SimpleNamespace(**locals())

    @contextlib.contextmanager
    def patched(self, fixture):
        with contextlib.ExitStack() as stack:
            for name, value in fixture.patches.items():
                stack.enter_context(mock.patch.object(updater, name, value))
            stack.enter_context(mock.patch.object(updater.os, "geteuid", lambda: 0, create=True))
            stack.enter_context(mock.patch.object(updater.os, "chown", lambda *args: None, create=True))
            stack.enter_context(mock.patch.object(updater.socket, "gethostname", lambda: updater.HOSTNAME))
            stack.enter_context(mock.patch.object(updater.shutil, "disk_usage", lambda path: types.SimpleNamespace(free=100 * 1024**3)))
            yield

    def test_upgrade_preserves_scores_original_credentials_and_external_service_instances(self):
        fixture = self.fixture()
        with self.patched(fixture):
            before = updater.logical_database(fixture.data / "online-classrooms.sqlite")
            result = updater.execute(fixture.args)
            self.assertTrue(result["accountCredentialsPreserved"])
            self.assertEqual(updater.logical_database(fixture.data / "online-classrooms.sqlite"), before)
            self.assertEqual((fixture.etc / "accounts.private.json").read_text(), "fictional-private-value")
            self.assertTrue(all(call[2] == "kdl-preview.service" for call in fixture.trace
                                if call[:2] in (("systemctl", "stop"), ("systemctl", "start"))))

    def test_failed_candidate_resumes_original_code_without_rolling_back_new_score(self):
        fixture = self.fixture()
        old_config = (fixture.etc / "config.json").read_bytes()
        old_unit = fixture.unit.read_bytes()
        def fail_new(config):
            if config["apiRoot"] != fixture.config["apiRoot"]:
                with db(fixture.data / "online-classrooms.sqlite") as database:
                    database.execute("INSERT INTO scores VALUES('fictional-new-score',1,NULL)")
                raise RuntimeError("FICTIONAL_NEW_VERSION_HEALTH_FAILED")
            return fixture.fake_service("kdl-preview.service")
        fixture.patches["wait_healthy"] = fail_new
        with self.patched(fixture), self.assertRaisesRegex(RuntimeError, "HEALTH_FAILED"):
            updater.execute(fixture.args)
        self.assertEqual((fixture.etc / "config.json").read_bytes(), old_config)
        self.assertEqual(fixture.unit.read_bytes(), old_unit)
        with db(fixture.data / "online-classrooms.sqlite") as database:
            self.assertEqual(database.execute("SELECT score FROM scores WHERE student='fictional-new-score'").fetchone(), (1,))

    def test_active_capture_precheck_never_stops_the_running_preview(self):
        fixture = self.fixture()
        state = {"classes": [{"id": "fictional-class", "captureLeases": [
            {"active": True, "captureId": "ongoing", "memberId": "teacher"}]}]}
        with db(fixture.data / "online-classrooms.sqlite") as database:
            database.execute("UPDATE online_state SET data=?", (json.dumps(state),))
        with self.patched(fixture), self.assertRaises(updater.UpgradeBlocked):
            updater.execute(fixture.args)
        self.assertFalse(any(call[:2] == ("systemctl", "stop") for call in fixture.trace))
        self.assertTrue(fixture.active["value"])

    def test_late_capture_after_stop_resumes_old_code_and_keeps_the_lease(self):
        fixture = self.fixture()
        original_run = fixture.fake_run
        stops = {"count": 0}
        def late_capture(*args, **kwargs):
            if args[:2] == ("systemctl", "stop"):
                stops["count"] += 1
                if stops["count"] == 1:
                    state = {"classes": [{"id": "fictional-class", "captureLeases": [
                        {"active": True, "captureId": "late", "memberId": "teacher"}]}]}
                    with db(fixture.data / "online-classrooms.sqlite") as database:
                        database.execute("UPDATE online_state SET data=?", (json.dumps(state),))
            return original_run(*args, **kwargs)
        fixture.patches["run"] = late_capture
        original_config = (fixture.etc / "config.json").read_bytes()
        with self.patched(fixture), self.assertRaises(updater.UpgradeBlocked):
            updater.execute(fixture.args)
        self.assertTrue(fixture.active["value"])
        self.assertEqual((fixture.etc / "config.json").read_bytes(), original_config)
        captures, _ = updater.capture_occupancy(fixture.data)
        self.assertEqual(captures[0]["captureId"], "late")

    def health_clock(self):
        clock = types.SimpleNamespace(now=0.0, probe_calls=0, status_calls=0)
        clock.monotonic = lambda: clock.now
        def sleep(seconds):
            self.assertGreater(seconds, 0)
            clock.now += seconds
        clock.sleep = sleep
        return clock

    def test_cold_start_after_twelve_seconds_succeeds_with_strict_status_checks(self):
        clock = self.health_clock()
        def probe(config, **kwargs):
            clock.probe_calls += 1
            self.assertGreater(kwargs["timeout"], 0)
            if clock.now < 12:
                raise ConnectionRefusedError()
        def status(config, pid):
            self.assertEqual(pid, 123)
            clock.status_calls += 1
        with mock.patch.object(updater.time, "monotonic", clock.monotonic), \
             mock.patch.object(updater.time, "sleep", clock.sleep), \
             mock.patch.object(updater, "service", lambda *args, **kwargs: {"ActiveState":"active","MainPID":"123"}), \
             mock.patch.object(updater, "probe", probe), mock.patch.object(updater, "runtime_status", status):
            result = updater.wait_healthy({"fictional": True})
        self.assertEqual(result["MainPID"], "123")
        self.assertEqual(clock.now, 12)
        self.assertGreater(clock.probe_calls, 20)
        self.assertEqual(clock.status_calls, 1)

    def test_persistent_connection_refusal_times_out_at_monotonic_deadline(self):
        clock = self.health_clock()
        with mock.patch.object(updater.time, "monotonic", clock.monotonic), \
             mock.patch.object(updater.time, "sleep", clock.sleep), \
             mock.patch.object(updater, "service", lambda *args, **kwargs: {"ActiveState":"active","MainPID":"123"}), \
             mock.patch.object(updater, "probe", side_effect=ConnectionRefusedError()), \
             mock.patch.object(updater, "runtime_status") as status:
            with self.assertRaisesRegex(RuntimeError, "PREVIEW_HEALTH_TIMEOUT:ConnectionRefusedError"):
                updater.wait_healthy({"fictional": True}, timeout=90)
        self.assertEqual(clock.now, 90)
        status.assert_not_called()

    def test_status_guard_failure_remains_a_failure_after_patient_wait(self):
        clock = self.health_clock()
        with mock.patch.object(updater.time, "monotonic", clock.monotonic), \
             mock.patch.object(updater.time, "sleep", clock.sleep), \
             mock.patch.object(updater, "service", lambda *args, **kwargs: {"ActiveState":"active","MainPID":"123"}), \
             mock.patch.object(updater, "probe"), \
             mock.patch.object(updater, "runtime_status", side_effect=RuntimeError("PREVIEW_PAID_SERVICES_NOT_DISABLED")):
            with self.assertRaisesRegex(RuntimeError, "PREVIEW_HEALTH_TIMEOUT:PREVIEW_PAID_SERVICES_NOT_DISABLED"):
                updater.wait_healthy({"fictional": True}, timeout=3)
        self.assertEqual(clock.now, 3)

    def test_compensation_timeout_records_the_readable_safe_code(self):
        fixture = self.fixture()
        fixture.patches["wait_healthy"] = mock.Mock(side_effect=RuntimeError("PREVIEW_HEALTH_TIMEOUT:ConnectionRefusedError"))
        with self.patched(fixture), self.assertRaisesRegex(RuntimeError, "PREVIEW_RECOVERY_REQUIRES_OPERATOR:PREVIEW_HEALTH_TIMEOUT:ConnectionRefusedError"):
            updater.execute(fixture.args)
        records = list((self.root / "backups").glob("*/update.private.json"))
        self.assertEqual(len(records), 1)
        record = json.loads(records[0].read_text(encoding="utf-8"))
        self.assertEqual(record["recoveryFailure"], "PREVIEW_HEALTH_TIMEOUT:ConnectionRefusedError")
        self.assertEqual(record["failureCode"], "PREVIEW_HEALTH_TIMEOUT:ConnectionRefusedError")
        self.assertFalse(record["dataRestorationPerformed"])
        self.assertEqual(updater.failure_code(RuntimeError("password=fictional-private-value")), "RuntimeError")


if __name__ == "__main__":
    unittest.main(verbosity=2)
