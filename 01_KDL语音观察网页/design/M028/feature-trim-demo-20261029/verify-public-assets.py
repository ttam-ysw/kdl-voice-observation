"""Read-only checks of the exact published demo and the preserved application state."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import hashlib
import json
from pathlib import Path
import re
import shlex
import shutil
import subprocess
from urllib.error import HTTPError
from urllib.request import Request, urlopen

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[3]
BASE = "https://preview.kdl-observe.cn/design/feature-trim-demo-20261029-a7f2c9/"
RECEIPT = HERE / "evidence/publication-server-20261029T152512957Z.json"


def request(url: str, method: str = "GET") -> dict:
    req = Request(url, method=method, headers={"User-Agent": "KDL-static-demo-verification/1.0"})
    try:
        response = urlopen(req, timeout=25)
    except HTTPError as error:
        response = error
    with response:
        return {"status": response.status, "url": response.url, "headers": dict(response.headers.items()), "body": response.read()}


def main() -> int:
    build = json.loads((HERE / "publication-build.json").read_text(encoding="utf-8-sig"))
    receipt = json.loads(RECEIPT.read_text(encoding="utf-8-sig"))
    results: list[dict] = []
    details: dict = {}

    def check(name: str, passed: bool, **extra) -> None:
        results.append({"name": name, "pass": bool(passed), **extra})

    check("Local reviewed manifest matches server receipt", build["files"] == receipt["files"] and build["archiveSha256"] == receipt["archiveSha256"])
    expected_headers = {
        "content-security-policy": build["contentSecurityPolicy"],
        "permissions-policy": "microphone=(), camera=(), geolocation=()",
        "x-content-type-options": "nosniff",
        "referrer-policy": "no-referrer",
        "x-robots-tag": "noindex, nofollow, noarchive",
        "cache-control": "no-cache",
    }
    names = sorted(build["files"])
    with ThreadPoolExecutor(max_workers=4) as pool:
        responses = list(pool.map(lambda name: request(BASE + name), names))
    assets = []
    for name, response in zip(names, responses):
        actual = hashlib.sha256(response["body"]).hexdigest()
        passed = response["status"] == 200 and response["url"] == BASE + name and actual == build["files"][name]
        check("Exact public file: " + name, passed, status=response["status"], sha256=actual)
        resource_headers = {k.lower(): v for k, v in response["headers"].items()}
        verified_headers = {key: resource_headers.get(key) for key in expected_headers}
        check("Exact public resource headers: " + name, verified_headers == expected_headers)
        assets.append({"path": name, "bytes": len(response["body"]), "sha256": actual, "status": response["status"], "headers": verified_headers})

    index = request(BASE)
    check("Directory index serves the reviewed index.html", index["status"] == 200 and hashlib.sha256(index["body"]).hexdigest() == build["files"]["index.html"])
    headers = {k.lower(): v for k, v in index["headers"].items()}
    for key, value in expected_headers.items():
        check("Response header: " + key, headers.get(key) == value)
    details["indexHeaders"] = {key: headers.get(key) for key in expected_headers}
    head = request(BASE, "HEAD")
    check("HEAD is allowed and returns no response body", head["status"] == 200 and not head["body"])
    for path in ("does-not-exist-20261029.json", "publish-demo.py", "build-publication.py", "deploy-prepared.ps1"):
        response = request(BASE + path)
        check("Missing or private tool path remains 404: " + path, response["status"] == 404 and response["url"] == BASE + path, status=response["status"])
    post = request(BASE + "index.html", "POST")
    check("POST to the new static location is rejected", post["status"] in {403, 405}, status=post["status"])
    for name, url in (
        ("Existing application remains available", "https://preview.kdl-observe.cn/app/"),
        ("Existing interview demo remains available", "https://preview.kdl-observe.cn/design/interview-demo-20261026-b4c8e1/"),
    ):
        response = request(url)
        check(name, response["status"] == 200, status=response["status"])

    backup = receipt["backup"]
    assert re.fullmatch(r"/root/kdl-design-publications/feature-trim-demo-20261029-a7f2c9-\d+", backup)
    remote_code = f'''from pathlib import Path
import hashlib,json,re,subprocess
backup=Path({backup!r})
receipt=json.loads((backup/"publication.json").read_text())
output=subprocess.run(["systemctl","show","kdl-preview.service","--property=MainPID","--property=ExecMainStartTimestampMonotonic","--property=NRestarts","--property=ActiveState"],check=True,capture_output=True,text=True).stdout
service=dict(line.split("=",1) for line in output.splitlines() if "=" in line)
text=Path("/etc/nginx/conf.d/zz-kdl-preview-tls.conf").read_bytes().decode("utf-8")
pattern=r"(?ms)^    # Isolated fictional feature-trim demo[^\\n]*\\n    location \\^~ /design/feature-trim-demo-20261029-a7f2c9/ \\{{\\n.*?^    \\}}\\n"
# Explicit start/end delimiters avoid matching the inline limit_except braces.
start="    # Isolated fictional feature-trim demo. No application release or data migration.\\n"
position=text.find(start)
end=text.find("    }}\\n",position+len(start)) if position>=0 else -1
block=text[position:end+6] if position>=0 and end>=0 else ""
old=(backup/"nginx-before.conf").read_bytes().decode("utf-8")
config_hash=hashlib.sha256(Path("/etc/kdl-preview/config.json").read_bytes()).hexdigest()
print(json.dumps({{"service":service,"applicationConfigSha256":config_hash,"oldRoutesPreserved":bool(block) and text.replace(block,"",1)==old,"demoAliasCorrect":"alias /var/www/kdl-design/feature-trim-demo-20261029-a7f2c9/;" in block,"methodsRestricted":"limit_except GET HEAD {{ deny all; }}" in block,"receiptArchiveSha256":receipt["archiveSha256"]}}))
'''
    connector = REPO / "01_KDL语音观察网页/deployment/shanghai/connect.ps1"
    powershell = shutil.which("pwsh.exe") or shutil.which("powershell.exe")
    assert powershell, "PowerShell is required for the existing pinned SSH connector."
    result = subprocess.run([powershell, "-NoProfile", "-File", str(connector), "-RemoteCommand", "python3 -c " + shlex.quote(remote_code)],
                            check=True, capture_output=True, text=True, encoding="utf-8", timeout=40)
    server = json.loads(result.stdout.strip())
    check("Server service state still equals the publication receipt", server["service"] == receipt["applicationServiceAfter"])
    check("Application configuration still equals the publication receipt", server["applicationConfigSha256"] == receipt["applicationConfigSha256"])
    check("Original Nginx routes remain byte-for-byte preserved", server["oldRoutesPreserved"])
    check("The new static alias remains exact", server["demoAliasCorrect"])
    check("The new route still allows only GET and HEAD", server["methodsRestricted"])
    check("Private server receipt refers to the same frozen archive", server["receiptArchiveSha256"] == build["archiveSha256"])
    report = {"status": "PASS" if all(x["pass"] for x in results) else "FAIL", "checkedAtUtc": datetime.now(timezone.utc).isoformat(),
              "base": BASE, "archiveSha256": build["archiveSha256"], "staticFileCount": len(names), "results": results,
              "assets": assets, "headers": details, "serverReadOnly": server,
              "serverMutations": False, "serviceRestarted": False, "physicalPhoneTest": False}
    destination = HERE / "evidence/public-assets-verification.json"
    destination.write_text(json.dumps(report, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps({"status": report["status"], "checks": len(results), "passed": sum(x["pass"] for x in results), "files": len(names),
                      "archiveSha256": build["archiveSha256"], "failed": [x["name"] for x in results if not x["pass"]]}))
    return 0 if report["status"] == "PASS" else 1


if __name__ == "__main__":
    raise SystemExit(main())
