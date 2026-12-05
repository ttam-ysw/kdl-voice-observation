#!/usr/bin/python3
"""Root-only handoff. Output must be captured privately, never in ordinary logs."""
import json, pathlib, sys
key=sys.argv[1]
entries=json.loads(pathlib.Path('/etc/kdl-observe/team-entries.json').read_text())
assert key in entries
print(json.dumps({'pairingUrl':entries[key]}))
