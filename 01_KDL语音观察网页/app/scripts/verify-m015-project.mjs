import { readFile, writeFile, readdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot, hash, validateManifest } from './files.mjs';

const output = resolve(appRoot, 'evidence/m015-r1/project-results.json');
const manifest = validateManifest(JSON.parse(await readFile(resolve(appRoot, 'dist-m015/build-manifest.json'), 'utf8')));
const previous = validateManifest(JSON.parse(await readFile(resolve(appRoot, 'dist-m014/build-manifest.json'), 'utf8')));
const checks = [];
const check = (name, pass, details = null) => checks.push({ name, pass: Boolean(pass), details });

for (const [name, expected] of Object.entries(manifest.files)) {
  const bytes = await readFile(resolve(appRoot, 'dist-m015', name));
  check(`manifest byte match: ${name}`, hash(bytes) === expected);
}
check('index and m015 entries are identical', manifest.files['index.html'] === manifest.files['m015.html']);
check('entry includes M015 script and stylesheet', Object.hasOwn(manifest.files, 'm015-main.js') && Object.hasOwn(manifest.files, 'm015.css'));
check('M015 graph excludes M014 and real-service entries', !Object.keys(manifest.files).some(name => /m014|local-recording|indexeddb|observation-service|media-recorder|backend/i.test(name)), Object.keys(manifest.files));

const searchable = await Promise.all(Object.keys(manifest.files).filter(name => /\.(?:html|css|js|mjs)$/.test(name)).map(name => readFile(resolve(appRoot, 'dist-m015', name), 'utf8')));
const source = searchable.join('\n');
for (const token of ['indexedDB', 'localStorage', 'sessionStorage', 'getUserMedia', 'MediaRecorder', 'XMLHttpRequest', 'WebSocket', '/api/v1/', 'fetch(']) check(`built Demo excludes ${token}`, !source.includes(token));
check('Demo boundary is visible in source', source.includes('全部是虚构数据 · 不录音、不保存、不上传'));
check('first text is explicitly protected', source.includes('首次原文完整保留') && source.includes('首次原文（只读）'));
check('revoked evidence remains explicit', source.includes('已撤销 · 原文和原音仍保留'));
check('stale operation is explicit', source.includes('记录已在另一页面更新') && source.includes('本次操作未保存'));

for (const [name, expected] of Object.entries(previous.files)) {
  const bytes = await readFile(resolve(appRoot, 'dist-m014', name));
  check(`accepted M014 build unchanged: ${name}`, hash(bytes) === expected);
}
const unexpected = (await readdir(resolve(appRoot, 'dist-m015'))).filter(name => name.startsWith('.') || name === '.env');
check('no hidden or environment file in Demo root', unexpected.length === 0, unexpected);

const result = { sourceFingerprint: manifest.sha256, assetCount: Object.keys(manifest.files).length, checks, passed: checks.every(item => item.pass), limitations: ['Static build graph and byte checks only; browser behavior is recorded separately.', 'The M014 check proves its accepted build bytes were not overwritten, not that every earlier runtime is still running.'] };
await writeFile(output, JSON.stringify(result, null, 2) + '\n');
console.log(JSON.stringify({ passed: result.passed, checks: checks.length, failures: checks.filter(item => !item.pass) }));
if (!result.passed) process.exitCode = 1;
