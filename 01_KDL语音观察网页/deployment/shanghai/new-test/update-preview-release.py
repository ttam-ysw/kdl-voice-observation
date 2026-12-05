#!/usr/bin/env python3
"""Safely update the isolated Shanghai preview without resetting its data.

This deliberately supports only a frontend-compatible release: the complete
application manifest, core-input hash, public-contract hash and unchanged
preview launcher are checked before stopping anything. Never run against an
old production website. Backups stay private on this server.
"""

from __future__ import annotations

import argparse
import contextlib
import datetime as dt
import hashlib
import http.client
import json
import os
from pathlib import Path, PurePosixPath
import re
import shutil
import socket
import sqlite3
import ssl
import struct
import subprocess
import tarfile
import time

try:
    import fcntl
except ImportError:  # Pure helper tests can run on the Windows build machine.
    fcntl = None


HOSTNAME = "iZuf6bdzax57w6b15h655vZ"
DOMAIN = "preview.kdl-observe.cn"
ORIGIN = "https://" + DOMAIN
BASE = Path("/opt/kdl-preview")
ETC = Path("/etc/kdl-preview")
STATE = Path("/var/lib/kdl-preview")
DATA = STATE / "data"
CONFIG = ETC / "config.json"
DEPLOYMENT = STATE / "deployment.private.json"
UNIT = Path("/etc/systemd/system/kdl-preview.service")
BACKUPS = Path("/root/kdl-preview-updates")
NODE = Path("/opt/kdl-observe/tools/node-v24.21.0-linux-x64/bin/node")
DATABASES = ("online-classrooms.sqlite", "shared-materials.sqlite",
             "online-interviews.sqlite", "online-evidence.sqlite", "classroom-guidance.sqlite")
OLD_SERVICES = ("kdl-observe.service", "kdl-fitness.service", "paper-survey.service")
PROTECTED = (
    Path("/etc/nginx/nginx.conf"), Path("/etc/nginx/conf.d/paper-survey-front.conf"),
    Path("/etc/nginx/sites-available/kdl-observe"), Path("/etc/nginx/stream-conf.d/kdl.conf"),
    Path("/etc/nginx/conf.d/kdl-preview-http.conf"),
    Path("/etc/nginx/conf.d/zz-kdl-preview-tls.conf"),
    *(Path("/etc/systemd/system") / name for name in OLD_SERVICES),
)
PERSISTENT_SECRETS = (ETC / "seed.private.json", ETC / "accounts.private.json",
                      ETC / "tls/server.crt", ETC / "tls/server.key")
SHA256 = re.compile(r"^[a-f0-9]{64}$")


class UpgradeBlocked(RuntimeError):
    def __init__(self, captures: list[dict], interviews: list[dict]):
        super().__init__("ACTIVE_RECORDING_UPGRADE_BLOCKED")
        self.summary = {"captureLeases": captures, "recordingInterviews": interviews}


def need(condition: bool, code: str) -> None:
    if not condition:
        raise RuntimeError(code)


def sha(path: Path) -> str:
    with path.open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def no_links(path: Path) -> None:
    need(path.is_absolute(), "ABSOLUTE_PATH_REQUIRED")
    for item in (path, *path.parents):
        need(not item.is_symlink(), "SYMLINK_PATH_REJECTED")


def read_json(path: Path) -> dict:
    no_links(path)
    value = json.loads(path.read_text(encoding="utf-8"))
    need(isinstance(value, dict), "JSON_OBJECT_REQUIRED")
    return value


def run(*args: str, timeout: float = 75) -> str:
    result = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    need(result.returncode == 0, "COMMAND_FAILED:" + Path(args[0]).name)
    return result.stdout.strip()


def metadata(path: Path) -> dict:
    no_links(path)
    item = path.stat()
    need(path.is_file() and item.st_nlink == 1, "REGULAR_SINGLE_LINK_FILE_REQUIRED")
    return {"uid": item.st_uid, "gid": item.st_gid, "mode": item.st_mode & 0o777,
            "sha256": sha(path)}


def atomic(path: Path, content: bytes, info: dict) -> None:
    no_links(path)
    temporary = path.with_name(path.name + ".preview-update-next")
    need(not temporary.exists() and not temporary.is_symlink(), "ATOMIC_TEMP_ALREADY_EXISTS")
    with temporary.open("xb") as output:
        output.write(content)
        output.flush()
        os.fsync(output.fileno())
    os.chown(temporary, info["uid"], info["gid"])
    temporary.chmod(info["mode"])
    os.replace(temporary, path)


