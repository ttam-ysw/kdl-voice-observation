#!/usr/bin/python3
import json, pathlib, sys
state = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
if state.parent != pathlib.Path('/var/lib/kdl/state'): raise SystemExit(1)
if sys.argv[1:] == ['--pair']:
    print((state / 'pairing.json').read_text())
else:
    policy = json.loads((state / 'authorization.json').read_text())
    print(json.dumps({'maxCalls': policy['maxCalls'], 'unlimited': policy.get('unlimited') is True, 'usedCalls': len(list((state / 'dispatch').glob('*.json'))),
                      'expiresAt': policy['expiresAt']}))
