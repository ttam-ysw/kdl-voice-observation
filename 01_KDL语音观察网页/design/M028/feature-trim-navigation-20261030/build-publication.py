"""Package the reviewed, standalone Nuxt demo. Never packages an application release."""
from __future__ import annotations

import argparse
import base64
import hashlib
from html.parser import HTMLParser
import io
import json
from pathlib import Path, PurePosixPath
import re
import tarfile

SLUG = "feature-trim-navigation-20261030-e7b3"
PREFIX = f"/design/{SLUG}/"
ORIGIN = "https://preview.kdl-observe.cn"
MANIFEST = "publication-manifest.json"
ROOT_STATIC = {
    "index.html", "200.html", "404.html", "_payload.json", "favicon.ico",
    "favicon.svg", "kdl-logo.png", "logo.png", "sample.wav", "robots.txt",
    "manifest.webmanifest",
}
STATIC_EXTENSIONS = {".js", ".mjs", ".css", ".json", ".png", ".jpg", ".jpeg",
                     ".webp", ".svg", ".ico", ".woff", ".woff2", ".ttf", ".wav", ".mp3", ".ogg"}
MAX_FILES, MAX_FILE_BYTES, MAX_TOTAL_BYTES = 2000, 8_000_000, 64_000_000
HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
EXPECTED_SOURCE = REPO / "01_KDL语音观察网页/app/frontend-pilot/demos/feature-trim-navigation-20261030"


def need(condition: bool, message: str) -> None:
    if not condition:
        raise RuntimeError(message)


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def valid_asset_name(name: str) -> bool:
    if not isinstance(name, str) or not re.fullmatch(r"[A-Za-z0-9_][A-Za-z0-9_./-]*", name):
        return False
    p = PurePosixPath(name)
    if p.is_absolute() or any(x in ("", ".", "..") or x.startswith(".") for x in name.split("/")):
        return False
    if name in ROOT_STATIC:
        return True
    # The bundle may contain only Nuxt chunks and deliberately public demo assets.
    return len(p.parts) > 1 and p.parts[0] in {"_nuxt", "assets", "media"} and p.suffix.lower() in STATIC_EXTENSIONS


class HtmlPolicy(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=False)
        self.inline_script: list[str] | None = None
        self.script_hashes: set[str] = set()
        self.static_urls: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        attrs_dict = dict(attrs)
        need(tag not in {"iframe", "object", "embed", "base"}, "Embedded content/base tags are not allowed.")
        need(not any(k.lower().startswith("on") for k, _ in attrs), "Inline event handlers are not allowed.")
        if tag == "script":
            need(self.inline_script is None, "Nested script elements are invalid.")
            if attrs_dict.get("src"):
                self.static_urls.append(attrs_dict["src"])
            else:
                self.inline_script = []
        elif tag in {"img", "audio", "video", "source"} and attrs_dict.get("src"):
            self.static_urls.append(attrs_dict["src"])
        elif tag == "link" and attrs_dict.get("href"):
            self.static_urls.append(attrs_dict["href"])

    def handle_data(self, data: str) -> None:
        if self.inline_script is not None:
            self.inline_script.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "script" and self.inline_script is not None:
            data = "".join(self.inline_script).encode("utf-8")
            if data.strip():
                self.script_hashes.add("sha256-" + base64.b64encode(hashlib.sha256(data).digest()).decode("ascii"))
            self.inline_script = None


def inspect_html(data: bytes) -> set[str]:
    parsed = HtmlPolicy()
    parsed.feed(data.decode("utf-8"))
    parsed.close()
    need(parsed.inline_script is None, "An inline script was not closed.")
    for url in parsed.static_urls:
        need(not url.startswith(("http:", "https:", "//")), f"Remote asset is not allowed: {url}")
        need(not url.startswith("/") or url.startswith(PREFIX), f"Asset is outside the demo base URL: {url}")
        need(not url.startswith(("javascript:", "file:")), "Unsafe asset URL.")
    return parsed.script_hashes


