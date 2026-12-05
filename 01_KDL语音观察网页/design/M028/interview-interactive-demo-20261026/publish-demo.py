"""Publish only the standalone fictional interactive demo; no application release."""
import argparse
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import tarfile
import time

SLUG = "interview-demo-20261026-b4c8e1"
PREFIX = "/design/" + SLUG + "/"
BASE = Path("/var/www/kdl-design")
DEST = BASE / SLUG
CONFIG = Path("/etc/nginx/conf.d/zz-kdl-preview-tls.conf")
ASSETS = {"index.html", "base.css", "demo.css", "icons.js", "demo.js", "kdl-logo.png", "sample.wav"}

def need(value, message):
    if not value:
        raise RuntimeError(message)

def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()

def run(args):
    result = subprocess.run(args, check=True, capture_output=True, text=True, timeout=25)
    return result.stdout.strip()

def service_state():
    return run(["systemctl", "show", "kdl-preview.service", "--property=MainPID",
                "--property=ExecMainStartTimestampMonotonic", "--property=NRestarts",
                "--property=ActiveState"])

def publish(archive, expected):
    need(os.geteuid() == 0, "Root is needed for this isolated Nginx static route.")
    archive = archive.resolve(strict=True)
    need(archive.parent == Path("/root"), "Archive must be directly under /root.")
    need(digest(archive) == expected, "Archive hash mismatch.")
    need(CONFIG.is_file() and not CONFIG.is_symlink(), "Unexpected preview config.")
    original = CONFIG.read_bytes()
    original_stat = CONFIG.stat()
    text = original.decode()
    need("server_name preview.kdl-observe.cn;" in text, "Wrong server.")
    marker = "    location / {\n"
    need(text.count(marker) == 1 and PREFIX not in text, "Route already exists or config differs.")
    need(not DEST.exists(), "New image directory must not overwrite an existing publication.")
    for parent in (Path("/var"), Path("/var/www"), BASE):
        need(not parent.is_symlink(), "Symlink in public parent path.")
    conf_before = {str(p): digest(p) for p in Path("/etc/nginx/conf.d").glob("*.conf")}
    service_before = service_state()
    app_config_hash = digest(Path("/etc/kdl-preview/config.json"))
    with tarfile.open(archive, "r:gz") as tar:
        members = tar.getmembers()
        need({m.name for m in members} == ASSETS and len(members) == len(ASSETS),
             "Archive is not the exact reviewed public file set.")
        need(all(m.isfile() and "/" not in m.name and "\\" not in m.name
                 and m.size < 2_000_000 for m in members), "Unsafe archive entry.")
        payload = {m.name: tar.extractfile(m).read() for m in members}
    need(payload["sample.wav"].startswith(b"RIFF"), "Invalid sample audio.")
    need(payload["kdl-logo.png"].startswith(b"\x89PNG"), "Invalid logo.")
    need(b"<iframe" not in payload["index.html"].lower(), "No embedded application allowed.")
    BASE.mkdir(mode=0o755, parents=True, exist_ok=True)
    need(BASE.resolve() == BASE and DEST.parent.resolve() == BASE, "Unexpected final public directory.")
    DEST.mkdir(mode=0o755)
    for name, data in payload.items():
        path = DEST / name
        with path.open("xb") as out:
            out.write(data)
        path.chmod(0o644)
    block = (
        "    # Fictional interactive demo; separate from application releases.\n"
        "    location ^~ " + PREFIX + " {\n"
        "        alias " + str(DEST) + "/;\n"
        "        index index.html;\n"
        "        autoindex off;\n"
        "        limit_except GET HEAD { deny all; }\n"
        "        add_header X-Robots-Tag \"noindex, nofollow, noarchive\" always;\n"
        "        add_header X-Content-Type-Options nosniff always;\n"
        '        add_header Permissions-Policy "microphone=(), camera=(), geolocation=()" always;\n'
        "        add_header Referrer-Policy no-referrer always;\n"
        "        add_header Cache-Control \"no-cache\" always;\n"
        "        add_header Content-Security-Policy \"default-src 'none'; script-src 'self'; img-src 'self'; style-src 'self' 'unsafe-inline'; media-src 'self'; connect-src https://preview.kdl-observe.cn/design/interview-demo-20261026-b4c8e1/; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; worker-src 'none'\" always;\n"
        "    }\n"
    )
    new_text = text.replace(marker, block + marker, 1)
    backup = Path("/root/kdl-design-publications") / (SLUG + "-" + str(time.time_ns()))
    backup.mkdir(parents=True, mode=0o700)
    (backup / "nginx-before.conf").write_bytes(original)
    (backup / "nginx-before.conf").chmod(0o600)
    changed = False
    try:
        CONFIG.write_text(new_text)
        os.chmod(CONFIG, original_stat.st_mode & 0o777)
        changed = True
        run(["nginx", "-t"])
        run(["systemctl", "reload", "nginx"])
        need(service_state() == service_before, "Application service changed unexpectedly.")
        need(digest(Path("/etc/kdl-preview/config.json")) == app_config_hash,
             "Application config changed unexpectedly.")
        for name, sha in conf_before.items():
            if name != str(CONFIG):
                need(digest(Path(name)) == sha, "Unrelated Nginx config changed.")
        need(CONFIG.read_text().replace(block, "", 1) == text, "Existing routes changed.")
    except BaseException:
        if changed:
            CONFIG.write_bytes(original)
            os.chmod(CONFIG, original_stat.st_mode & 0o777)
            run(["nginx", "-t"])
            run(["systemctl", "reload", "nginx"])
        raise
    result = {
        "status": "FICTIONAL_INTERACTIVE_DEMO_ONLY_PUBLISHED",
        "url": "https://preview.kdl-observe.cn" + PREFIX,
        "files": {name: hashlib.sha256(data).hexdigest() for name, data in payload.items()},
        "applicationServiceUnchanged": True,
        "applicationConfigUnchanged": True,
        "otherNginxConfigsUnchanged": True,
        "oldPreviewRoutesUnchanged": True,
        "backup": str(backup),
        "archiveSha256": expected
    }
    (backup / "publication.json").write_text(json.dumps(result, ensure_ascii=False, indent=2))
    (backup / "publication.json").chmod(0o600)
    print(json.dumps(result, ensure_ascii=False))

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--archive", required=True, type=Path)
    parser.add_argument("--sha256", required=True)
    args = parser.parse_args()
    need(re.fullmatch("[0-9a-f]{64}", args.sha256), "Invalid SHA-256.")
    publish(args.archive, args.sha256)
