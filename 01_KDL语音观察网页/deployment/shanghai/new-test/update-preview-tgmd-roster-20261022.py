#!/usr/bin/env python3
"""Reviewed one-release TGMD update; retains the shared backup/recovery lifecycle.

Only the two exact manifests reviewed on 2026-10-22 are accepted. The three
changed core inputs add atomic source-roster profile synchronization, without a SQL migration.
The ordinary updater continues to reject arbitrary backend changes.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path

UPDATER_SHA256 = 'abdf6f679ba9cb4952daeb3b69d31c9ec2d2798ffec3749a840383ea09dcf43c'
OLD_CANONICAL_SHA256 = 'eee46674c8f09a8f431076b7d9432ae3a864b01de1afef437f129f6d1ba64498'
NEW_CANONICAL_SHA256 = '4d2e59062cfed6dd709c0321b00f1a353f6fe48393822dd4f64699a1e1ca39e6'
NEW_MANIFEST_SHA256 = '4a8ec76a5b21b7d6113f9d0dd8d4bab693b98cdb736f39532595e95bc1c40c8e'

base_path = Path(__file__).with_name('update-preview-release.py')
if hashlib.sha256(base_path.read_bytes()).hexdigest() != UPDATER_SHA256:
    raise RuntimeError('REVIEWED_UPDATER_BYTES_CHANGED')
spec = importlib.util.spec_from_file_location('preview_update', base_path)
updater = importlib.util.module_from_spec(spec)
spec.loader.exec_module(updater)


def canonical_sha(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'),
                                     ensure_ascii=True).encode()).hexdigest()


def assert_reviewed_transition(old, new):
    updater.need(canonical_sha(old) == OLD_CANONICAL_SHA256, 'UNREVIEWED_PREVIOUS_RELEASE')
    updater.need(canonical_sha(new) == NEW_CANONICAL_SHA256, 'UNREVIEWED_NEXT_RELEASE')
    for name in ('collectionContractSha256', 'taskExecution'):
        updater.need(old['compatibility'][name] == new['compatibility'][name],
                     'REVIEWED_SHARED_CONTRACT_CHANGED')


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', required=True)
    parser.add_argument('--sha256', required=True)
    parser.add_argument('--manifest-sha256', required=True)
    args = parser.parse_args()
    updater.need(args.manifest_sha256 == NEW_MANIFEST_SHA256, 'UNREVIEWED_MANIFEST_ARGUMENT')
    print(json.dumps(updater.execute(args, compatibility_check=assert_reviewed_transition),
                     ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except updater.UpgradeBlocked as error:
        print(json.dumps({'ok': False, 'error': str(error), 'occupancy': error.summary}, ensure_ascii=False))
        raise SystemExit(2)
    except Exception as error:
        print(json.dumps({'ok': False, 'error': updater.failure_code(error)}, ensure_ascii=False))
        raise SystemExit(1)
