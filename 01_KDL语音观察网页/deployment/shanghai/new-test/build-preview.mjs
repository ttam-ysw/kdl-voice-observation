// Run locally. Only start-preview.mjs, its receipt, and deployment configuration go to the server.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import ts from '../../../app/node_modules/typescript/lib/typescript.js';

const sourcePath = new URL('./start-preview.mts', import.meta.url);
const source = await readFile(sourcePath, 'utf8');
const emitted = ts.transpileModule(source, { fileName: fileURLToPath(sourcePath), compilerOptions: {
  target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.NodeNext,
  verbatimModuleSyntax: true, newLine: ts.NewLineKind.LineFeed,
} });
if (emitted.diagnostics?.length) throw Error('PREVIEW_TRANSPILE_FAILED');
await writeFile(new URL('./start-preview.mjs', import.meta.url), emitted.outputText);
const hash = value => createHash('sha256').update(value).digest('hex');
await writeFile(new URL('./build-receipt.json', import.meta.url), JSON.stringify({
  schema: 'kdl.shanghai-preview.build.v1', compilerVersion: ts.version,
  sourceSha256: hash(source), runtimeSha256: hash(emitted.outputText),
}, null, 2) + '\n');
console.log('PREVIEW_NODE_ONLY_RUNTIME_EMITTED');
