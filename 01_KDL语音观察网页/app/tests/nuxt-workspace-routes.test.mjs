import test from 'node:test';
import assert from 'node:assert/strict';
import { parseWorkspaceRoute, classroomPath, localClassroomPath } from '../frontend-pilot/src/workspace-routes.ts';
import { createNuxtFrontendPublication, validateNuxtFrontendRelease } from '../backend/nuxt-frontend.mjs';
import { frontendRelease } from '../scripts/nuxt-frontend.mjs';

function publication() {
  const entry = mode => ({ bytes: Buffer.from(`<body data-kdl-pairing="${mode}"><script src="/m025-connect.js"></script><!--KDL_SITE_REGISTRATION--></body>`), type: 'text/html' });
  return createNuxtFrontendPublication({ release: frontendRelease, contentSecurityPolicy: "script-src 'self'; frame-ancestors 'none'", assets: new Map([
    ['/app/index.html', { bytes: Buffer.from('fictional Nuxt shell'), type: 'text/html' }],
    ['/pairing-root.html', entry('local-or-pair')], ['/m027-connect.html', entry('session-or-pair')],
    ['/m025-connect.js', { bytes: Buffer.from('/* pairing */'), type: 'text/javascript' }],
  ]) });
}

test('browser routes and static publication agree, including full-length classroom IDs', () => {
  const output = publication();
  for (const id of ['c1', 'a'.repeat(160)]) {
    for (const section of ['observe', 'manage', 'handoff', 'materials']) {
      const path = classroomPath(id, section);
      assert.deepEqual(parseWorkspaceRoute(path), {kind:'classroom',id,section});
      assert.ok(output.asset('/app'+path));
      assert.ok(output.allowsPageQuery('/app'+path+'?compatibility=1'));
    }
    assert.deepEqual(parseWorkspaceRoute(localClassroomPath(id)),{kind:'local',id});
    assert.ok(output.asset('/app'+localClassroomPath(id)));
  }
  for(const path of ['/','/tgmd','/management','/rosters','/accounts','/recovery']) {
    assert.notEqual(parseWorkspaceRoute(path).kind,'missing');
    assert.ok(output.asset('/app'+path));
  }
});

test('dynamic publication never becomes an API, private file or arbitrary history fallback', () => {
  const output = publication();
  for (const path of ['/api/online/workspace','/app/api/fusion/session','/app/classes/x/api','/app/local/x/handoff',
    '/app/classes/../manage','/app/classes/%41','/app/classes/_x','/app/classes/'+ 'a'.repeat(161),
    '/app/classes/x?compatibility=1&compatibility=1','/app/classes/x?random=1','/app/classes/x#fragment',
    '/app/classes/x/','/app/server/index.mjs','/app/.env','/app/classes/x.js']) {
    assert.equal(output.asset(path),undefined,path);
    assert.equal(output.allowsPage(path),false,path);
    assert.equal(output.allowsPageQuery(path),false,path);
  }
  for(const pagePatterns of [['/app/**'],['/api/:classId'],['/app/classes/:classId','/app/classes/:classId'],['.*']])
    assert.throws(()=>validateNuxtFrontendRelease({...frontendRelease,pagePatterns}),/NUXT_FRONTEND_PAGE_INVALID/);
});
