import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';

const startupUrl = new URL('../scripts/start-m024-production.mjs', import.meta.url).href;
const cases = [
  { name: 'invalid Nitro flag', flags: { KDL_TEAM_MODE: '1', KDL_ONLINE_CLASSROOMS: '1', KDL_CLASSROOM_NITRO: 'yes' },
    code: 'DEPLOYMENT_CLASSROOM_NITRO_SETTING_INVALID' },
  { name: 'Nitro without team mode', flags: { KDL_ONLINE_CLASSROOMS: '1', KDL_CLASSROOM_NITRO: '1' },
    code: 'DEPLOYMENT_CLASSROOM_NITRO_ONLINE_TEAM_REQUIRED' },
  { name: 'Nitro without online classrooms', flags: { KDL_TEAM_MODE: '1', KDL_CLASSROOM_NITRO: '1' },
    code: 'DEPLOYMENT_CLASSROOM_NITRO_ONLINE_TEAM_REQUIRED' },
  { name: 'online classrooms without team mode', flags: { KDL_ONLINE_CLASSROOMS: '1', KDL_CLASSROOM_NITRO: '0' },
    code: 'DEPLOYMENT_ONLINE_NODE_24_TEAM_REQUIRED' },
  { name: 'invalid durable ASR flag', flags: { KDL_TEAM_MODE: '1', KDL_ASR_DURABLE: 'yes' },
    code: 'DEPLOYMENT_ASR_DURABLE_SETTING_INVALID', additionalRead: 'KDL_ASR_DURABLE' },
  { name: 'durable ASR without team mode', flags: { KDL_ASR_DURABLE: '1' },
    code: 'DEPLOYMENT_ASR_DURABLE_TEAM_REQUIRED', additionalRead: 'KDL_ASR_DURABLE' },
];

for (const item of cases) test(`${item.name} rejects before configuration, database, compiler or listener work`, () => {
  const child = `
    import assert from 'node:assert/strict';
    import { createRequire, registerHooks, syncBuiltinESMExports } from 'node:module';
    const require = createRequire(import.meta.url);
    const activity = [];
    const sqlite = require('node:sqlite');
    sqlite.DatabaseSync = new Proxy(sqlite.DatabaseSync, { construct() {
      activity.push('database'); throw Error('UNEXPECTED_DATABASE_OPEN');
    } });
    const net = require('node:net');
    net.Server.prototype.listen = function () {
      activity.push('listen'); throw Error('UNEXPECTED_LISTENER_START');
    };
    const fs = require('node:fs/promises');
    for (const key of ['readFile', 'writeFile', 'rename', 'stat', 'lstat', 'mkdir', 'readdir']) {
      fs[key] = async function () { activity.push('filesystem:' + key); throw Error('UNEXPECTED_CONFIG_IO'); };
    }
    syncBuiltinESMExports();
    registerHooks({ load(url, context, nextLoad) {
      if (/[/\\\\]node_modules[/\\\\](?:typescript|nitropack|vite)(?:[/\\\\]|$)/.test(url)) {
        activity.push('compiler'); throw Error('UNEXPECTED_COMPILER_LOAD');
      }
      return nextLoad(url, context);
    } });
    const { startProduction } = await import(${JSON.stringify(startupUrl)});
    const flags = ${JSON.stringify(item.flags)};
    const env = new Proxy({ KDL_DEPLOYMENT_MODE: 'controlled-production', ...flags }, { get(target, key) {
      if (!['KDL_DEPLOYMENT_MODE', 'KDL_TEAM_MODE', 'KDL_ONLINE_CLASSROOMS', 'KDL_CLASSROOM_NITRO', 'KDL_SHARED_CLASSIFICATION', ${JSON.stringify(item.additionalRead ?? null)}].includes(key)) {
        activity.push('configuration:' + String(key)); throw Error('UNEXPECTED_CONFIG_READ');
      }
      return target[key];
    } });
    await assert.rejects(startProduction(env), error => error.message === ${JSON.stringify(item.code)});
    assert.deepEqual(activity, []);
    console.log(JSON.stringify({ code: ${JSON.stringify(item.code)}, activity }));
  `;
  // Only operating-system paths are inherited; real deployment/provider values
  // never enter the isolated process or the explicit startup environment.
  const env = Object.fromEntries(['PATH', 'SystemRoot', 'WINDIR', 'TEMP', 'TMP'].filter(key => process.env[key] !== undefined)
    .map(key => [key, process.env[key]]));
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', child], { encoding: 'utf8', env,
    windowsHide: true, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr || result.stdout || String(result.error));
  const report = JSON.parse(result.stdout.trim());
  assert.equal(report.code, item.code);
  assert.deepEqual(report.activity, []);
});
