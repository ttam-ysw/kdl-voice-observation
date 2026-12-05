"""Publish the one reviewed, fictional Nuxt demo to a new static Nginx location."""
from __future__ import annotations

import argparse
import base64
import hashlib
from html.parser import HTMLParser
import json
import os
from pathlib import Path, PurePosixPath
import re
import subprocess
import tarfile
import time

SLUG = "feature-trim-complete-20261030-d8e4f3"
PREFIX = f"/design/{SLUG}/"
ORIGIN = "https://preview.kdl-observe.cn"
MANIFEST = "publication-manifest.json"
BASE = Path("/var/www/kdl-design")
DEST = BASE / SLUG
CONFIG = Path("/etc/nginx/conf.d/zz-kdl-preview-tls.conf")
ROOT_STATIC = {"index.html", "200.html", "404.html", "_payload.json", "favicon.ico", "favicon.svg",
               "kdl-logo.png", "logo.png", "sample.wav", "robots.txt", "manifest.webmanifest"}
STATIC_EXTENSIONS = {".js", ".mjs", ".css", ".json", ".png", ".jpg", ".jpeg", ".webp", ".svg",
                     ".ico", ".woff", ".woff2", ".ttf", ".wav", ".mp3", ".ogg"}
MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES = 2000, 8_000_000, 64_000_000


def need(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def digest(file: Path) -> str:
    return sha(file.read_bytes())


def run(args: list[str]) -> str:
    return subprocess.run(args, check=True, capture_output=True, text=True, timeout=30).stdout.strip()


def service_state() -> dict[str, str]:
    output = run(["systemctl", "show", "kdl-preview.service", "--property=MainPID",
                  "--property=ExecMainStartTimestampMonotonic", "--property=NRestarts", "--property=ActiveState"])
    return dict(line.split("=", 1) for line in output.splitlines() if "=" in line)


def valid_asset_name(name: str) -> bool:
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_./-]*", name):
        return False
    p = PurePosixPath(name)
    if p.is_absolute() or any(x in ("", ".", "..") or x.startswith(".") for x in name.split("/")):
        return False
    return name in ROOT_STATIC or (len(p.parts) > 1 and p.parts[0] in {"_nuxt", "assets", "media"} and p.suffix.lower() in STATIC_EXTENSIONS)