def make_csp(script_hashes: set[str]) -> str:
    hashes = " ".join(f"'{item}'" for item in sorted(script_hashes))
    script_sources = "'self'" + (" " + hashes if hashes else "")
    return (
        "default-src 'none'; "
        f"script-src {script_sources}; script-src-attr 'none'; "
        "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; "
        "font-src 'self' data:; media-src 'self' blob:; "
        f"connect-src {ORIGIN}{PREFIX}; "
        "base-uri 'none'; form-action 'none'; frame-ancestors 'none'; "
        "object-src 'none'; worker-src 'none'"
    )


def build(public_dir: Path) -> dict:
    need(public_dir.is_dir() and not public_dir.is_symlink(), "Public build directory is missing or a symlink.")
    public_dir = public_dir.resolve(strict=True)
    source_root = EXPECTED_SOURCE.resolve(strict=True)
    need(public_dir.is_relative_to(source_root), "Only this standalone demo's build output may be packaged.")
    need(public_dir.name == "public" and public_dir.parent.name == ".output", "Expected a Nuxt .output/public directory.")
    payload: dict[str, bytes] = {}
    script_hashes: set[str] = set()
    for file in sorted(public_dir.rglob("*")):
        need(not file.is_symlink(), "Symlinks are not allowed in the public build.")
        if file.is_dir():
            continue
        name = file.relative_to(public_dir).as_posix()
        need(file.is_file() and valid_asset_name(name), f"Unreviewed public file: {name}")
        data = file.read_bytes()
        need(len(data) <= MAX_FILE_BYTES, f"Asset is too large: {name}")
        payload[name] = data
        if name.endswith(".html"):
            script_hashes.update(inspect_html(data))
    need("index.html" in payload, "The demo must have index.html.")
    need(1 <= len(payload) <= MAX_FILES and sum(map(len, payload.values())) <= MAX_TOTAL_BYTES, "Public build exceeds the bounded size limit.")
    # A real Nuxt base URL should be present in the shipped entry; this catches an accidental root-app build.
    need(PREFIX.encode() in payload["index.html"], "index.html does not declare the demo's exact base URL.")
    manifest = {
        "schemaVersion": 1,
        "kind": "FICTIONAL_UI_DEMO_STATIC_ONLY",
        "slug": SLUG,
        "publicPrefix": PREFIX,
        "sourceDirectory": "app/frontend-pilot/demos/feature-trim-navigation-20261030",
        "files": {name: {"sha256": sha(data), "bytes": len(data)} for name, data in payload.items()},
        "inlineScriptHashes": sorted(script_hashes),
        "contentSecurityPolicy": make_csp(script_hashes),
        "microphoneEnabled": False,
        "realBusinessApisEnabled": False,
    }
    payload[MANIFEST] = (json.dumps(manifest, ensure_ascii=False, indent=2) + "\n").encode("utf-8")
    archive = HERE / f"{SLUG}.tar.gz"
    # Output belongs only to this task directory; product builds and original demos are untouched.
    with tarfile.open(archive, "w:gz", format=tarfile.PAX_FORMAT) as tar:
        for name, data in sorted(payload.items()):
            info = tarfile.TarInfo(name)
            info.size, info.mode, info.mtime, info.uid, info.gid = len(data), 0o644, 0, 0, 0
            info.uname = info.gname = ""
            tar.addfile(info, io.BytesIO(data))
    result = {
        "status": "STATIC_DEMO_PACKAGED_NOT_DEPLOYED",
        "slug": SLUG,
        "url": ORIGIN + PREFIX,
        "archive": str(archive),
        "archiveSha256": sha(archive.read_bytes()),
        "publisherFile": "publish-demo.py",
        "publisherSha256": sha((HERE / "publish-demo.py").read_bytes()),
        "files": {name: sha(data) for name, data in payload.items()},
        "bytes": sum(map(len, payload.values())),
        "inlineScriptHashes": sorted(script_hashes),
        "contentSecurityPolicy": manifest["contentSecurityPolicy"],
    }
    (HERE / "publication-build.json").write_text(json.dumps(result, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return result


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--public-dir", type=Path, default=EXPECTED_SOURCE / ".output/public")
    args = parser.parse_args()
    print(json.dumps(build(args.public_dir), ensure_ascii=False))
