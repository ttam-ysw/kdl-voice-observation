import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import * as files from '../scripts/files.mjs';
import * as deployment from '../config/deployment.mjs';
import { deploymentAssets, startDeployment } from '../scripts/start-m023-deployment.mjs';
import { startProduction } from '../scripts/start-m024-production.mjs';
import { rehearsalCertificate } from '../scripts/m023-certificate.mjs';

const directory = process.env.KDL_DEPLOYMENT_PRE_TYPES_DIRECTORY;
const required = { skip: !directory && 'Set KDL_DEPLOYMENT_PRE_TYPES_DIRECTORY to the frozen source blobs.' };
const baselines = {
  'scripts/files.mjs': '1107fb3609a3a9fb0daca45d2b57fcda50f315d1c92573cb124dfb9d5180436d',
  'config/deployment.mjs': '9c0a6606e9ecdb009e459657d49735875e34b4e9ab351e12365a99226334718b',
  'scripts/start-m023-deployment.mjs': '900a924b80013d7b1db05b30e6e7dfa217ed4d179d5548334897b21eebaf85bd',
  'scripts/start-m024-production.mjs': '7651ac3361dc1eba1d66c903906b3eb097e5d85c12de0ae4a4163129ddc477b0',
};
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
function original(path) {
  const bytes = readFileSync(join(directory, baselines[path] + '.bin'));
  assert.equal(hash(bytes), baselines[path]);
  return bytes.toString('utf8');
}
function syntax(source) {
  const file = ts.createSourceFile('entry.mjs', source, ts.ScriptTarget.ES2022, false, ts.ScriptKind.JS);
  assert.equal(file.parseDiagnostics.length, 0);
  const unwrap = node => ts.isParenthesizedExpression(node) ? unwrap(node.expression) : node;
  function nodes(node, aliases = new Map()) {
    if (ts.isParenthesizedExpression(node)) return nodes(node.expression, aliases);
    if (ts.isFunctionDeclaration(node) && ['validateManifest', 'validateDeploymentAuthorization'].includes(node.name.text)) {
      aliases = new Map();
      const aliasName = node.name.text === 'validateManifest' ? 'candidate' : 'policy';
      const first = node.body.statements[0];
      if (ts.isVariableStatement(first)) {
        assert.equal(first.declarationList.flags & ts.NodeFlags.BlockScoped, ts.NodeFlags.Const);
        assert.equal(first.declarationList.declarations.length, 1);
        const declaration = first.declarationList.declarations[0], value = unwrap(declaration.initializer);
        if (declaration.name.text === aliasName) {
          assert.equal(ts.isIdentifier(value) && value.text, 'value');
          aliases.set(aliasName, 'value');
        }
      }
    }
    if (ts.isVariableStatement(node)) return node.declarationList.declarations
      .filter(d => !(ts.isIdentifier(d.name) && aliases.has(d.name.text)))
      .map(d => [ts.SyntaxKind.VariableStatement, node.declarationList.flags & ts.NodeFlags.BlockScoped, nodes(d, aliases)]);
    if (ts.isShorthandPropertyAssignment(node)) return [ts.SyntaxKind.PropertyAssignment, null,
      [nodes(node.name, aliases), nodes(node.name, aliases)]];
    const children = [];
    ts.forEachChild(node, child => {
      const value = nodes(child, aliases);
      if (ts.isVariableStatement(child)) children.push(...value); else children.push(value);
    });
    const text = ts.isIdentifier(node) ? aliases.get(node.text) ?? node.text
      : ts.isStringLiteral(node) || ts.isNumericLiteral(node) || ts.isRegularExpressionLiteral(node)
        || ts.isNoSubstitutionTemplateLiteral(node) || ts.isTemplateHead(node) || ts.isTemplateMiddle(node)
        || ts.isTemplateTail(node) ? node.text : null;
    return [node.kind, text, children];
  }
  return nodes(file);
}
for (const path of Object.keys(baselines)) test(`${path}: complete runtime AST preserves guards, reads and startup cleanup`, required, () => {
  assert.deepEqual(syntax(readFileSync(new URL('../' + path, import.meta.url), 'utf8')), syntax(original(path)));
});
let old;
async function originals() {
  if (old) return old;
  const urls = new Map();
  function url(path) {
    if (urls.has(path)) return urls.get(path);
    const location = new URL('../' + path, import.meta.url);
    const source = original(path).replaceAll('import.meta.url', JSON.stringify(location.href))
      .replace(/(from\s*|import\(\s*)(['"])(\.[^'"]+)\2/g, (_, start, quote, specifier) => {
        const absolute = new URL(specifier, location), dependency = absolute.pathname.slice(new URL('../', import.meta.url).pathname.length);
        return start + JSON.stringify(Object.hasOwn(baselines, dependency) ? url(dependency) : absolute.href);
      });
    const value = 'data:text/javascript;base64,' + Buffer.from(source).toString('base64');
    urls.set(path, value); return value;
  }
  old = { files: await import(url('scripts/files.mjs')), configuration: await import(url('config/deployment.mjs')),
    rehearsal: await import(url('scripts/start-m023-deployment.mjs')), production: await import(url('scripts/start-m024-production.mjs')) };
  return old;
}
const outcome = action => { try { return { value: action() }; } catch (e) { return { name: e.name, message: e.message, code: e.code }; } };
test('unknown manifest and authorization inputs preserve coercion, rejection and getter order', required, async () => {
  const previous = await originals();
  const members = { 'index.html': 'a'.repeat(64) }, manifest = { files: members, sha256: hash(JSON.stringify(members)), retainedMetadata: 7 };
  for (const value of [undefined, null, false, 0, '', [], {}, { files: [] }, { files: { '../private.key': 'a'.repeat(64) } }, manifest, { ...manifest, frontendSha256: 123 }]) {
    assert.deepEqual(outcome(() => files.validateManifest(value)), outcome(() => previous.files.validateManifest(value)));
  }
  const now = 1000000000000, policy = { version: 'kdl.m014.authorization.v1', authorized: true,
    scope: 'new-fictional-session-only', maxCalls: 2, maxDurationMs: 25000, maxCostCny: .1, totalBudgetCny: 20,
    expiresAt: new Date(now + 100000).toISOString() };
  for (const value of [null, undefined, {}, policy, { ...policy, maxCalls: '2' }, { ...policy, expiresAt: 'invalid' }]) {
    assert.deepEqual(outcome(() => deployment.validateDeploymentAuthorization(value, now)),
      outcome(() => previous.configuration.validateDeploymentAuthorization(value, now)));
  }
  for (const name of ['validateManifest', 'validateDeploymentAuthorization']) {
    const trace = fn => { const reads = []; const target = name === 'validateManifest' ? manifest : policy;
      const proxy = new Proxy(target, { get(object, key) { reads.push(String(key)); return object[key]; } });
      const result = outcome(() => fn(proxy, now)), observedReads = [...reads];
      return { result: JSON.parse(JSON.stringify(result)), reads: observedReads }; };
    assert.deepEqual(trace(name === 'validateManifest' ? files[name] : deployment[name]),
      trace(name === 'validateManifest' ? previous.files[name] : previous.configuration[name]));
  }
});
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), 'kdl-deployment-types-'));
  t.after(async () => { assert.equal(dirname(root), resolve(tmpdir())); assert.ok(root.startsWith(join(tmpdir(), 'kdl-deployment-types-'))); await rm(root, { recursive: true, force: true }); });
  const state = join(root, 'state'), publicRoot = join(root, 'public');
  await mkdir(state); await mkdir(publicRoot);
  const certificate = await rehearsalCertificate();
  await writeFile(join(root, 'leaf.crt'), certificate.cert); await writeFile(join(root, 'leaf.key'), certificate.key);
  await writeFile(join(root, 'root.crt'), certificate.ca);
  const members = {};
  for (const name of ['index.html', 'local-transcription.html', 'fusion-live.html']) {
    const bytes = Buffer.from('<html>fictional ' + name + '</html>');
    await writeFile(join(publicRoot, name), bytes); members[name] = hash(bytes);
  }
  const manifest = { files: members, sha256: hash(JSON.stringify(members)) };
  await writeFile(join(publicRoot, 'build-manifest.json'), JSON.stringify(manifest));
  const env = { KDL_DEPLOYMENT_MODE: 'predeployment', KDL_DEPLOYMENT_ORIGIN: 'https://localhost:8443', KDL_DEPLOYMENT_PORT: '8443',
    KDL_DEPLOYMENT_CERT_FILE: join(root, 'leaf.crt'), KDL_DEPLOYMENT_KEY_FILE: join(root, 'leaf.key'), KDL_DEPLOYMENT_CA_FILE: join(root, 'root.crt'),
    KDL_DEPLOYMENT_STATE_DIR: state, KDL_DEPLOYMENT_AUTH_FILE: join(state, 'authorization.json'), KDL_DEPLOYMENT_BUILD_DIR: publicRoot,
    KDL_ASR_ENABLE: '1', KDL_ASR_PROVIDER: 'aliyun', KDL_ASR_API_KEY: 'FICTIONAL_DEPLOYMENT_API_12345',
    KDL_ASR_CLIENT_TOKEN: 'FICTIONAL_DEPLOYMENT_CLIENT_TOKEN_123456', KDL_ASR_FFMPEG: process.env.KDL_ASR_FFMPEG,
    KDL_ASR_FFPROBE: process.env.KDL_ASR_FFPROBE };
  return { root, state, publicRoot, manifest, env };
}
test('hash-verified public assets retain wire bytes and reject changed bytes', required, async t => {
  const f = await fixture(t), previous = await originals();
  const a = await deploymentAssets(f.publicRoot), b = await previous.rehearsal.deploymentAssets(f.publicRoot);
  assert.deepEqual(a, b); assert.equal(a.manifest.sha256, f.manifest.sha256);
  await writeFile(join(f.publicRoot, 'index.html'), 'changed');
  for (const fn of [deploymentAssets, previous.rehearsal.deploymentAssets]) await assert.rejects(fn(f.publicRoot), /DEPLOYMENT_BUILD_CHANGED/);
});
test('old/current rehearsal and controlled-production check modes remain read-only and never start providers', required, async t => {
  const f = await fixture(t), previous = await originals(), now = Date.now();
  const content = async () => Promise.all((await readdir(f.state)).sort().map(async name => [name, hash(await readFile(join(f.state, name)))]));
  const auth = { version: 'kdl.m014.authorization.v1', authorized: true, scope: 'new-fictional-session-only',
    maxCalls: 2, maxDurationMs: 25000, maxCostCny: .1, totalBudgetCny: 20, expiresAt: new Date(now + 1800000).toISOString() };
  await writeFile(f.env.KDL_DEPLOYMENT_AUTH_FILE, JSON.stringify(auth));
  let before = await content();
  assert.deepEqual(await startDeployment({ ...f.env }, { check: true }), await previous.rehearsal.startDeployment({ ...f.env }, { check: true }));
  assert.deepEqual(await content(), before);
  for (const team of [false, true]) {
    await writeFile(f.env.KDL_DEPLOYMENT_AUTH_FILE, JSON.stringify({ ...auth, version: 'kdl.m024.authorization.v1', batchId: '11111111-1111-4111-8111-111111111111',
      scope: team ? 'kdl-team-classroom-trial' : 'fictional-deployment-validation', issuedAt: new Date(now - 1000).toISOString() }));
    if (team) await writeFile(join(f.state, 'team-members.json'), JSON.stringify({ version: 1, members: [{ id: 'fictional-member', hash: 'a'.repeat(64), revoked: false }] }));
    const env = { ...f.env, KDL_DEPLOYMENT_MODE: 'controlled-production', KDL_TEAM_MODE: team ? '1' : '0', KDL_ONLINE_CLASSROOMS: team ? '1' : '0' };
    before = await content();
    const a = await startProduction({ ...env }, { check: true }), b = await previous.production.startProduction({ ...env }, { check: true });
    assert.deepEqual(a, b); assert.equal(a.runtime, undefined); assert.deepEqual(await content(), before);
  }
});
