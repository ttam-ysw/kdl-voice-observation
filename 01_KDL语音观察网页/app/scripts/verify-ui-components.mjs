import { readFile, readdir, mkdir, writeFile } from 'node:fs/promises';
import { resolve, relative, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse as parseSfc } from '@vue/compiler-sfc';
import { parse as parseTemplate, NodeTypes } from '@vue/compiler-dom';
import ts from 'typescript';

const defaultApp = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const skins = new Set(['online-button', 'obs-button', 'interview-button', 'm021-action', 'm021-primary', 'standard', 'is-primary', 'is-danger', 'is-blue']);
const primitiveRoots = ['frontend-pilot/src/ui/components/'];
const fieldTags = new Set(['input', 'textarea', 'select']);
export const nativeDomainExceptions = [
  { file: 'frontend-pilot/src/components/tgmd/TgmdPage.vue', tag: 'input', attribute: 'data-testid', value: 'tgmd-import-file', owner: 'TGMD explicit roster import', reason: 'User initiated native local Excel/CSV picker; parsed locally, with preview before saving.' },
  { file: 'frontend-pilot/src/components/ObservationRecorder.vue', tag: 'button', attribute: 'data-testid', value: 'record-button', owner: 'ObservationRecorder + existing capture state machine', reason: 'Hold/release pointer capture, cancellation and capture keyboard controls retain their single original DOM owner.' },
  { file: 'frontend-pilot/src/components/StudentCardScene.vue', tag: 'button', attribute: 'class', value: 'subject-card', token: true, owner: 'StudentCardScene + existing card scene', reason: 'The exact original student card node moves between docks; a generic button wrapper must not create a second card owner.' },
  { file: 'frontend-pilot/src/components/DirectionSlider.vue', tag: 'button', attribute: 'role', value: 'slider', owner: 'DirectionSlider + existing direction adapter', reason: 'Slider ARIA/keyboard/pointer gestures belong to the established direction control, not a normal action button.' },
  { file: 'frontend-pilot/src/components/DirectionSlider.vue', tag: 'input', attribute: 'ref', value: 'checkbox', owner: 'DirectionSlider + existing direction adapter', reason: 'The unavailable checkbox is the explicit native element bridge paired with the original slider adapter.' },
  { file: 'frontend-pilot/src/components/BrowserRecoveryPanel.vue', tag: 'input', attribute: 'type', value: 'file', owner: 'BrowserRecoveryPanel + explicit restore workflow', reason: 'The browser file picker remains native and user initiated; no automatic upload or restore is added.' },
];

