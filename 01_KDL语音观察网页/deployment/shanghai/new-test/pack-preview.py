"""Create an immutable deployment archive locally, without credentials or test data."""
import argparse
import hashlib
import json
import pathlib
import tarfile
import tempfile

parser = argparse.ArgumentParser()
parser.add_argument('--bundle', required=True, type=pathlib.Path)
parser.add_argument('--manifest-sha256', required=True)
parser.add_argument('--output-dir', type=pathlib.Path)
args = parser.parse_args()
root = args.bundle.resolve(strict=True)
here = pathlib.Path(__file__).resolve().parent
digest = lambda data: hashlib.sha256(data).hexdigest()
manifest_bytes = (root / 'application-release.json').read_bytes()
assert digest(manifest_bytes) == args.manifest_sha256, 'APPLICATION_MANIFEST_CHANGED'
manifest = json.loads(manifest_bytes)
expected = manifest['files']
actual = {p.relative_to(root).as_posix() for p in root.rglob('*') if p.is_file()}
assert actual == set(expected) | {'application-release.json'}, 'APPLICATION_FILES_CHANGED'
for name, sha in expected.items():
    target = root / name
    assert not target.is_symlink() and digest(target.read_bytes()) == sha, 'APPLICATION_BYTES_CHANGED'
receipt = json.loads((here / 'build-receipt.json').read_text(encoding='utf-8'))
assert digest((here / 'start-preview.mts').read_bytes()) == receipt['sourceSha256'], 'STARTER_SOURCE_CHANGED'
assert digest((here / 'start-preview.mjs').read_bytes()) == receipt['runtimeSha256'], 'STARTER_RUNTIME_CHANGED'
folder = args.output_dir.resolve() if args.output_dir else pathlib.Path(tempfile.mkdtemp(prefix='kdl-shanghai-deploy-'))
folder.mkdir(parents=True, exist_ok=True)
archive = folder / ('kdl-preview-' + args.manifest_sha256[:12] + '.tar.gz')
with tarfile.open(archive, 'w:gz') as output:
    for name in sorted(actual):
        output.add(root / name, arcname='bundle/' + name, recursive=False)
    for name in ['start-preview.mjs', 'build-receipt.json']:
        output.add(here / name, arcname='launcher/' + name, recursive=False)
assert digest((root / 'application-release.json').read_bytes()) == args.manifest_sha256
report = {'schema': 'kdl.shanghai-preview.package.v1', 'archive': str(archive),
          'archiveSha256': digest(archive.read_bytes()), 'archiveBytes': archive.stat().st_size,
          'applicationManifestSha256': args.manifest_sha256, 'applicationReleaseId': manifest['releaseId'],
          'applicationFiles': len(expected), 'starterSha256': receipt['runtimeSha256']}
(folder / 'package.json').write_text(json.dumps(report, indent=2), encoding='utf-8')
print(json.dumps(report))
