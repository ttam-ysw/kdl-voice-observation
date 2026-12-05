#!/usr/bin/env python3
"""Install only the isolated Shanghai preview; never replace a production site.

Run as root on the pinned Shanghai host. ``prepare`` verifies a separately
uploaded immutable archive and installs an inactive service plus ACME vhost.
After DNS and the separate public certificate are ready, ``enable-tls`` adds
the preview HTTPS vhost and starts only kdl-preview.service. Secrets and the
configuration backup remain on the server; stdout contains no credentials.
"""

from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import json
import os
from pathlib import Path, PurePosixPath
import pwd
import re
import secrets
import shutil
import socket
import subprocess
import tarfile
import time


HOSTNAME = "iZuf6bdzax57w6b15h655vZ"
DOMAIN = "preview.kdl-observe.cn"
ORIGIN = "https://" + DOMAIN
BASE = Path("/opt/kdl-preview")
ETC = Path("/etc/kdl-preview")
STATE = Path("/var/lib/kdl-preview")
DATA = STATE / "data"
DEPLOYMENT = STATE / "deployment.private.json"
UNIT = Path("/etc/systemd/system/kdl-preview.service")
HTTP_CONF = Path("/etc/nginx/conf.d/kdl-preview-http.conf")
# Load after paper-survey-front.conf so the existing 8444 default is retained.
TLS_CONF = Path("/etc/nginx/conf.d/zz-kdl-preview-tls.conf")
CERT = ETC / "tls/server.crt"
KEY = ETC / "tls/server.key"
NODE = Path("/opt/kdl-observe/tools/node-v24.21.0-linux-x64/bin/node")
PUBLIC_CERT = Path("/etc/letsencrypt/live") / DOMAIN / "fullchain.pem"
PUBLIC_KEY = PUBLIC_CERT.with_name("privkey.pem")
ORIGINAL_UNITS = ("kdl-observe.service", "kdl-fitness.service", "paper-survey.service")
PROTECTED_PATHS = (
    Path("/etc/nginx/nginx.conf"),
    Path("/etc/nginx/conf.d/paper-survey-front.conf"),
    Path("/etc/nginx/sites-available/kdl-observe"),
    Path("/etc/nginx/stream-conf.d/kdl.conf"),
    *(Path("/etc/systemd/system") / name for name in ORIGINAL_UNITS),
)
SHA256 = re.compile(r"^[a-f0-9]{64}$")