function attribute(node, name) { return node.props.find(prop => prop.type === NodeTypes.ATTRIBUTE && prop.name === name)?.value?.content; }
function classExpressionTokens(expression) {
  const source = ts.createSourceFile('class-expression.ts', `const value = (${expression});`, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const tokens = [];
  const visit = node => {
    if (ts.isStringLiteralLike(node)) tokens.push(...node.text.split(/\s+/));
    // Vue class objects also permit an unquoted static identifier key.
    if (ts.isPropertyAssignment(node) && ts.isIdentifier(node.name)) tokens.push(node.name.text);
    ts.forEachChild(node, visit);
  };
  visit(source); return tokens;
}
function nativeException(path, node) {
  return nativeDomainExceptions.find(item => item.file === path && item.tag === node.tag
    && (item.token ? (attribute(node, item.attribute) ?? '').split(/\s+/).includes(item.value) : attribute(node, item.attribute) === item.value));
}
function templateWalk(node, action) {
  if (!node || typeof node !== 'object') return;
  if (node.type === NodeTypes.ELEMENT) action(node);
  for (const child of node.children ?? []) templateWalk(child, action);
  for (const branch of node.branches ?? []) templateWalk(branch, action);
}

export function inspectVueComponent(path, source) {
  const { descriptor, errors } = parseSfc(source, { filename: path });
  const primitive = primitiveRoots.some(prefix => path.startsWith(prefix));
  const report = { file: path, primitive, components: [], nativeExceptions: [], violations: [] };
  for (const error of errors) report.violations.push({ kind: 'SFC_PARSE_ERROR', line: typeof error === 'string' ? 1 : error.loc?.start.line ?? 1, detail: typeof error === 'string' ? error : error.message });
  if (descriptor.template) {
    const offset = descriptor.template.loc.start.line - 1;
    try {
      templateWalk(parseTemplate(descriptor.template.content), node => {
        const line = offset + node.loc.start.line;
        if (/^Kdl[A-Z]/.test(node.tag) || node.tag.startsWith('kdl-')) {
          report.components.push({ line, name: node.tag, events: node.props.filter(prop => prop.type === NodeTypes.DIRECTIVE && prop.name === 'on').map(prop => ({ name: prop.arg?.content ?? '', expression: prop.exp?.content ?? '' })), props: node.props.filter(prop => prop.type === NodeTypes.ATTRIBUTE && ['tone','priority','size','type','variant'].includes(prop.name)).map(prop => ({ name: prop.name, value: prop.value?.content ?? '' })) });
        }
        if (primitive) return;
        if (node.tag === 'dialog') report.violations.push({ kind: 'NATIVE_DIALOG', line, detail: 'Use KdlDialog and the single application host.' });
        if (node.tag === 'button' || fieldTags.has(node.tag)) {
          const exception = nativeException(path, node);
          if (exception) report.nativeExceptions.push({ line, tag: node.tag, owner: exception.owner, reason: exception.reason });
          else report.violations.push({ kind: node.tag === 'button' ? 'NATIVE_BUTTON' : 'NATIVE_FIELD', line, detail: node.tag, snippet: node.loc.source.slice(0, 220) });
        }
        for (const prop of node.props) {
          const tokens = prop.type === NodeTypes.ATTRIBUTE && prop.name === 'class' ? (prop.value?.content ?? '').split(/\s+/)
            : prop.type === NodeTypes.DIRECTIVE && prop.name === 'bind' && prop.arg?.content === 'class' ? classExpressionTokens(prop.exp?.content ?? '') : [];
          const found = tokens.filter(token => skins.has(token));
          if (found.length && !nativeException(path, node)) report.violations.push({ kind: 'LEGACY_CONTROL_SKIN', line, detail: [...new Set(found)].join(', '), component: node.tag });
        }
      });
    } catch (error) { report.violations.push({ kind: 'TEMPLATE_PARSE_ERROR', line: offset + 1, detail: error.message }); }
  }
  for (const script of [descriptor.script, descriptor.scriptSetup].filter(Boolean)) {
    const sourceFile = ts.createSourceFile(path + '.ts', script.content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
    const visit = node => {
      const line = script.loc.start.line + sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line;
      if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) && node.moduleSpecifier.text === 'reka-ui' && !primitive) report.violations.push({ kind: 'DIRECT_REKA_IMPORT', line, detail: 'Business pages depend on KDL components, not Reka internals.' });
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'showModal') report.violations.push({ kind: 'NATIVE_MODAL_CONTROLLER', line, detail: 'The KdlDialog owner replaces showModal and native dialog traps.' });
      ts.forEachChild(node, visit);
    };
    visit(sourceFile);
  }
  return report;
}

async function vueFiles(directory) {
  const found = [];
  let rows;
  try { rows = await readdir(directory, { withFileTypes: true }); } catch (error) { if (error.code === 'ENOENT') return found; throw error; }
  for (const row of rows) {
    if (row.name.startsWith('.') || ['node_modules','dist'].includes(row.name)) continue;
    const path = resolve(directory, row.name);
    if (row.isDirectory()) found.push(...await vueFiles(path)); else if (row.isFile() && row.name.endsWith('.vue')) found.push(path);
  }
  return found;
}

export async function inspectUiComponents({ appDirectory = defaultApp } = {}) {
  const files = [...new Set([...(await vueFiles(resolve(appDirectory, 'frontend-pilot/src'))), ...(await vueFiles(resolve(appDirectory, 'frontend-pilot/app')))])].sort();
  const results = await Promise.all(files.map(async file => inspectVueComponent(relative(appDirectory, file).replaceAll('\\','/'), await readFile(file, 'utf8'))));
  const violations = results.flatMap(item => item.violations.map(value => ({ file: item.file, ...value })));
  const components = results.flatMap(item => item.components.map(value => ({ file: item.file, ...value })));
  const exceptions = results.flatMap(item => item.nativeExceptions.map(value => ({ file: item.file, ...value })));
  return { status: violations.length ? 'MIGRATION_INCOMPLETE' : 'COMPONENT_BOUNDARIES_PASSED', files: files.length, instances: components.length, violations, exceptions, componentUsage: components, sourceFiles: results.map(({ file, primitive }) => ({ file, primitive })),
    notice: 'AST coverage verifies component ownership only. Rendered consistency, interactions, physical devices and user acceptance require separate evidence.' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const report = await inspectUiComponents();
  const output = process.argv.find(value => value.startsWith('--output='))?.slice('--output='.length);
  if (output) { await mkdir(dirname(resolve(output)), { recursive: true }); await writeFile(resolve(output), JSON.stringify(report, null, 2) + '\n', { flag: 'wx' }); }
  console.log(JSON.stringify(process.argv.includes('--json') ? report : { status: report.status, files: report.files, instances: report.instances, exceptionCount: report.exceptions.length, violationCount: report.violations.length, violations: report.violations.slice(0, 35), output: output ?? null }, null, 2));
  if (process.argv.includes('--strict') && report.violations.length) process.exitCode = 1;
}