class HtmlHashes(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.current: list[str] | None = None
        self.hashes: set[str] = set()

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        need(tag not in {"iframe", "object", "embed", "base"}, "Embedded content/base tags are not allowed.")
        need(not any(k.lower().startswith("on") for k, _ in attrs), "Inline event handler is not allowed.")
        if tag == "script" and not dict(attrs).get("src"):
            self.current = []

    def handle_data(self, data: str) -> None:
        if self.current is not None:
            self.current.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "script" and self.current is not None:
            data = "".join(self.current).encode("utf-8")
            if data.strip():
                self.hashes.add("sha256-" + base64.b64encode(hashlib.sha256(data).digest()).decode("ascii"))
            self.current = None


def make_csp(script_hashes: set[str]) -> str:
    hashes = " ".join(f"'{item}'" for item in sorted(script_hashes))
    script_sources = "'self'" + (" " + hashes if hashes else "")
    return ("default-src 'none'; " + f"script-src {script_sources}; script-src-attr 'none'; "
            "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; "
            "media-src 'self' blob:; " + f"connect-src {ORIGIN}{PREFIX}; "
            "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; object-src 'none'; worker-src 'none'")


def load_payload(archive: Path) -> tuple[dict[str, bytes], dict, str]:
    need(archive.stat().st_size <= 32_000_000, "Archive is larger than the allowed bound.")
    with tarfile.open(archive, "r:gz") as tar:
        members = tar.getmembers()
        names = [m.name for m in members]
        need(2 <= len(members) <= MAX_FILES + 1 and len(names) == len(set(names)), "Invalid or duplicate archive entries.")
        need(MANIFEST in names, "Reviewed publication manifest is missing.")
        need(all(m.isfile() and (m.name == MANIFEST or valid_asset_name(m.name)) and 0 <= m.size <= MAX_FILE_BYTES for m in members),
             "Only the bounded, reviewed static file names are allowed.")
        need(sum(m.size for m in members) <= MAX_TOTAL_BYTES + MAX_FILE_BYTES, "Expanded archive exceeds the limit.")
        payload = {m.name: tar.extractfile(m).read() for m in members}
    manifest = json.loads(payload[MANIFEST])
    need(manifest.get("schemaVersion") == 1 and manifest.get("kind") == "FICTIONAL_UI_DEMO_STATIC_ONLY"
         and manifest.get("slug") == SLUG and manifest.get("publicPrefix") == PREFIX, "Publication identity differs.")
    need(manifest.get("microphoneEnabled") is False and manifest.get("realBusinessApisEnabled") is False, "Demo boundary differs.")
    files = manifest.get("files")
    need(isinstance(files, dict) and set(payload) == set(files) | {MANIFEST} and "index.html" in files, "Archive differs from its exact manifest.")
    script_hashes: set[str] = set()
    for name, item in files.items():
        need(valid_asset_name(name) and isinstance(item, dict) and item.get("sha256") == sha(payload[name])
             and item.get("bytes") == len(payload[name]), f"Asset verification failed: {name}")
        if name.endswith(".html"):
            parsed = HtmlHashes()
            parsed.feed(payload[name].decode("utf-8"))
            parsed.close()
            need(parsed.current is None, "Unclosed inline script.")
            script_hashes.update(parsed.hashes)
    need(PREFIX.encode() in payload["index.html"], "Demo index has the wrong base URL.")
    need(manifest.get("inlineScriptHashes") == sorted(script_hashes), "Inline script hashes differ.")
    csp = make_csp(script_hashes)
    need(manifest.get("contentSecurityPolicy") == csp, "CSP differs from the fixed demo policy.")
    return payload, manifest, csp


def atomic_config_write(data: bytes, original_stat: os.stat_result) -> None:
    temp = CONFIG.with_name(CONFIG.name + f".feature-trim-{time.time_ns()}.tmp")
    with temp.open("xb") as out:
        out.write(data)
        out.flush()
        os.fsync(out.fileno())
    os.chmod(temp, original_stat.st_mode & 0o777)
    os.chown(temp, original_stat.st_uid, original_stat.st_gid)
    os.replace(temp, CONFIG)


def publish(archive: Path, expected: str) -> dict:
    need(os.geteuid() == 0, "Root is needed for the new isolated static route.")
    need(not archive.is_symlink(), "The archive must not be a symlink.")
    archive = archive.resolve(strict=True)
    need(archive.parent == Path("/root") and archive.is_file() and digest(archive) == expected, "Archive location or hash differs.")
    payload, manifest, csp = load_payload(archive)
    need(CONFIG.is_file() and not CONFIG.is_symlink(), "Unexpected Nginx config.")
    original, original_stat = CONFIG.read_bytes(), CONFIG.stat()
    text = original.decode("utf-8")
    marker = "    location / {\n"
    need("server_name preview.kdl-observe.cn;" in text and text.count(marker) == 1 and PREFIX not in text, "Wrong server, existing route, or changed config layout.")
    need(not DEST.exists() and not DEST.is_symlink(), "The new demo directory must not overwrite a publication.")
    for parent in (Path("/var"), Path("/var/www"), BASE):
        need(not parent.is_symlink(), "A public parent path is a symlink.")
    config_before = {str(p): digest(p) for p in Path("/etc/nginx/conf.d").glob("*.conf")}
    service_before = service_state()
    need(service_before.get("ActiveState") == "active", "The original application is not active; stop before publishing.")
    app_config_hash = digest(Path("/etc/kdl-preview/config.json"))
    BASE.mkdir(parents=True, exist_ok=True, mode=0o755)
    need(BASE.resolve() == BASE and DEST.parent.resolve() == BASE, "Resolved publication path differs.")
    DEST.mkdir(mode=0o755)
    for name, data in payload.items():
        file = DEST.joinpath(*PurePosixPath(name).parts)
        file.parent.mkdir(parents=True, exist_ok=True, mode=0o755)
        need(file.resolve().is_relative_to(DEST), "An asset escaped the static demo directory.")
        with file.open("xb") as out:
            out.write(data)
        file.chmod(0o644)
        need(digest(file) == sha(data), "Written asset differs.")
    block = (
        "    # Isolated fictional feature-trim demo. No application release or data migration.\n"
        f"    location ^~ {PREFIX} {{\n"
        f"        alias {DEST}/;\n"
        "        index index.html;\n"
        "        autoindex off;\n"
        "        limit_except GET HEAD { deny all; }\n"
        '        add_header X-Robots-Tag "noindex, nofollow, noarchive" always;\n'
        "        add_header X-Content-Type-Options nosniff always;\n"
        '        add_header Permissions-Policy "microphone=(), camera=(), geolocation=()" always;\n'
        "        add_header Referrer-Policy no-referrer always;\n"
        '        add_header Cache-Control "no-cache" always;\n'
        f'        add_header Content-Security-Policy "{csp}" always;\n'
        "    }\n"
    )
    new_bytes = text.replace(marker, block + marker, 1).encode("utf-8")
    backup = Path("/root/kdl-design-publications") / f"{SLUG}-{time.time_ns()}"
    backup.mkdir(parents=True, mode=0o700)
    (backup / "nginx-before.conf").write_bytes(original)
    (backup / "nginx-before.conf").chmod(0o600)
    changed = False
    try:
        need(CONFIG.read_bytes() == original, "Nginx config changed during preparation.")
        atomic_config_write(new_bytes, original_stat)
        changed = True
        run(["nginx", "-t"])
        run(["systemctl", "reload", "nginx"])
        service_after = service_state()
        need(service_after == service_before, "Original application service state changed.")
        need(digest(Path("/etc/kdl-preview/config.json")) == app_config_hash, "Application configuration changed.")
        for filename, old_hash in config_before.items():
            if filename != str(CONFIG):
                need(digest(Path(filename)) == old_hash, "An unrelated Nginx configuration changed.")
        need(CONFIG.read_text(encoding="utf-8").replace(block, "", 1) == text, "Existing preview routes changed.")
    except BaseException:
        if changed:
            need(CONFIG.read_bytes() == new_bytes, "Config changed externally; refusing to overwrite it during rollback.")
            atomic_config_write(original, original_stat)
            run(["nginx", "-t"])
            run(["systemctl", "reload", "nginx"])
        # Leave the exact immutable static files and private backup for diagnosis; do not delete originals.
        raise
    result = {
        "status": "FICTIONAL_FEATURE_TRIM_DEMO_ONLY_PUBLISHED",
        "url": ORIGIN + PREFIX,
        "staticDirectory": str(DEST),
        "archiveSha256": expected,
        "files": {name: sha(data) for name, data in payload.items()},
        "inlineScriptHashes": manifest["inlineScriptHashes"],
        "applicationServiceBefore": service_before,
        "applicationServiceAfter": service_after,
        "applicationServiceUnchanged": True,
        "applicationConfigSha256": app_config_hash,
        "applicationConfigUnchanged": True,
        "otherNginxConfigsUnchanged": True,
        "oldPreviewRoutesUnchanged": True,
        "backup": str(backup),
    }
    record = backup / "publication.json"
    record.write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    record.chmod(0o600)
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, required=True)
    parser.add_argument("--sha256", required=True)
    args = parser.parse_args()
    need(re.fullmatch(r"[0-9a-f]{64}", args.sha256) is not None, "Invalid archive SHA-256.")
    print(json.dumps(publish(args.archive, args.sha256), ensure_ascii=False))
