#!/usr/bin/env python3
"""Reviewed one-release TGMD update; retains the shared backup/recovery lifecycle.

Only the two exact manifests reviewed on 2026-10-22 are accepted. The four
changed core inputs add optional missing-score reasons, without a SQL migration.
The ordinary updater continues to reject arbitrary backend changes.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path

UPDATER_SHA256 = 'abdf6f679ba9cb4952daeb3b69d31c9ec2d2798ffec3749a840383ea09dcf43c'
OLD_CANONICAL_SHA256 = 'd25717590b00029b5e1f569ba6945f2d089ba497901421b7e0fe44c13dd912e4'
NEW_CANONICAL_SHA256 = '489184b219987a860c1c2fca9cb3e7775098f3991a5a717b0a4433c99b756eb0'
NEW_MANIFEST_SHA256 = '14a7bad59bde816276c16ba022d48c6b46cf7ac94f2a2fb3c46525c3173bd956'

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