def private_json(path: Path, value: dict) -> None:
    atomic(path, (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode(),
           {"uid": 0, "gid": 0, "mode": 0o600})


def service(name: str, *, timeout: float = 10) -> dict[str, str]:
    output = run("systemctl", "show", name, "-p", "ActiveState", "-p", "SubState",
                 "-p", "MainPID", "-p", "ExecMainStartTimestamp", "-p", "NRestarts",
                 "-p", "Result", "-p", "ExecMainStatus", timeout=timeout)
    return dict(line.split("=", 1) for line in output.splitlines() if "=" in line)


def protected_snapshot() -> dict:
    return {"files": {str(path): sha(path) if path.is_file() else None for path in PROTECTED},
            "services": {name: service(name) for name in OLD_SERVICES}}


def assert_protected(before: dict) -> None:
    after = protected_snapshot()
    need(after["files"] == before["files"], "OLD_WEBSITE_OR_NGINX_CONFIGURATION_CHANGED")
    for name, old in before["services"].items():
        current = after["services"][name]
        need(current["ActiveState"] == "active" and all(current.get(field) == old.get(field)
             for field in ("MainPID", "ExecMainStartTimestamp", "NRestarts")),
             "OLD_WEBSITE_INSTANCE_CHANGED:" + name)


def component_path(bundle: Path, component: dict, key: str) -> Path:
    relative = component["home"] + "/" + (
        "releases/" + component["releaseId"] if key == "api" else component["directory"])
    need(safe_relative(relative), "UNSAFE_COMPONENT_PATH")
    path = bundle.joinpath(*PurePosixPath(relative).parts)
    no_links(path)
    need(path.is_dir(), "COMPONENT_DIRECTORY_MISSING")
    return path


def safe_relative(name: str) -> bool:
    if not isinstance(name, str) or not name or "\\" in name or "\0" in name:
        return False
    path = PurePosixPath(name)
    return (not path.is_absolute() and ".." not in path.parts
            and path.as_posix() == name.rstrip("/"))


def inspect_archive(archive: Path, expected: str) -> list[tarfile.TarInfo]:
    no_links(archive)
    need(archive.parent in (Path("/root"), Path("/tmp"))
         and re.fullmatch(r"kdl-preview-[A-Za-z0-9_.-]+\.tar(?:\.gz)?", archive.name) is not None,
         "ARCHIVE_PATH_REJECTED")
    need(SHA256.fullmatch(expected) is not None and archive.is_file() and sha(archive) == expected,
         "ARCHIVE_SHA256_MISMATCH")
    with tarfile.open(archive, "r:*") as source:
        members = source.getmembers()
    validate_members(members)
    return members


def validate_members(members: list[tarfile.TarInfo]) -> None:
    need(1 <= len(members) <= 10000, "ARCHIVE_FILE_COUNT_LIMIT")
    seen: set[str] = set()
    size = 0
    for item in members:
        need(safe_relative(item.name) and PurePosixPath(item.name).parts[0] in ("bundle", "launcher"),
             "UNSAFE_ARCHIVE_PATH")
        need(item.isfile() or item.isdir(), "ARCHIVE_LINK_OR_SPECIAL_FILE_REJECTED")
        name = PurePosixPath(item.name).as_posix()
        need(name not in seen, "DUPLICATE_ARCHIVE_MEMBER")
        seen.add(name)
        size += item.size
    need(size <= 512 * 1024 * 1024, "ARCHIVE_SIZE_LIMIT")


def extract_archive(archive: Path, target: Path, members: list[tarfile.TarInfo]) -> None:
    no_links(target)
    need(not target.exists(), "NEW_RELEASE_DIRECTORY_ALREADY_EXISTS")
    target.mkdir(mode=0o755)
    with tarfile.open(archive, "r:*") as source:
        for member in members:
            destination = target.joinpath(*PurePosixPath(member.name).parts)
            no_links(destination)
            if member.isdir():
                destination.mkdir(mode=0o755, parents=True, exist_ok=True)
            else:
                destination.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
                reader = source.extractfile(member)
                need(reader is not None, "ARCHIVE_MEMBER_UNREADABLE")
                with reader, destination.open("xb") as output:
                    shutil.copyfileobj(reader, output)
                destination.chmod(0o644)
    target.chmod(0o755)
    for path in target.rglob("*"):
        if path.is_dir():
            path.chmod(0o755)


def verify_bundle(bundle: Path, expected: str) -> dict:
    path = bundle / "application-release.json"
    need(SHA256.fullmatch(expected) is not None and sha(path) == expected,
         "APPLICATION_MANIFEST_SHA256_MISMATCH")
    manifest = read_json(path)
    need(manifest.get("schema") == "kdl.application.release.v1", "APPLICATION_SCHEMA_MISMATCH")
    files = manifest.get("files")
    # The manifest is authenticated by its external SHA. Future releases may
    # contain a different number of files; every listed byte must still match.
    need(isinstance(files, dict) and 0 < len(files) <= 9500, "MANIFEST_FILE_COUNT_INVALID")
    for name, expected_sha in files.items():
        need(safe_relative(name) and isinstance(expected_sha, str)
             and SHA256.fullmatch(expected_sha) is not None, "MANIFEST_PATH_OR_HASH_INVALID")
        item = bundle.joinpath(*PurePosixPath(name).parts)
        no_links(item)
        need(item.is_file() and item.stat().st_nlink == 1 and sha(item) == expected_sha,
             "FROZEN_FILE_HASH_MISMATCH")
    actual = {item.relative_to(bundle).as_posix() for item in bundle.rglob("*") if item.is_file()}
    need(actual == set(files) | {"application-release.json"}, "UNLISTED_OR_MISSING_BUNDLE_FILE")
    for name in ("api", "worker", "frontend", "legacy"):
        need(manifest["tuple"][name] == manifest["components"][name]["manifestSha256"],
             "COMPONENT_TUPLE_MISMATCH")
    return manifest


def assert_compatible(old: dict, new: dict) -> None:
    for name in ("collectionContractSha256", "coreSourceInputsHash", "taskExecution"):
        value = old.get("compatibility", {}).get(name)
        need(value is not None and new.get("compatibility", {}).get(name) == value,
             "BACKEND_OR_CONTRACT_CHANGE_REQUIRES_SEPARATE_REVIEW:" + name)


def update_unit(content: str, old_release: Path, new_release: Path) -> str:
    old = str(old_release)
    new = str(new_release)
    lines = content.splitlines(keepends=True)
    working = [index for index, line in enumerate(lines) if line.startswith("WorkingDirectory=")]
    starts = [index for index, line in enumerate(lines) if line.startswith("ExecStart=")]
    need(len(working) == len(starts) == 1, "UNIT_ENTRYPOINTS_INVALID")
    wi, si = working[0], starts[0]
    need(lines[wi].rstrip("\r\n") == "WorkingDirectory=" + old,
         "UNIT_WORKING_DIRECTORY_MISMATCH")
    token = old + "/launcher/start-preview.mjs"
    need(lines[si].count(token) == 1 and lines[si].count(old) == 1
         and "--no-fork" in lines[si] and "--config=/etc/kdl-preview/config.json" in lines[si],
         "UNIT_STARTER_PATH_OR_SINGLE_INSTANCE_MISMATCH")
    need(content.count(old) == 2, "UNEXPECTED_OLD_RELEASE_UNIT_REFERENCE")
    lines[wi] = lines[wi].replace(old, new)
    lines[si] = lines[si].replace(token, new + "/launcher/start-preview.mjs")
    updated = "".join(lines)
    need(updated.replace(new, old) == content, "UNIT_TEMPLATE_BYTES_CHANGED")
    return updated


@contextlib.contextmanager
def readonly_database(path: Path):
    no_links(path)
    need(path.is_file(), "EXPECTED_DATABASE_MISSING:" + path.name)
    connection = sqlite3.connect(path.as_uri() + "?mode=ro", uri=True, timeout=5)
    try:
        connection.execute("PRAGMA query_only=ON")
        yield connection
    finally:
        connection.close()


def capture_occupancy(data: Path) -> tuple[list[dict], list[dict]]:
    with readonly_database(data / "online-classrooms.sqlite") as database:
        row = database.execute("SELECT data FROM online_state WHERE id=1").fetchone()
        need(row is not None, "ONLINE_STATE_MISSING")
        state = json.loads(row[0])
    need(isinstance(state, dict) and isinstance(state.get("classes"), list), "ONLINE_STATE_INVALID")
    captures: list[dict] = []
    for classroom in state["classes"]:
        need(isinstance(classroom, dict) and isinstance(classroom.get("captureLeases"), list),
             "CAPTURE_LEASES_INVALID")
        for lease in classroom["captureLeases"]:
            need(isinstance(lease, dict) and isinstance(lease.get("active"), bool), "CAPTURE_LEASE_INVALID")
            if lease["active"]:
                captures.append({"classId": classroom.get("id"), **{name: lease.get(name)
                    for name in ("captureId", "memberId", "deviceId", "startedAt")}})
    interviews: list[dict] = []
    with readonly_database(data / "online-interviews.sqlite") as database:
        for identity, class_id, author_id, raw in database.execute("SELECT id,class_id,author_id,data FROM interviews"):
            item = json.loads(raw)
            need(isinstance(item, dict) and isinstance(item.get("state"), str), "INTERVIEW_STATE_INVALID")
            if item["state"] == "recording":
                interviews.append({"interviewId": identity, "classId": class_id, "authorId": author_id})
    return captures, interviews


def assert_no_capture(data: Path) -> None:
    captures, interviews = capture_occupancy(data)
    if captures or interviews:
        raise UpgradeBlocked(captures, interviews)


def encode_row(row: tuple) -> bytes:
    result = bytearray()
    for value in row:
        if value is None:
            tag, encoded = b"n", b""
        elif isinstance(value, bytes):
            tag, encoded = b"b", value
        elif isinstance(value, str):
            tag, encoded = b"s", value.encode("utf-8")
        elif isinstance(value, int):
            tag, encoded = b"i", str(value).encode("ascii")
        elif isinstance(value, float):
            tag, encoded = b"f", struct.pack("!d", value)
        else:
            raise RuntimeError("UNSUPPORTED_SQLITE_VALUE")
        result.extend(tag + len(encoded).to_bytes(8, "big") + encoded)
    return bytes(result)


def logical_database(path: Path) -> dict:
    with readonly_database(path) as database:
        database.execute("BEGIN")
        schema = database.execute("SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name").fetchall()
        schema_sha = hashlib.sha256(b"".join(encode_row(tuple(row)) for row in schema)).hexdigest()
        tables = [row[1] for row in schema if row[0] == "table"]
        table_values = {}
        for name in tables:
            escaped = '"' + name.replace('"', '""') + '"'
            # Sorting row hashes makes a logical fingerprint independent of
            # page layout/checkpointing while retaining duplicates and types.
            rows = sorted(hashlib.sha256(encode_row(tuple(row))).digest()
                          for row in database.execute("SELECT * FROM " + escaped))
            table_values[name] = {"rows": len(rows),
                "sha256": hashlib.sha256(b"".join(rows)).hexdigest()}
        return {"schemaSha256": schema_sha, "tables": table_values,
                "userVersion": database.execute("PRAGMA user_version").fetchone()[0]}


def sqlite_backups(data: Path, target: Path) -> dict:
    target.mkdir(mode=0o700)
    result = {}
    for name in DATABASES:
        destination = target / name
        need(not destination.exists(), "SQLITE_BACKUP_ALREADY_EXISTS")
        with readonly_database(data / name) as source:
            with contextlib.closing(sqlite3.connect(destination)) as output:
                source.backup(output)
                need(output.execute("PRAGMA quick_check").fetchall() == [("ok",)],
                     "SQLITE_BACKUP_INTEGRITY_FAILED")
        destination.chmod(0o600)
        result[name] = logical_database(destination)
        need(result[name] == logical_database(data / name), "SQLITE_BACKUP_LOGICAL_MISMATCH")
    return result


def tree_files(root: Path) -> dict[str, str]:
    no_links(root)
    result = {}
    for path in root.rglob("*"):
        no_links(path)
        if path.is_file():
            need(path.stat().st_nlink == 1, "STATE_HARD_LINK_REJECTED")
            result[path.relative_to(root).as_posix()] = sha(path)
        else:
            need(path.is_dir(), "STATE_SPECIAL_FILE_REJECTED")
    return result


def kernel_limits(pid: int) -> dict[str, str]:
    need(pid > 0, "PREVIEW_MAIN_PID_REQUIRED")
    lines = Path(f"/proc/{pid}/cgroup").read_text().splitlines()
    unified = [line[3:] for line in lines if line.startswith("0::")]
    need(len(unified) == 1 and unified[0] == "/system.slice/kdl-preview.service", "PREVIEW_CGROUP_MISMATCH")
    cgroup = Path("/sys/fs/cgroup") / unified[0].lstrip("/")
    values = {name: (cgroup / name).read_text().strip()
              for name in ("memory.high", "memory.max", "memory.swap.max", "cpu.max", "pids.max")}
    need(values["memory.high"] == str(320 * 1024**2)
         and values["memory.max"] == str(512 * 1024**2)
         and values["memory.swap.max"] == "0" and values["pids.max"] == "64", "PREVIEW_MEMORY_TASK_LIMIT_MISMATCH")
    quota, period = values["cpu.max"].split()
    need(quota != "max" and int(quota) * 2 == int(period), "PREVIEW_CPU_QUOTA_MISMATCH")
    return values


def runtime_status(config: dict, pid: int) -> dict:
    value = read_json(Path(config["stateDirectory"]) / "runtime-status.private.json")
    need(value.get("schema") == "kdl.shanghai-preview.status.v1" and value.get("pid") == pid
         and value.get("running") is True and value.get("origin") == ORIGIN,
         "PREVIEW_RUNTIME_STATUS_NOT_CURRENT")
    need(value.get("paidServicesEnabled") is False and value.get("configuredRealProviders") == 0
         and value.get("providerGuardInvocations") == 0
         and value.get("worker", {}).get("started") is False
         and value.get("worker", {}).get("executionRole") == "enqueue-only"
         and value.get("asr", {}).get("enabled") is False
         and value.get("analysis", {}).get("enabled") is False
         and value.get("voiceprintCloud", {}).get("enabled") is False,
         "PREVIEW_PAID_SERVICES_NOT_DISABLED")
    return value


def probe(config: dict, *, timeout: float = 16) -> None:
    deadline = time.monotonic() + timeout
    def remaining() -> float:
        value = deadline - time.monotonic()
        if value <= 0:
            raise TimeoutError("PREVIEW_PROBE_DEADLINE_EXCEEDED")
        return min(8.0, value)
    context = ssl.create_default_context(cafile=config["certificatePath"])
    for path in ("/healthz", "/app/"):
        raw = socket.create_connection(("127.0.0.1", config["port"]), timeout=remaining())
        connection = None
        try:
            raw.settimeout(remaining())
            wrapped = context.wrap_socket(raw, server_hostname=DOMAIN)
            wrapped.settimeout(remaining())
            connection = http.client.HTTPConnection(DOMAIN, timeout=remaining())
            connection.sock = wrapped
            connection.request("GET", path, headers={"Host": DOMAIN, "Connection": "close"})
            wrapped.settimeout(remaining())
            response = connection.getresponse()
            wrapped.settimeout(remaining())
            body = response.read(2 * 1024 * 1024)
            need(response.status == 200, "STRICT_HTTPS_PREVIEW_PROBE_FAILED")
            if path == "/healthz":
                need(json.loads(body).get("ok") is True, "PREVIEW_HEALTH_RESPONSE_INVALID")
            else:
                need(b"<html" in body.lower(), "PREVIEW_APPLICATION_RESPONSE_INVALID")
        finally:
            if connection is not None:
                connection.close()
            else:
                raw.close()


def failure_code(error: Exception) -> str:
    # Preserve our readable codes without copying arbitrary exception messages,
    # certificate details, file contents, request bodies or private values.
    if isinstance(error, RuntimeError) and re.fullmatch(r"[A-Z][A-Z0-9_]*(?::[A-Za-z0-9_.-]+)*", str(error)):
        return str(error)
    return type(error).__name__


def wait_healthy(config: dict, *, timeout: float = 90, interval: float = 0.5) -> dict:
    need(timeout > 0 and interval > 0, "POSITIVE_HEALTH_DEADLINE_REQUIRED")
    deadline = time.monotonic() + timeout
    last = "PREVIEW_DID_NOT_START"
    while time.monotonic() < deadline:
        try:
            current = service("kdl-preview.service", timeout=min(5.0, deadline - time.monotonic()))
            if current.get("ActiveState") == "active" and int(current.get("MainPID", "0")) > 0:
                pid = int(current["MainPID"])
                remaining = deadline - time.monotonic()
                if remaining <= 0:
                    break
                probe(config, timeout=min(16.0, remaining))
                runtime_status(config, pid)
                if time.monotonic() >= deadline:
                    break
                return current
            last = "PREVIEW_NOT_ACTIVE"
        except (RuntimeError, OSError, ValueError, http.client.HTTPException, subprocess.TimeoutExpired) as error:
            last = failure_code(error)
        remaining = deadline - time.monotonic()
        if remaining <= 0:
            break
        time.sleep(min(interval, remaining))
    raise RuntimeError("PREVIEW_HEALTH_TIMEOUT:" + last)


def validate_current(config: dict, record: dict, release: Path) -> None:
    expected_fields = {"schema", "apiRoot", "frontendStage", "stateDirectory", "certificatePath",
                       "keyPath", "seedPath", "origin", "port"}
    need(set(config) == expected_fields and config["schema"] == "kdl.shanghai-preview.config.v1"
         and config["stateDirectory"] == str(DATA) and config["origin"] == ORIGIN and config["port"] == 8445
         and config["certificatePath"] == str(ETC / "tls/server.crt")
         and config["keyPath"] == str(ETC / "tls/server.key")
         and config["seedPath"] == str(ETC / "seed.private.json"), "CURRENT_PREVIEW_CONFIG_MISMATCH")
    need(record.get("schema") == "kdl.shanghai-preview.install.v1"
         and record.get("hostname") == HOSTNAME and record.get("origin") == ORIGIN,
         "PREVIEW_DEPLOYMENT_RECORD_MISMATCH")
    need(release.parent == BASE / "releases" and release.name.startswith("preview-"), "CURRENT_RELEASE_PATH_INVALID")
    no_links(release)


def execute(args: argparse.Namespace, *, compatibility_check=assert_compatible) -> dict:
    need(os.geteuid() == 0 and socket.gethostname() == HOSTNAME and fcntl is not None,
         "PINNED_SHANGHAI_ROOT_REQUIRED")
    config = read_json(CONFIG)
    record = read_json(DEPLOYMENT)
    old_release = Path(record["releaseDirectory"])
    validate_current(config, record, old_release)
    old_manifest = verify_bundle(old_release / "bundle", record["applicationManifestSha256"])
    need(config["apiRoot"] == str(component_path(old_release / "bundle", old_manifest["components"]["api"], "api"))
         and config["frontendStage"] == str(component_path(old_release / "bundle", old_manifest["components"]["frontend"], "frontend")),
         "CURRENT_COMPONENT_PATH_MISMATCH")
    old_launcher = old_release / "launcher/start-preview.mjs"
    launcher_sha = sha(old_launcher)
    need(launcher_sha == record["launcherSha256"], "CURRENT_STARTER_SHA256_MISMATCH")
    original = protected_snapshot()
    need(all(item["ActiveState"] == "active" for item in original["services"].values()), "OLD_WEBSITES_NOT_ACTIVE")
    old_service = service("kdl-preview.service")
    need(old_service.get("ActiveState") == "active" and int(old_service.get("MainPID", "0")) > 0,
         "CURRENT_PREVIEW_NOT_ACTIVE")
    before_limits = kernel_limits(int(old_service["MainPID"]))
    runtime_status(config, int(old_service["MainPID"]))
    # Prove the strict local TLS/Host probe works against the existing service
    # before any stop; trust/configuration problems must fail without downtime.
    probe(config)
    # Stage, authenticate and syntax-check the complete release before a stop.
    archive = Path(args.archive)
    members = inspect_archive(archive, args.sha256)
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    new_release = BASE / "releases" / ("preview-update-" + stamp + "-" + args.sha256[:12])
    extract_archive(archive, new_release, members)
    new_manifest = verify_bundle(new_release / "bundle", args.manifest_sha256)
    compatibility_check(old_manifest, new_manifest)
    need(sha(new_release / "launcher/start-preview.mjs") == launcher_sha,
         "PREVIEW_STARTER_CHANGE_REQUIRES_SEPARATE_REVIEW")
    run(str(NODE), "--check", str(new_release / "launcher/start-preview.mjs"))
    old_unit = UNIT.read_bytes()
    new_unit = update_unit(old_unit.decode(), old_release, new_release).encode()
    new_config = {**config,
        "apiRoot": str(component_path(new_release / "bundle", new_manifest["components"]["api"], "api")),
        "frontendStage": str(component_path(new_release / "bundle", new_manifest["components"]["frontend"], "frontend"))}
    assert_no_capture(DATA)
    secret_hashes = {str(path): sha(path) for path in PERSISTENT_SECRETS}
    source_size = sum(path.stat().st_size for path in DATA.rglob("*") if path.is_file())
    need(shutil.disk_usage("/root").free > 1024**3 + 3 * source_size, "INSUFFICIENT_BACKUP_DISK_HEADROOM")
    backup_parent = BACKUPS
    no_links(backup_parent)
    backup_parent.mkdir(mode=0o700, exist_ok=True)
    backup_parent.chmod(0o700)
    backup = backup_parent / stamp
    backup.mkdir(mode=0o700)
    info = {str(path): metadata(path) for path in (CONFIG, UNIT, DEPLOYMENT)}
    old_config_bytes, old_record_bytes = CONFIG.read_bytes(), DEPLOYMENT.read_bytes()
    for path in (CONFIG, UNIT, DEPLOYMENT, *PERSISTENT_SECRETS):
        shutil.copy2(path, backup / path.name)
        (backup / path.name).chmod(0o600)
    update = {"schema": "kdl.shanghai-preview.update.v1", "startedAt": stamp,
        "status": "VERIFIED_BEFORE_STOP", "oldRelease": str(old_release), "newRelease": str(new_release),
        "archiveSha256": args.sha256, "applicationManifestSha256": args.manifest_sha256,
        "frozenFileCount": len(new_manifest["files"]), "backupDirectory": str(backup),
        "originalWebsites": original, "unchangedSecretsSha256": secret_hashes, "fileMetadata": info,
        "kernelLimitsBefore": before_limits, "dataRestorationPerformed": False}
    journal = backup / "update.private.json"
    private_json(journal, update)
    stopped = False
    lock = None
    switched = False
    try:
        # Re-check immediately before stopping to minimize the admission race.
        assert_no_capture(DATA)
        stopped = True
        run("systemctl", "stop", "kdl-preview.service", timeout=90)
        stopped_state = service("kdl-preview.service")
        need(stopped_state.get("MainPID") == "0" and stopped_state.get("ActiveState") == "inactive"
             and stopped_state.get("Result") == "success" and stopped_state.get("ExecMainStatus") == "0",
             "PREVIEW_NOT_GRACEFULLY_STOPPED")
        lock_path = STATE / "instance.lock"
        no_links(lock_path)
        lock = lock_path.open("r+b")
        fcntl.flock(lock.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
        # Late packets may have acquired a lease after the first read. Never
        # clear it or declare it expired: abort and resume the original server.
        assert_no_capture(DATA)
        raw_files = tree_files(DATA)
        shutil.copytree(DATA, backup / "data-original")
        need(tree_files(backup / "data-original") == raw_files, "RAW_STATE_BACKUP_HASH_MISMATCH")
        baseline = sqlite_backups(DATA, backup / "sqlite-consistent")
        stable_json = {name: value for name, value in raw_files.items()
                       if not name.endswith((".sqlite", ".sqlite-wal", ".sqlite-shm", ".sqlite-journal"))
                       and name != "runtime-status.private.json"}
        update.update({"status": "STOPPED_BACKED_UP", "rawStateFilesSha256": raw_files,
                       "logicalDatabasesBefore": baseline, "stableStateFilesSha256": stable_json})
        private_json(journal, update)
        need({str(path): sha(path) for path in PERSISTENT_SECRETS} == secret_hashes,
             "ACCOUNT_OR_CERTIFICATE_CHANGED_DURING_UPDATE")
        assert_protected(original)
        # Preserve the original config schema and all non-version values.
        atomic(CONFIG, (json.dumps(new_config, indent=2, ensure_ascii=False) + "\n").encode(), info[str(CONFIG)])
        switched = True
        atomic(UNIT, new_unit, info[str(UNIT)])
        run("systemd-analyze", "verify", str(UNIT))
        run("systemctl", "daemon-reload")
        lock.close()
        lock = None
        run("systemctl", "start", "kdl-preview.service", timeout=90)
        running = wait_healthy(new_config)
        after_limits = kernel_limits(int(running["MainPID"]))
        need(after_limits == before_limits, "KERNEL_RESOURCE_LIMITS_CHANGED")
        after_databases = {name: logical_database(DATA / name) for name in DATABASES}
        need(after_databases == baseline, "PREVIEW_DATABASE_CONTENT_CHANGED_DURING_RESTART")
        current_files = tree_files(DATA)
        need(all(current_files.get(name) == value for name, value in stable_json.items()),
             "INITIALIZATION_OR_MEMBER_JOURNAL_CHANGED")
        need({str(path): sha(path) for path in PERSISTENT_SECRETS} == secret_hashes,
             "ACCOUNT_PASSWORD_OR_CERTIFICATE_CHANGED")
        assert_protected(original)
        updated_record = {**record, "status": "RUNNING_AWAITING_EXTERNAL_VERIFICATION",
            "releaseDirectory": str(new_release), "archiveSha256": args.sha256,
            "applicationManifestSha256": args.manifest_sha256,
            "applicationReleaseId": new_manifest["releaseId"], "frozenFileCount": len(new_manifest["files"]),
            "launcherSha256": launcher_sha,
            "updates": [*record.get("updates", []), {"at": stamp, "oldRelease": str(old_release),
                         "newRelease": str(new_release), "backupDirectory": str(backup)}]}
        updated_record["changes"] = [{**item, "installedSha256": sha(UNIT)} if item.get("path") == str(UNIT)
                                    else item for item in record["changes"]]
        atomic(DEPLOYMENT, (json.dumps(updated_record, indent=2, ensure_ascii=False) + "\n").encode(), info[str(DEPLOYMENT)])
        update.update({"status": "UPDATED_LOCAL_HEALTH_VERIFIED", "kernelLimitsAfter": after_limits,
                       "logicalDataPreserved": True, "originalWebsitesPreserved": True,
                       "paidServicesEnabled": False})
        private_json(journal, update)
        return {"ok": True, "status": update["status"], "origin": ORIGIN,
                "oldRelease": str(old_release), "newRelease": str(new_release),
                "frozenFilesVerified": len(new_manifest["files"]), "backupDirectory": str(backup),
                "databasesPreserved": len(DATABASES), "accountCredentialsPreserved": True,
                "kernelLimitsPreserved": True, "originalWebsitesPreserved": True,
                "paidServicesEnabled": False, "externalBrowserVerificationPending": True}
    except Exception as error:
        if lock is not None:
            lock.close()
            lock = None
        recovery_error = None
        if stopped:
            try:
                # Code/config rollback only. Do not roll the database back: a
                # user may have submitted a score after the new process started.
                run("systemctl", "stop", "kdl-preview.service", timeout=90)
                if switched:
                    atomic(CONFIG, old_config_bytes, info[str(CONFIG)])
                    atomic(UNIT, old_unit, info[str(UNIT)])
                    atomic(DEPLOYMENT, old_record_bytes, info[str(DEPLOYMENT)])
                    run("systemctl", "daemon-reload")
                run("systemctl", "start", "kdl-preview.service", timeout=90)
                wait_healthy(config)
                assert_protected(original)
            except Exception as compensation_error:
                recovery_error = failure_code(compensation_error)
        update.update({"status": "ORIGINAL_CODE_RESUMED_DATA_PRESERVED" if stopped else "FAILED_BEFORE_STOP",
                       "failureCode": failure_code(error),
                       "originalDataDirectoryPreserved": True, "dataRestorationPerformed": False})
        if recovery_error:
            update.update({"status": "RECOVERY_REQUIRES_OPERATOR", "recoveryFailure": recovery_error})
        private_json(journal, update)
        if recovery_error:
            raise RuntimeError("PREVIEW_RECOVERY_REQUIRES_OPERATOR:" + recovery_error) from error
        raise


def main() -> None:
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", required=True)
    parser.add_argument("--sha256", required=True)
    parser.add_argument("--manifest-sha256", required=True)
    result = execute(parser.parse_args())
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except UpgradeBlocked as error:
        print(json.dumps({"ok": False, "error": str(error), "occupancy": error.summary}, ensure_ascii=False))
        raise SystemExit(2)
    except Exception as error:
        message = str(error) if isinstance(error, RuntimeError) else type(error).__name__
        print(json.dumps({"ok": False, "error": message}, ensure_ascii=False))
        raise SystemExit(1)
