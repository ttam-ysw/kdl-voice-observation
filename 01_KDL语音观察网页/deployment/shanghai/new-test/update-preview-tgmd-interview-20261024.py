#!/usr/bin/env python3
"""One reviewed combined TGMD/interview release; original preview data retained.

Only the exact deployed and verified manifests are allowed. The launcher and
disabled-provider configuration stay unchanged, so the new speech tables are
not initialized. The shared updater still requires identical database schema
and row hashes after restart and retains its full backup/recovery lifecycle.
"""
import argparse
import hashlib
import importlib.util
import json
import os
from pathlib import Path

UPDATER_SHA256 = 'abdf6f679ba9cb4952daeb3b69d31c9ec2d2798ffec3749a840383ea09dcf43c'
OLD_CANONICAL_SHA256 = '4d2e59062cfed6dd709c0321b00f1a353f6fe48393822dd4f64699a1e1ca39e6'
NEW_CANONICAL_SHA256 = 'f173a5d28dc1a352279b3ba1ab13dbd6cebb195dfe94c0ec56c8b1dc508ab79f'
NEW_MANIFEST_SHA256 = '1a61bc2737e17ab64897311762b62a53ad6dbe97f868d66fc4a255326eddf1ae'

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
    updater.need(old['compatibility']['taskExecution'] == new['compatibility']['taskExecution'] == 'external',
                 'REVIEWED_TASK_EXECUTION_CHANGED')


def main():
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--archive', required=True)
    parser.add_argument('--sha256', required=True)
    parser.add_argument('--manifest-sha256', required=True)
    args = parser.parse_args()
    updater.need(args.manifest_sha256 == NEW_MANIFEST_SHA256, 'UNREVIEWED_MANIFEST_ARGUMENT')
    print(json.dumps(updater.execute(args, compatibility_check=assert_reviewed_transition), ensure_ascii=False))


if __name__ == '__main__':
    try:
        main()
    except updater.UpgradeBlocked as error:
        print(json.dumps({'ok': False, 'error': str(error), 'occupancy': error.summary}, ensure_ascii=False))
        raise SystemExit(2)
    except Exception as error:
        print(json.dumps({'ok': False, 'error': updater.failure_code(error)}, ensure_ascii=False))
        raise SystemExit(1)
