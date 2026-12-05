#!/usr/bin/env python3
"""One-file follow-up to the verified interview release; inherit its data guards."""
import argparse
import importlib.util
import json
import os
from pathlib import Path

HERE = Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location('deep_update', HERE / 'update-preview-interview-deep-20261024.py')
deep = importlib.util.module_from_spec(spec)
spec.loader.exec_module(deep)
deep.OLD_MANIFEST = '973af9016216770be427f7d18a1738760229eec3576361263bf50b6f96b4624e'
deep.NEW_MANIFEST = 'ae00f612ff4cd4c10590dcdc6610180f9d2309d5ca0a42e4e22601dd5015854c'
deep.ARCHIVE_SHA = 'd5bb5c57f882524b599becc46d823b13cf1e38c59cc6d458c57f98f3c9aba8bf'


def verify_reviewed_changes(old_bundle, old_manifest, new_bundle, new_manifest):
    for role, filename, key, expected in [
        ('frontend', 'build-manifest.json', 'sourceInputs', {'frontend-pilot/src/services/interview-repository.ts'}),
        ('api', 'backend/core-build-manifest.json', 'inputs', set()),
    ]:
        old = deep.up.component_path(old_bundle, old_manifest['components'][role], role)
        new = deep.up.component_path(new_bundle, new_manifest['components'][role], role)
        before = deep.up.read_json(old / filename)[key]
        after = deep.up.read_json(new / filename)[key]
        if isinstance(before, list):
            before = {row['path']: row['sha256'] for row in before}
            after = {row['path']: row['sha256'] for row in after}
        deep.up.need({path for path in set(before) | set(after) if before.get(path) != after.get(path)} == expected,
                     'UNREVIEWED_SOURCE_CHANGE:' + role)


deep.verify_reviewed_changes = verify_reviewed_changes

if __name__ == '__main__':
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    parser.add_argument('--archive', required=True)
    args = parser.parse_args()
    try:
        deep.up.need(deep.up.SHA256.fullmatch(deep.NEW_MANIFEST) and deep.up.SHA256.fullmatch(deep.ARCHIVE_SHA), 'FINAL_BUILD_NOT_VERIFIED')
        print(json.dumps(deep.execute(Path(args.archive))))
    except Exception as error:
        print(json.dumps({'ok': False, 'error': deep.up.failure_code(error)}))
        raise SystemExit(1)
