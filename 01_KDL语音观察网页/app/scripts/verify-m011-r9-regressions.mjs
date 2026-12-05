import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';

// Reuse the existing checks without overwriting evidence for previous iterations.
const run = promisify(execFile), output = resolve(appRoot, 'evidence/m011-r9');
await mkdir(output, { recursive: true });
const env = { ...process.env, KDL_M011_EVIDENCE: 'evidence/m011-r9', KDL_M011_LOCAL_EVIDENCE: 'evidence/m011-r9/local' };
const results = [];
async function verify(name) {
  let result, passed = true;
  try { result = await run(process.execPath, [`scripts/${name}.mjs`], { cwd: appRoot, env, encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 }); }
  catch (error) { result = error; passed = false; }
  await writeFile(resolve(output, `${name}.log`), (result.stdout || '') + (result.stderr || '') + (passed ? '' : '\n' + result.message));
  results.push({ name, passed }); console.log(JSON.stringify({ name, passed }));
  return passed;
}
await Promise.all([
  (async () => { for (const name of ['verify-m011-r5-browser', 'verify-m011-r5-details', 'verify-m011-r5-recording']) await verify(name); })(),
  (async () => { for (const name of ['verify-m011-keyboard', 'verify-m011-card-scroll']) await verify(name); })(),
  verify('verify-m011-local-browser'),
]);
if (results.every(item => item.passed)) await verify('verify-m011-local-project');
const report = { checkedAt: new Date().toISOString(), passed: results.every(item => item.passed), results };
await writeFile(resolve(output, 'regression-run-results.json'), JSON.stringify(report, null, 2) + '\n');
if (!report.passed) process.exitCode = 1;
