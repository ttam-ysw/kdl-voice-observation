import { spawnSync } from 'node:child_process';
import { readdir, readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative, extname } from 'node:path';
import { appRoot, hash, sourceFingerprint } from './files.mjs';

const output = resolve(appRoot, 'evidence/m008-motion');
await mkdir(output, { recursive: true });
const tests = (await readdir(resolve(appRoot, 'tests'))).filter(name => name.endsWith('.test.mjs')).sort().map(name => `tests/${name}`);
const run = spawnSync(process.execPath, ['--test', '--test-reporter=tap', ...tests], { cwd: appRoot, encoding: 'utf8' });
await writeFile(resolve(output, 'node-tests.tap'), run.stdout + run.stderr);
const checks = [];
const check = (name, pass, details) => checks.push({ name, pass: Boolean(pass), details });
check('Node单元、HTTP与构建测试全部通过', run.status === 0, { tests: Number(run.stdout.match(/# tests (\d+)/)?.[1] ?? 0), passed: Number(run.stdout.match(/# pass (\d+)/)?.[1] ?? 0) });
const source = await sourceFingerprint();
const paths = [];
async function walk(directory) {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['dist', 'evidence', 'node_modules', '.git'].includes(entry.name)) continue;
    const path = resolve(directory, entry.name);
    if (entry.isDirectory()) await walk(path);
    else paths.push(path);
  }
}
await walk(appRoot);
let syntaxCount = 0;
let suspiciousSecretFiles = 0;
const sourceHashes = {};
for (const path of paths.sort()) {
  const name = relative(appRoot, path).replaceAll('\\', '/');
  const bytes = await readFile(path);
  sourceHashes[name] = hash(bytes);
  if (/\.(mjs|js)$/.test(path)) {
    const result = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
    syntaxCount++;
    check(`语法 ${name}`, result.status === 0);
  }
  if (['.js', '.mjs', '.css', '.html', '.json', '.md', '.example'].includes(extname(path))) {
    const text = bytes.toString('utf8');
    if (/-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|LTAI[A-Za-z0-9]{16,}|sk-[A-Za-z0-9_-]{24,}/.test(text)) suspiciousSecretFiles++;
  }
}
check('新增工程常见私钥/密钥模式扫描无命中', suspiciousSecretFiles === 0, { files: paths.length, matches: suspiciousSecretFiles, limitation: '模式检查不是所有历史对象或任意未知凭据的完整审计' });
const diff = spawnSync('git', ['diff', '--check'], { cwd: appRoot, encoding: 'utf8' });
check('Git差异空白检查', diff.status === 0);
const staged = spawnSync('git', ['diff', '--cached', '--name-only'], { cwd: appRoot, encoding: 'utf8' });
check('没有暂存文件', staged.status === 0 && staged.stdout.trim() === '');
const report = { kind: 'local-scaffold-only', node: process.version, sourceRevision: source.sha256, syntaxCount, checks, passed: checks.every(item => item.pass), sourceHashes, limitations: ['不证明真实密钥接入、ASR、录音、持久化或导出', '云适配仅映射边界，未开通部署', '没有执行Git暂存、提交或推送'] };
await writeFile(resolve(output, 'project-checks.json'), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ passed: report.passed, checks: checks.length, syntaxCount, failed: checks.filter(item => !item.pass), sourceRevision: source.sha256 }, null, 2));
if (!report.passed) process.exitCode = 1;
