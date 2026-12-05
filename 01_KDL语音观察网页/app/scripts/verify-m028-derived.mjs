import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';

// Offline contract/regression checks. Tests inject provider transports and use
// fictional records; no real credential file or production ledger is loaded.
const names = ['classroom-guidance', 'stage-guidance', 'guidance-store', 'deepseek-advisor', 'existing-budget',
  'classification-runtime', 'secret-files', 'provider-response', 'derived-contract', 'evidence-provider',
  'evidence-schema', 'evidence-store', 'evidence-api', 'online-classroom', 'online-api', 'shared-store', 'shared-api',
  'material-export', 'material-sync', 'interview-store', 'interview-document', 'interview-sync', 'interview-recorder',
  'interview-https', 'transcription-drain'];
const tests = names.map(name => `tests/m028-${name}.test.mjs`);
for (const path of tests) await readFile(resolve(appRoot, path));
const output = resolve(appRoot, 'evidence', 'm028-derived-final-' + new Date().toISOString().replace(/[:.]/g, '-'));
await mkdir(output, { recursive: true });
const files = [];
async function inventory(directory) {
  for (const entry of await readdir(resolve(appRoot, directory), { withFileTypes: true })) {
    const path = directory + '/' + entry.name;
    if (entry.isDirectory()) await inventory(path);
    else if (entry.isFile() && /\.(mjs|js|css|html|json)$/.test(entry.name)) files.push(path);
  }
}
for (const directory of ['backend', 'frontend', 'fusion', 'storage', 'transcription', 'scripts', 'tests']) await inventory(directory);
files.push('package.json');
const dependencies = [];
for (const path of files.sort()) { const bytes = await readFile(resolve(appRoot, path)); dependencies.push({ path, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') }); }
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/KEY|SECRET|TOKEN|PASSWORD|CREDENTIAL/i.test(key) && !key.startsWith('KDL_')));
const child = spawn(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=tap', ...tests], { cwd: appRoot, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; child.stdout.on('data', data => { log += data; }); child.stderr.on('data', data => { log += data; });
const code = await new Promise((done, reject) => { child.on('error', reject); child.on('close', done); });
await writeFile(resolve(output, 'regression.tap'), log);
const count = name => Number([...log.matchAll(new RegExp('^# ' + name + ' (\\d+)$', 'gm'))].at(-1)?.[1] || 0);
const report = { testedAt: new Date().toISOString(), environment: { platform: process.platform, node: process.version,
  records: 'fictional', provider: 'injected deterministic responses only', realCredentialFilesRead: false, liveCloudRequests: 0 },
  exitCode: code, tests: count('tests'), passed: count('pass'), failed: count('fail'), skipped: count('skipped'), testFiles: tests, dependencies };
await writeFile(resolve(output, 'report.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ report: output + '/report.json', exitCode: code, tests: report.tests, passed: report.passed, failed: report.failed, skipped: report.skipped }));
process.exitCode = code || (report.failed || !report.tests ? 1 : 0);
