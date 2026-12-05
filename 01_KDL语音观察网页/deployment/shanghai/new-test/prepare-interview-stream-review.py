"""Produce a credential-free review from the two immutable application packages."""
import hashlib
import json
from pathlib import Path
import re
import sqlite3

HERE = Path(__file__).resolve().parent
APP = HERE.parents[2] / 'app'
OLD = APP / 'dist-application/releases/20261024121300069-d149ee50-29df-4dd0-94a8-aaa9f38d0107'
NEW = APP / 'dist-application/releases/20261025135310953-fa1d771e-e554-4467-a50c-d76497788cd4'


def component(root, role):
    manifest = json.loads((root / 'application-release.json').read_text(encoding='utf-8'))
    item = manifest['components'][role]
    return root / item['home'] / ('releases/' + item['releaseId'] if role == 'api' else item['directory'])


def inputs(root, role):
    path, key = ('backend/core-build-manifest.json', 'inputs') if role == 'api' else ('build-manifest.json', 'sourceInputs')
    value = json.loads((component(root, role) / path).read_text(encoding='utf-8'))[key]
    return {item['path']: item['sha256'] for item in value} if isinstance(value, list) else value


def main():
    changes = {}
    for role in ('api', 'frontend'):
        old, new = inputs(OLD, role), inputs(NEW, role)
        changes[role] = sorted(key for key in old.keys() | new.keys() if old.get(key) != new.get(key))
    source = (component(NEW, 'api') / 'backend/core/interview-stream.mjs').read_text(encoding='utf-8')
    statements = re.findall(r'CREATE (?:UNIQUE )?(?:TABLE|INDEX) IF NOT EXISTS interview_stream_[^;]+;', source)
    with sqlite3.connect(':memory:') as db:
        db.executescript('\n'.join(statements))
        schema = db.execute('SELECT type,name,tbl_name,sql FROM sqlite_schema ORDER BY type,name').fetchall()
    result = {'schema': 'kdl.preview.stream.review.v1', 'changes': changes, 'addedSchema': schema,
              'oldManifest': hashlib.sha256((OLD / 'application-release.json').read_bytes()).hexdigest(),
              'newManifest': hashlib.sha256((NEW / 'application-release.json').read_bytes()).hexdigest()}
    assert len([row for row in schema if row[0] == 'table' and row[1].startswith('interview_stream_')]) == 12
    target = HERE / 'interview-stream-review-20261025.json'
    target.write_text(json.dumps(result, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(json.dumps({'path': str(target), 'sha256': hashlib.sha256(target.read_bytes()).hexdigest(), 'changes': changes}))


if __name__ == '__main__':
    main()
