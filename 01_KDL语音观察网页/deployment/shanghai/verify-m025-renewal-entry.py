#!/usr/bin/python3
"""Verify the new private team entry without printing its token or calling ASR."""
import datetime as dt
import json
import pathlib
import urllib.request

state = pathlib.Path(pathlib.Path('/etc/kdl-observe/state-path').read_text().strip())
assert state.parent == pathlib.Path('/var/lib/kdl/state')
policy = json.loads((state / 'authorization.json').read_text())
assert policy['scope'] == 'kdl-team-classroom-trial' and policy['unlimited'] is True
assert policy['maxCalls'] is None and len(policy['previousBatches']) == 1
assert dt.datetime.fromisoformat(policy['expiresAt']) - dt.datetime.fromisoformat(policy['issuedAt']) == dt.timedelta(days=7)
assert len(list((state / 'dispatch').glob('*.json'))) == 327
entries = json.loads(pathlib.Path('/etc/kdl-observe/team-entries.json').read_text())
entry = entries['KDL021']
assert entry.startswith('https://kdl-observe.cn/#member=')
token = entry.split('=', 1)[1]
assert len(token) == 43
with urllib.request.urlopen('https://kdl-observe.cn/', timeout=10) as response:
    assert response.status == 200 and b'm025-connect.js' in response.read()
with urllib.request.urlopen('https://kdl-observe.cn/readyz', timeout=10) as response:
    assert response.status == 200
request = urllib.request.Request('https://kdl-observe.cn/m025-connect',
    data=json.dumps({'token': token}).encode(), method='POST',
    headers={'Origin': 'https://kdl-observe.cn', 'Sec-Fetch-Site': 'same-origin',
             'X-KDL-Request': '1', 'Content-Type': 'application/json'})
with urllib.request.urlopen(request, timeout=10) as response:
    assert response.status == 200
    assert response.headers.get('Set-Cookie', '').startswith('kdl_team=')
print(json.dumps({'entry': 'KDL021', 'root': 200, 'readyz': 200, 'connect': 200,
                  'unlimited': True, 'preservedDispatches': 327, 'cloudCalls': 0,
                  'expiresAt': policy['expiresAt']}))