def require(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def digest(path: Path) -> str:
    with path.open("rb") as stream:
        result = hashlib.file_digest(stream, "sha256")
    return result.hexdigest()


def command(*args: str, timeout: int = 60) -> str:
    result = subprocess.run(args, capture_output=True, text=True, timeout=timeout)
    # Never echo captured unit/config/openssl output, which may be private.
    require(result.returncode == 0, f"COMMAND_FAILED:{Path(args[0]).name}:{result.returncode}")
    return result.stdout.strip()


def no_symlinks(path: Path) -> None:
    require(path.is_absolute(), "ABSOLUTE_PATH_REQUIRED")
    for candidate in [path, *path.parents]:
        require(not candidate.is_symlink(), "SYMLINK_PATH_REJECTED")


def create_directory(path: Path, mode: int, uid: int = 0, gid: int = 0) -> None:
    no_symlinks(path)
    path.mkdir(parents=True, exist_ok=True)
    require(path.is_dir(), "DIRECTORY_REQUIRED")
    os.chown(path, uid, gid)
    path.chmod(mode)


def write_file(path: Path, content: bytes, mode: int, uid: int = 0, gid: int = 0,
               *, replace: bool = False) -> None:
    no_symlinks(path)
    require(replace or not path.exists(), "REFUSING_EXISTING_FILE:" + str(path))
    temporary = path.with_name(path.name + ".preview-next")
    require(not temporary.exists() and not temporary.is_symlink(), "TEMPORARY_FILE_EXISTS")
    with temporary.open("xb") as stream:
        stream.write(content)
        stream.flush()
        os.fsync(stream.fileno())
    os.chown(temporary, uid, gid)
    temporary.chmod(mode)
    os.replace(temporary, path)


def write_json(path: Path, value: dict, uid: int = 0, gid: int = 0,
               *, replace: bool = False) -> None:
    write_file(path, (json.dumps(value, indent=2, ensure_ascii=False) + "\n").encode(),
               0o600, uid, gid, replace=replace)


def unit_state(name: str) -> dict[str, str]:
    output = command("systemctl", "show", name, "-p", "ActiveState", "-p", "SubState",
                     "-p", "MainPID", "-p", "ExecMainStartTimestamp", "-p", "NRestarts")
    return dict(line.split("=", 1) for line in output.splitlines() if "=" in line)


def protected_hashes() -> dict[str, str | None]:
    return {str(path): digest(path) if path.is_file() else None for path in PROTECTED_PATHS}


def assert_originals_preserved(record: dict) -> None:
    require(protected_hashes() == record["originalConfigurationSha256"],
            "ORIGINAL_CONFIGURATION_CHANGED_REQUIRES_REVIEW")
    for name, before in record["originalServices"].items():
        after = unit_state(name)
        require(after["ActiveState"] == "active", "ORIGINAL_SERVICE_NOT_ACTIVE:" + name)
        require(all(after.get(key) == before.get(key)
                    for key in ("MainPID", "ExecMainStartTimestamp", "NRestarts")),
                "ORIGINAL_SERVICE_INSTANCE_CHANGED:" + name)


def backup_originals() -> dict:
    stamp = dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    parent = Path("/root/kdl-preview-backups")
    create_directory(parent, 0o700)
    backup = parent / stamp
    backup.mkdir(mode=0o700)
    shutil.copytree("/etc/nginx", backup / "nginx", symlinks=True)
    units = backup / "units"
    units.mkdir(mode=0o700)
    for name in ORIGINAL_UNITS:
        source = Path("/etc/systemd/system") / name
        require(source.is_file(), "ORIGINAL_UNIT_NOT_FOUND:" + name)
        shutil.copy2(source, units / name)
    services = {name: unit_state(name) for name in ORIGINAL_UNITS}
    require(all(item.get("ActiveState") == "active" for item in services.values()),
            "ORIGINAL_WEBSITES_MUST_BE_ACTIVE")
    record = {
        "schema": "kdl.shanghai-preview.install.v1",
        "hostname": HOSTNAME,
        "origin": ORIGIN,
        "createdAt": stamp,
        "backupDirectory": str(backup),
        "originalConfigurationSha256": protected_hashes(),
        "originalServices": services,
        "changes": [],
        "status": "PREPARING",
        "rollbackPreservesDataAndReleases": True,
    }
    write_json(backup / "baseline.private.json", record)
    return record


def record_change(record: dict, path: Path) -> None:
    record["changes"].append({"path": str(path), "beforeSha256": None,
                              "installedSha256": digest(path)})


def validate_archive(archive: Path, expected_sha: str) -> list[tarfile.TarInfo]:
    no_symlinks(archive)
    require(archive.parent == Path("/root") or archive.parent == Path("/tmp"),
            "ARCHIVE_MUST_BE_DIRECTLY_UNDER_ROOT_OR_TMP")
    require(re.fullmatch(r"kdl-preview-[A-Za-z0-9_.-]+\.tar(?:\.gz)?", archive.name)
            is not None, "UNEXPECTED_ARCHIVE_NAME")
    require(archive.is_file() and SHA256.fullmatch(expected_sha) is not None,
            "ARCHIVE_AND_SHA256_REQUIRED")
    require(digest(archive) == expected_sha, "ARCHIVE_SHA256_MISMATCH")
    with tarfile.open(archive, "r:*") as tar:
        members = tar.getmembers()
    require(1 <= len(members) <= 2000, "ARCHIVE_MEMBER_LIMIT")
    seen: set[str] = set()
    total_size = 0
    for member in members:
        path = PurePosixPath(member.name)
        require(not path.is_absolute() and ".." not in path.parts
                and "\\" not in member.name and path.parts
                and path.parts[0] in ("bundle", "launcher"), "UNSAFE_ARCHIVE_PATH")
        require(path.as_posix() == member.name.rstrip("/"), "NONCANONICAL_ARCHIVE_PATH")
        require(member.isfile() or member.isdir(), "ARCHIVE_LINK_OR_SPECIAL_FILE_REJECTED")
        require(path.as_posix() not in seen, "DUPLICATE_ARCHIVE_PATH")
        seen.add(path.as_posix())
        total_size += member.size
    require(total_size <= 250 * 1024 * 1024, "ARCHIVE_SIZE_LIMIT")
    return members


def extract_verified(archive: Path, target: Path, members: list[tarfile.TarInfo]) -> None:
    require(not target.exists(), "RELEASE_DIRECTORY_ALREADY_EXISTS")
    target.mkdir(mode=0o755)
    with tarfile.open(archive, "r:*") as tar:
        for member in members:
            destination = target.joinpath(*PurePosixPath(member.name).parts)
            no_symlinks(destination)
            if member.isdir():
                destination.mkdir(parents=True, exist_ok=True, mode=0o755)
            else:
                destination.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
                source = tar.extractfile(member)
                require(source is not None, "ARCHIVE_FILE_UNREADABLE")
                with source, destination.open("xb") as output:
                    shutil.copyfileobj(source, output)
                destination.chmod(0o644)
    # umask 0077 protects secrets, but the root-owned immutable runtime must be
    # traversable by the unprivileged service account.
    target.chmod(0o755)
    for directory in target.rglob("*"):
        if directory.is_dir():
            directory.chmod(0o755)


def verify_bundle(bundle: Path, expected_manifest: str) -> dict:
    manifest_path = bundle / "application-release.json"
    require(SHA256.fullmatch(expected_manifest) is not None
            and digest(manifest_path) == expected_manifest, "APPLICATION_MANIFEST_SHA256_MISMATCH")
    manifest = json.loads(manifest_path.read_text())
    require(manifest.get("schema") == "kdl.application.release.v1", "APPLICATION_SCHEMA_MISMATCH")
    files = manifest.get("files")
    require(isinstance(files, dict) and len(files) == 1234, "EXPECTED_1234_FROZEN_FILES")
    expected_paths = set(files)
    for relative, sha in files.items():
        path = PurePosixPath(relative)
        require(not path.is_absolute() and ".." not in path.parts
                and "\\" not in relative and path.as_posix() == relative
                and SHA256.fullmatch(sha) is not None, "MANIFEST_PATH_OR_HASH_INVALID")
        destination = bundle.joinpath(*path.parts)
        no_symlinks(destination)
        require(destination.is_file() and digest(destination) == sha,
                "FROZEN_FILE_MISMATCH:" + relative)
    actual_paths = {path.relative_to(bundle).as_posix()
                    for path in bundle.rglob("*") if path.is_file()}
    require(actual_paths == expected_paths | {"application-release.json"},
            "UNEXPECTED_OR_MISSING_BUNDLE_FILES")
    for kind in ("api", "worker", "frontend", "legacy"):
        component = manifest["components"][kind]
        require(manifest["tuple"][kind] == component["manifestSha256"],
                "COMPONENT_TUPLE_MISMATCH")
    return manifest


def http_configuration() -> bytes:
    return f"""# Managed only by install-preview.py; production vhosts remain untouched.
server {{
    listen 80;
    listen [::]:80;
    server_name {DOMAIN};
    server_tokens off;
    access_log off;
    location ^~ /.well-known/acme-challenge/ {{
        root {STATE}/acme;
        default_type text/plain;
        try_files $uri =404;
    }}
    location / {{ return 308 https://{DOMAIN}$request_uri; }}
}}
""".encode()


def tls_configuration() -> bytes:
    return f"""# Isolated preview on the existing TLS frontend; no production path changes.
server {{
    listen 127.0.0.1:8444 ssl;
    server_name {DOMAIN};
    ssl_certificate {PUBLIC_CERT};
    ssl_certificate_key {PUBLIC_KEY};
    ssl_protocols TLSv1.2 TLSv1.3;
    server_tokens off;
    access_log off;
    client_max_body_size 16m;
    location = /api/online/interviews/stream {{
        proxy_pass https://127.0.0.1:8445;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Connection "upgrade";
        proxy_set_header Upgrade $http_upgrade;
        proxy_set_header Forwarded "";
        proxy_set_header X-Real-IP "";
        proxy_set_header X-Forwarded-For "";
        proxy_set_header X-Forwarded-Host "";
        proxy_set_header X-Forwarded-Proto "";
        proxy_set_header X-Forwarded-Port "";
        proxy_set_header X-Forwarded-Prefix "";
        proxy_set_header X-Forwarded-Server "";
        proxy_set_header X-Forwarded-Ssl "";
        proxy_ssl_server_name on;
        proxy_ssl_name {DOMAIN};
        proxy_ssl_trusted_certificate {CERT};
        proxy_ssl_verify on;
        proxy_ssl_verify_depth 1;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_cache off;
        proxy_connect_timeout 5s;
        proxy_read_timeout 75s;
        proxy_send_timeout 60s;
    }}
    location / {{
        proxy_pass https://127.0.0.1:8445;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header Connection "";
        proxy_set_header Upgrade "";
        proxy_set_header Forwarded "";
        proxy_set_header X-Real-IP "";
        proxy_set_header X-Forwarded-For "";
        proxy_set_header X-Forwarded-Host "";
        proxy_set_header X-Forwarded-Proto "";
        proxy_set_header X-Forwarded-Port "";
        proxy_set_header X-Forwarded-Prefix "";
        proxy_set_header X-Forwarded-Server "";
        proxy_set_header X-Forwarded-Ssl "";
        proxy_ssl_server_name on;
        proxy_ssl_name {DOMAIN};
        proxy_ssl_trusted_certificate {CERT};
        proxy_ssl_verify on;
        proxy_ssl_verify_depth 1;
        proxy_buffering off;
        proxy_request_buffering off;
        proxy_cache off;
        proxy_connect_timeout 5s;
        proxy_read_timeout 3600s;
        proxy_send_timeout 60s;
    }}
}}
""".encode()


def service_configuration(release: Path) -> bytes:
    return f"""# Isolated preview only. No production EnvironmentFile or worker startup.
[Unit]
Description=KDL isolated Nuxt TGMD password-login preview (no paid providers)
After=network.target
StartLimitIntervalSec=300
StartLimitBurst=3

[Service]
Type=simple
User=kdl-preview
Group=kdl-preview
WorkingDirectory={release}
Environment=NODE_ENV=production
ExecStart=/usr/bin/flock --nonblock --no-fork {STATE}/instance.lock {NODE} --max-old-space-size=256 {release}/launcher/start-preview.mjs --config={ETC}/config.json
Restart=on-failure
RestartSec=10s
TimeoutStopSec=45s
KillMode=control-group
UMask=0077
MemoryAccounting=true
MemoryHigh=320M
MemoryMax=512M
MemorySwapMax=0
CPUAccounting=true
CPUQuota=50%
CPUWeight=25
TasksMax=64
LimitNOFILE=4096
LimitCORE=0
NoNewPrivileges=true
PrivateTmp=true
PrivateDevices=true
ProtectSystem=strict
ProtectHome=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectKernelLogs=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true
RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6
CapabilityBoundingSet=
ReadWritePaths={STATE}
InaccessiblePaths=-/var/lib/kdl -/var/lib/kdl-fitness -/var/lib/paper-survey -/etc/kdl-observe -/etc/letsencrypt -/opt/kdl-observe/releases -/opt/paper-survey
IPAddressDeny=any
IPAddressAllow=localhost

[Install]
WantedBy=multi-user.target
""".encode()


def install_nginx_file(path: Path, content: bytes, record: dict) -> None:
    require(not path.exists() and not path.is_symlink(), "REFUSING_EXISTING_NGINX_FILE")
    write_file(path, content, 0o644)
    try:
        command("nginx", "-t")
        command("systemctl", "reload", "nginx")
    except Exception:
        failed = Path(record["backupDirectory"]) / (path.name + ".rejected")
        os.replace(path, failed)
        command("nginx", "-t")
        command("systemctl", "reload", "nginx")
        raise
    record_change(record, path)


def prepare(args: argparse.Namespace) -> dict:
    archive = Path(args.archive)
    members = validate_archive(archive, args.sha256)
    require(not DEPLOYMENT.exists() and not UNIT.exists()
            and not HTTP_CONF.exists() and not TLS_CONF.exists(), "PREVIEW_ALREADY_PREPARED")
    require(NODE.is_file() and Path("/usr/bin/flock").is_file(), "NODE_OR_FLOCK_UNAVAILABLE")
    require(int(command(str(NODE), "--version").lstrip("v").split(".")[0]) >= 24,
            "NODE_24_REQUIRED")
    release_id = args.release_id or (
        "preview-" + dt.datetime.now(dt.timezone.utc).strftime("%Y%m%dT%H%M%SZ")
        + "-" + args.sha256[:12])
    require(re.fullmatch(r"preview-[A-Za-z0-9_.-]{1,100}", release_id) is not None,
            "UNSAFE_RELEASE_ID")
    record = backup_originals()
    create_directory(BASE, 0o755)
    create_directory(BASE / "releases", 0o755)
    release = BASE / "releases" / release_id
    extract_verified(archive, release, members)
    manifest = verify_bundle(release / "bundle", args.manifest_sha256)
    launcher = release / "launcher/start-preview.mjs"
    require(launcher.is_file(), "STARTER_NOT_PACKAGED")
    try:
        account = pwd.getpwnam("kdl-preview")
        require(account.pw_uid != 0 and account.pw_shell in ("/usr/sbin/nologin", "/bin/false"),
                "UNEXPECTED_PREVIEW_USER")
    except KeyError:
        command("useradd", "--system", "--home-dir", str(STATE), "--no-create-home",
                "--shell", "/usr/sbin/nologin", "kdl-preview")
        account = pwd.getpwnam("kdl-preview")
    create_directory(ETC, 0o750, 0, account.pw_gid)
    create_directory(ETC / "tls", 0o750, 0, account.pw_gid)
    create_directory(STATE, 0o751)
    require(not DATA.exists(), "INITIAL_PREVIEW_DATA_DIRECTORY_MUST_NOT_EXIST")
    create_directory(DATA, 0o700, account.pw_uid, account.pw_gid)
    create_directory(STATE / "acme", 0o755)
    create_directory(STATE / "acme/.well-known", 0o755)
    create_directory(STATE / "acme/.well-known/acme-challenge", 0o755)
    write_file(STATE / "instance.lock", b"", 0o600, account.pw_uid, account.pw_gid)
    passwords = {name: secrets.token_urlsafe(18) for name in ("admin", "android", "iphone")}
    write_json(ETC / "seed.private.json", {"schema": "kdl.shanghai-preview.seed.v1",
               "passwords": passwords}, account.pw_uid, account.pw_gid)
    write_json(ETC / "accounts.private.json", {
        "schema": "kdl.shanghai-preview.accounts.v1", "origin": ORIGIN,
        "accounts": {name: {"username": "preview-" + name, "password": value}
                     for name, value in passwords.items()},
    })
    command("openssl", "req", "-x509", "-newkey", "rsa:2048", "-sha256", "-nodes",
            "-days", "365", "-subj", "/CN=" + DOMAIN,
            "-addext", "subjectAltName=DNS:" + DOMAIN,
            "-addext", "basicConstraints=critical,CA:FALSE",
            "-addext", "extendedKeyUsage=serverAuth", "-out", str(CERT), "-keyout", str(KEY))
    os.chown(KEY, 0, account.pw_gid)
    KEY.chmod(0o640)
    CERT.chmod(0o644)
    api = manifest["components"]["api"]
    frontend = manifest["components"]["frontend"]
    config = {
        "schema": "kdl.shanghai-preview.config.v1",
        "apiRoot": str(release / "bundle" / api["home"] / "releases" / api["releaseId"]),
        "frontendStage": str(release / "bundle" / frontend["home"] / frontend["directory"]),
        "stateDirectory": str(DATA), "certificatePath": str(CERT), "keyPath": str(KEY),
        "seedPath": str(ETC / "seed.private.json"), "origin": ORIGIN, "port": 8445,
    }
    write_json(ETC / "config.json", config, account.pw_uid, account.pw_gid)
    command(str(NODE), "--check", str(launcher))
    write_file(UNIT, service_configuration(release), 0o644)
    record_change(record, UNIT)
    command("systemd-analyze", "verify", str(UNIT))
    command("systemctl", "daemon-reload")
    install_nginx_file(HTTP_CONF, http_configuration(), record)
    assert_originals_preserved(record)
    record.update({"status": "PREPARED_NOT_STARTED", "releaseDirectory": str(release),
                   "archiveSha256": args.sha256,
                   "applicationManifestSha256": args.manifest_sha256,
                   "applicationReleaseId": manifest["releaseId"], "frozenFileCount": 1234,
                   "launcherSha256": digest(launcher),
                   "configPath": str(ETC / "config.json"),
                   "credentialsPath": str(ETC / "accounts.private.json")})
    write_json(DEPLOYMENT, record)
    write_json(Path(record["backupDirectory"]) / "deployment.private.json", record)
    return {"ok": True, "status": record["status"], "origin": ORIGIN,
            "releaseDirectory": str(release), "frozenFilesVerified": 1234,
            "backupDirectory": record["backupDirectory"], "serviceStarted": False,
            "credentialsPath": record["credentialsPath"]}


def read_deployment() -> dict:
    no_symlinks(DEPLOYMENT)
    require(DEPLOYMENT.is_file(), "PREVIEW_NOT_PREPARED")
    record = json.loads(DEPLOYMENT.read_text())
    require(record.get("schema") == "kdl.shanghai-preview.install.v1"
            and record.get("hostname") == HOSTNAME and record.get("origin") == ORIGIN,
            "PREVIEW_DEPLOYMENT_RECORD_MISMATCH")
    return record


def save_deployment(record: dict) -> None:
    write_json(DEPLOYMENT, record, replace=True)
    backup_record = Path(record["backupDirectory"]) / "deployment.private.json"
    write_json(backup_record, record, replace=backup_record.exists())


def enable_tls(_: argparse.Namespace) -> dict:
    record = read_deployment()
    require(record["status"] == "PREPARED_NOT_STARTED", "PREVIEW_NOT_WAITING_FOR_TLS")
    assert_originals_preserved(record)
    require(PUBLIC_CERT.is_file() and PUBLIC_KEY.is_file(), "SEPARATE_PUBLIC_CERTIFICATE_REQUIRED")
    command("openssl", "x509", "-in", str(PUBLIC_CERT), "-noout", "-checkhost", DOMAIN)
    command("openssl", "x509", "-in", str(PUBLIC_CERT), "-noout", "-checkend", "172800")
    release = Path(record["releaseDirectory"])
    verify_bundle(release / "bundle", record["applicationManifestSha256"])
    require(digest(release / "launcher/start-preview.mjs") == record["launcherSha256"],
            "STARTER_CHANGED_SINCE_PREPARE")
    install_nginx_file(TLS_CONF, tls_configuration(), record)
    try:
        command("systemctl", "start", "kdl-preview.service", timeout=90)
        time.sleep(2)
        require(unit_state("kdl-preview.service").get("ActiveState") == "active",
                "PREVIEW_FAILED_TO_STAY_ACTIVE")
        assert_originals_preserved(record)
        command("systemctl", "enable", "kdl-preview.service")
    except Exception:
        # Fail closed for the new entry only; never stop or restart an old site.
        subprocess.run(["systemctl", "stop", "kdl-preview.service"], capture_output=True)
        failed = Path(record["backupDirectory"]) / (TLS_CONF.name + ".startup-rejected")
        if TLS_CONF.exists():
            os.replace(TLS_CONF, failed)
            command("nginx", "-t")
            command("systemctl", "reload", "nginx")
        record["status"] = "START_FAILED_PRESERVED"
        save_deployment(record)
        raise
    record["status"] = "RUNNING_AWAITING_EXTERNAL_VERIFICATION"
    record["enabledAt"] = dt.datetime.now(dt.timezone.utc).isoformat()
    save_deployment(record)
    return {"ok": True, "status": record["status"], "origin": ORIGIN,
            "service": unit_state("kdl-preview.service"),
            "originalServicesPreserved": True, "paidProvidersConfigured": False}


def status_preview(_: argparse.Namespace) -> dict:
    record = read_deployment()
    return {"ok": True, "status": record["status"], "origin": ORIGIN,
            "releaseDirectory": record["releaseDirectory"],
            "service": unit_state("kdl-preview.service"),
            "originalConfigurationUnchanged": protected_hashes()
                == record["originalConfigurationSha256"]}


def rollback(_: argparse.Namespace) -> dict:
    record = read_deployment()
    require(record["status"] != "ROLLED_BACK_DATA_PRESERVED", "ALREADY_ROLLED_BACK")
    for change in record["changes"]:
        path = Path(change["path"])
        require(path in (UNIT, HTTP_CONF, TLS_CONF), "UNKNOWN_ROLLBACK_PATH")
        require(not path.exists() or digest(path) == change["installedSha256"],
                "NEW_CONFIGURATION_EXTERNALLY_CHANGED_REQUIRES_REVIEW")
    command("systemctl", "stop", "kdl-preview.service")
    command("systemctl", "disable", "kdl-preview.service")
    preserved = Path(record["backupDirectory"]) / "rolled-back-new-files"
    preserved.mkdir(mode=0o700, exist_ok=True)
    for change in reversed(record["changes"]):
        path = Path(change["path"])
        if path.exists():
            os.replace(path, preserved / path.name)
    command("nginx", "-t")
    command("systemctl", "reload", "nginx")
    command("systemctl", "daemon-reload")
    assert_originals_preserved(record)
    record["status"] = "ROLLED_BACK_DATA_PRESERVED"
    save_deployment(record)
    return {"ok": True, "status": record["status"], "dataPreserved": str(DATA),
            "releasePreserved": record["releaseDirectory"], "originalServicesPreserved": True}


def main() -> None:
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="mode", required=True)
    prepare_parser = sub.add_parser("prepare")
    prepare_parser.add_argument("--archive", required=True)
    prepare_parser.add_argument("--sha256", required=True)
    prepare_parser.add_argument("--manifest-sha256", required=True)
    prepare_parser.add_argument("--release-id")
    sub.add_parser("enable-tls")
    sub.add_parser("status")
    sub.add_parser("rollback")
    args = parser.parse_args()
    require(os.geteuid() == 0 and socket.gethostname() == HOSTNAME,
            "PINNED_SHANGHAI_ROOT_REQUIRED")
    result = {"prepare": prepare, "enable-tls": enable_tls,
              "status": status_preview, "rollback": rollback}[args.mode](args)
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    try:
        main()
    except Exception as exc:
        # Only our concise error messages; no traceback containing private config.
        print(json.dumps({"ok": False, "error": str(exc)}, ensure_ascii=False))
        raise SystemExit(1)
