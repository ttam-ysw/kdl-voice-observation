import test from 'node:test';
import assert from 'node:assert/strict';
import { browserStopContentSecurityPolicy, nuxtHtmlContentSecurityPolicy } from '../backend/core/frontend-release.mjs';
import { m014Headers } from '../backend/m014-server.mjs';

test('private maintenance CSP keeps the original default and permits only one exact same-host HTTPS control origin', () => {
  const base = m014Headers['Content-Security-Policy'];
  assert.equal(browserStopContentSecurityPolicy(base, undefined, undefined), base);
  const configured = browserStopContentSecurityPolicy(base, 'https://kdl.example:8443', 'https://kdl.example:9443');
  assert.equal(configured, base.replace("connect-src 'self'", "connect-src 'self' https://kdl.example:9443"));
  const actual = nuxtHtmlContentSecurityPolicy(Buffer.from('<script>window.fixture=true</script>'), configured);
  assert.match(actual, /connect-src 'self' https:\/\/kdl\.example:9443;/);
  assert.match(actual, /script-src 'self' 'sha256-/);
  assert.match(actual, /frame-ancestors 'none'/);
  assert.doesNotMatch(actual, /connect-src[^;]*\*/);
});
test('private maintenance configuration rejects widened, mismatched and injected destinations', () => {
  const base = m014Headers['Content-Security-Policy'];
  for (const value of ['http://kdl.example:9443','https://other.example:9443','https://kdl.example',
    'https://kdl.example:8443','https://kdl.example:9443/','https://user@kdl.example:9443',
    'https://kdl.example:9443/path','https://kdl.example:9443?x=1',"https://kdl.example:9443; connect-src *"]) {
    assert.throws(() => browserStopContentSecurityPolicy(base, 'https://kdl.example:8443', value), /BROWSER_STOP_CONTROL_ORIGIN_INVALID/);
  }
  assert.throws(() => browserStopContentSecurityPolicy(base, undefined, 'https://kdl.example:9443'));
  assert.throws(() => browserStopContentSecurityPolicy(base.replace("connect-src 'self'", "connect-src *"), 'https://kdl.example:8443', 'https://kdl.example:9443'));
});
