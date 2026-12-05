import { readFile, writeFile, mkdir, realpath, lstat, copyFile } from 'node:fs/promises';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const hash = value => createHash('sha256').update(value).digest('hex');
function ensure(value, code) { if (!value) throw new Error(code); }
function inside(root, target) { const relative = path.relative(root, target); return relative === '' || (!relative.startsWith('..' + path.sep) && relative !== '..' && !path.isAbsolute(relative)); }
async function exists(target) { try { await lstat(target); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; } }
async function local(root, relative, { missing = false } = {}) {
  ensure(typeof relative === 'string' && relative && !path.isAbsolute(relative) && !/^[A-Za-z]:|\\/.test(relative), 'RELATIVE_PATH_REQUIRED');
  const target = path.resolve(root, relative);
  ensure(inside(root, target) && target !== root, 'PATH_OUTSIDE_ROOT');
  let ancestor = target;
  while (!(await exists(ancestor))) { ensure(missing, 'FILE_MISSING'); ancestor = path.dirname(ancestor); }
  ensure(inside(root, await realpath(ancestor)), 'PATH_REDIRECTED');
  return target;
}
async function jsonFile(target) { const bytes = await readFile(target); return { value: JSON.parse(bytes.toString('utf8')), bytes }; }

export async function projectContext(projectRoot) {
  ensure(typeof projectRoot === 'string' && path.isAbsolute(projectRoot), 'ABSOLUTE_PROJECT_ROOT_REQUIRED');
  const root = await realpath(projectRoot);
  const found = [];
  for (const name of ['共创', '.co-creation']) {
    const directory = path.join(root, name);
    if (await exists(directory)) {
      const stat = await lstat(directory);
      ensure(stat.isDirectory() && !stat.isSymbolicLink() && path.relative(directory, await realpath(directory)) === '', 'STATE_PATH_REDIRECTED');
      found.push(name);
    }
  }
  ensure(found.length <= 1, 'AMBIGUOUS_STATE_DIRECTORY');
  const stateName = found[0] || '共创';
  const workflowPath = path.join(root, stateName, 'workflow.json');
  let workflow;
  if (await exists(workflowPath)) {
    await local(root, `${stateName}/workflow.json`);
    workflow = (await jsonFile(workflowPath)).value;
    ensure(workflow.project?.root && path.relative(path.resolve(workflow.project.root), root) === '', 'PROJECT_ROOT_MISMATCH');
  }
  const configPath = path.join(root, stateName, 'ui-resources.json');
  if (!(await exists(configPath))) return { root, stateName, workflow, status: 'NOT_CONFIGURED', libraries: [] };
  await local(root, `${stateName}/ui-resources.json`);
  const { value: config } = await jsonFile(configPath);
  ensure(config.schema === 'co-creation-ui-resources/v1', 'INVALID_CONFIG_SCHEMA');
  ensure(path.isAbsolute(config.projectRoot || '') && path.relative(path.resolve(config.projectRoot), root) === '', 'CONFIG_PROJECT_ROOT_MISMATCH');
  ensure(Array.isArray(config.libraries), 'INVALID_LIBRARIES');
  ensure(new Set(config.libraries.map(item => item.id)).size === config.libraries.length, 'DUPLICATE_LIBRARY_ID');
  return { root, stateName, workflow, config, status: config.enabled === false ? 'DISABLED' : 'READY', libraries: config.libraries };
}

async function libraryContext(context, id) {
  const binding = context.libraries.find(item => item.id === id);
  ensure(binding, 'LIBRARY_NOT_BOUND');
  ensure(typeof binding.root === 'string' && binding.root.length, 'INVALID_LIBRARY_ROOT');
  const target = path.resolve(context.root, binding.root);
  if (!(await exists(target))) return { status: 'LIBRARY_MISSING', id };
  const root = await realpath(target);
  ensure(inside(context.root, root) || binding.allowExternal === true, 'EXTERNAL_LIBRARY_NOT_AUTHORIZED');
  const manifestPath = await local(root, binding.manifest || '来源清单.json');
  const indexPath = await local(root, binding.index || '资源索引.json');
  const { value: manifest, bytes: manifestBytes } = await jsonFile(manifestPath);
  const { value: index, bytes: indexBytes } = await jsonFile(indexPath);
  ensure(binding.pin?.buildSha256 && binding.pin?.indexSha256 && binding.pin?.manifestSha256, 'PIN_REQUIRED');
  ensure(manifest.buildSha256 === binding.pin.buildSha256 && hash(indexBytes) === binding.pin.indexSha256 && hash(manifestBytes) === binding.pin.manifestSha256, 'PIN_MISMATCH');
  ensure(index.schema === 'co-creation-ui-index/v1' && index.buildSha256 === manifest.buildSha256, 'INVALID_INDEX');
  ensure(Array.isArray(index.resources) && Array.isArray(index.styles) && Array.isArray(manifest.files), 'INVALID_LIBRARY');
  const resources = new Map(index.resources.map(item => [item.id, item]));
  const files = new Map(manifest.files.map(item => [item.name, item]));
  ensure(resources.size === index.resources.length && files.size === manifest.files.length, 'DUPLICATE_RESOURCE_OR_FILE');
  for (const item of index.resources) ensure(['static', 'motion'].includes(item.category) && Array.isArray(item.files) && Array.isArray(item.dependencies || []), 'INVALID_RESOURCE');
  return { status: 'READY', id, root, binding, manifest, index, resources, files, hash: hash(Buffer.concat([manifestBytes, indexBytes, Buffer.from(JSON.stringify(binding))])) };
}

const designFirst = 'Before selecting resources, establish page responsibilities, operation ownership and state rules, then map the existing visual style. Read the design references; resource availability does not establish design quality or user acceptance.';

async function designContext(context, options = {}) {
  const base = { projectRoot: context.root, designFirst, continueWithProjectDesign: true };
  if (context.status !== 'READY') return { ...base, status: context.status, references: [] };
  const guidance = context.config.designGuidance;
  if (guidance === undefined) return { ...base, status: 'NO_DESIGN_GUIDANCE', references: [] };
  try {
    ensure(guidance && guidance.schema === 'co-creation-ui-design-guidance/v1', 'INVALID_DESIGN_GUIDANCE');
    ensure(typeof guidance.rulesRef === 'string' && guidance.rulesRef.length, 'DESIGN_RULES_REF_REQUIRED');
    ensure(guidance.examplesRefs === undefined || Array.isArray(guidance.examplesRefs), 'INVALID_DESIGN_EXAMPLES');
    const refs = [{ role: 'rules', ref: guidance.rulesRef }, ...(guidance.examplesRefs || []).map(ref => ({ role: 'example', ref }))];
    ensure(new Set(refs.map(item => item.ref)).size === refs.length, 'DUPLICATE_DESIGN_REF');
    const references = [];
    for (const item of refs) {
      ensure(typeof item.ref === 'string' && /\.md$/i.test(item.ref), 'DESIGN_MARKDOWN_REQUIRED');
      const source = await local(context.root, item.ref);
      const bytes = await readFile(source);
      const title = /^#\s+(.+)$/m.exec(bytes.toString('utf8'))?.[1]?.trim() || path.posix.basename(item.ref);
      references.push({ ...item, source, title, sha256: hash(bytes), bytes: bytes.length });
    }
    const query = String(options.query || '').trim().toLowerCase();
    const contextHash = hash(JSON.stringify({ root: context.root, guidance, references, query }));
    return { ...base, status: 'READY', contextHash,
      references: references.filter(item => item.role === 'rules' || !query || [item.ref, item.title].join(' ').toLowerCase().includes(query)),
      verificationMeaning: 'Read-only document references and current hashes. Read their contents and acceptance status before applying them; this does not select a layout, approve an example, or change the UI baseline.' };
  } catch (error) {
    return { ...base, status: 'UNAVAILABLE', code: error.code || error.message, references: [],
      guidance: 'Do not bypass a missing or invalid design reference. Use verified project requirements and style sources for independent design; existing resource operations remain available.' };
  }
}

export async function readDesignGuidance(options) {
  const result = await designContext(await projectContext(options.projectRoot), options);
  if (result.contextHash && options.knownHash === result.contextHash) return { status: 'UNCHANGED', contextHash: result.contextHash, designFirst };
  return result;
}

export async function searchResources(options) {
  const context = await projectContext(options.projectRoot);
  if (context.status !== 'READY') return { status: context.status, resources: [], continueWithoutLibrary: true };
  const designGuidance = await designContext(context);
  const bindings = options.library ? context.libraries.filter(item => item.id === options.library) : context.libraries;
  ensure(!options.library || bindings.length, 'LIBRARY_NOT_BOUND');
  ensure(!options.category || ['static', 'motion'].includes(options.category), 'INVALID_CATEGORY');
  const libraries = [];
  for (const binding of bindings) libraries.push(await libraryContext(context, binding.id));
  const contextHash = hash(JSON.stringify({ root: context.root, config: context.config, designGuidance, libraries: libraries.map(item => [item.id, item.status, item.hash]), query: options.query || '', category: options.category || '', library: options.library || '' }));
  if (options.knownHash === contextHash) return { status: 'UNCHANGED', contextHash };
  const resources = [];
  const query = String(options.query || '').trim().toLowerCase();
  for (const library of libraries.filter(item => item.status === 'READY')) {
    const allowed = library.binding.categories || ['static', 'motion'];
    for (const item of library.index.resources) {
      if (!allowed.includes(item.category) || options.category && options.category !== item.category) continue;
      if (query && ![item.id, item.title, ...(item.tags || [])].join(' ').toLowerCase().includes(query)) continue;
      resources.push({ library: library.id, id: item.id, category: item.category, title: item.title, summary: item.summary, brand: item.brand || null, brandAllowed: !item.brand || library.binding.allowBrand === true });
    }
  }
  return { status: 'READY', contextHash, designFirst, designGuidance, resources, unavailable: libraries.filter(item => item.status !== 'READY').map(item => ({ id: item.id, status: item.status })), continueWithoutLibrary: !resources.length };
}

export async function resolveResources(options) {
  const context = await projectContext(options.projectRoot);
  ensure(context.status === 'READY', context.status);
  const library = await libraryContext(context, options.library);
  ensure(library.status === 'READY', library.status);
  ensure(Array.isArray(options.ids) && options.ids.length > 0, 'RESOURCE_IDS_REQUIRED');
  const selected = new Set();
  const visit = id => {
    if (selected.has(id)) return;
    const resource = library.resources.get(id); ensure(resource, 'RESOURCE_NOT_FOUND:' + id);
    ensure((library.binding.categories || ['static', 'motion']).includes(resource.category), 'CATEGORY_NOT_ALLOWED:' + resource.category);
    ensure(!resource.brand || library.binding.allowBrand === true, 'BRAND_NOT_ALLOWED:' + resource.brand);
    selected.add(id); for (const dependency of resource.dependencies || []) visit(dependency);
  };
  options.ids.forEach(visit);
  const names = new Set([...selected].flatMap(id => library.resources.get(id).files));
  library.index.styles.forEach(name => names.add(name));
  const files = [];
  // Read only selected files and their actual relative import/URL closure. Never run a library script.
  for (const name of names) {
    const entry = library.files.get(name); ensure(entry, 'DEPENDENCY_NOT_INDEXED:' + name);
    ensure(!library.index.brandFiles?.includes(name) || library.binding.allowBrand === true, 'BRAND_FILE_NOT_ALLOWED:' + name);
    ensure(!path.posix.isAbsolute(name) && !name.split('/').includes('..') && !/\\|:/.test(name), 'INVALID_SOURCE_NAME');
    const source = await local(library.root, entry.path);
    const bytes = await readFile(source); ensure(hash(bytes) === entry.sha256, 'SOURCE_HASH_MISMATCH:' + name);
    if (/\.(m?js|css)$/.test(name)) {
      const code = bytes.toString('utf8');
      // v1 deliberately refuses bundler/package/network dependencies rather than exporting a broken closure.
      if (/\.m?js$/.test(name)) {
        for (const match of code.matchAll(/(?:\bfrom\s*|\bimport\s*|\bimport\(\s*)['"]([^'"]+)['"]/g)) ensure(match[1].startsWith('.'), 'UNSUPPORTED_IMPORT:' + match[1]);
        ensure(!/\bimport\(\s*[^\s'"]/.test(code), 'COMPUTED_IMPORT_NOT_SUPPORTED');
      }
      const matches = [...code.matchAll(/(?:from\s*|import\s*|import\(\s*|new URL\(\s*)['"](\.[^'"]+)['"]/g), ...code.matchAll(/url\(\s*['"]?(\.[^'"\s)]+)['"]?\s*\)/g)];
      for (const match of matches) names.add(path.posix.normalize(path.posix.join(path.posix.dirname(name), match[1])));
    }
    files.push({ name, source, path: entry.path, sha256: entry.sha256, bytes: bytes.length });
  }
  return { status: 'READY', projectRoot: context.root, library: library.id, libraryRoot: library.root, version: library.manifest.buildSha256, indexHash: library.binding.pin.indexSha256, resourceIds: [...selected], requestedIds: options.ids, styles: library.index.styles, files };
}

export async function exportResources(options) {
  const resolved = await resolveResources(options);
  const target = await local(resolved.projectRoot, options.out, { missing: true });
  ensure(!inside(resolved.libraryRoot, target), 'CANNOT_EXPORT_INTO_BASELINE');
  ensure(!(await exists(target)), 'DESTINATION_EXISTS');
  const context = await projectContext(options.projectRoot);
  ensure(!inside(path.join(context.root, context.stateName), target), 'CANNOT_EXPORT_INTO_STATE');
  await mkdir(path.dirname(target), { recursive: true }); await mkdir(target);
  for (const file of resolved.files) {
    const destination = path.resolve(target, file.name);
    ensure(inside(target, destination), 'INVALID_EXPORT_PATH');
    await mkdir(path.dirname(destination), { recursive: true }); await copyFile(file.source, destination);
    ensure(hash(await readFile(destination)) === file.sha256, 'SOURCE_CHANGED_DURING_EXPORT');
  }
  await writeFile(path.join(target, 'ui.css'), resolved.styles.map(name => `@import url('./${name}');`).join('\n') + '\n', { flag: 'wx' });
  const receipt = { schema: 'co-creation-ui-export/v1', library: resolved.library, version: resolved.version, indexHash: resolved.indexHash, resourceIds: resolved.resourceIds, files: resolved.files.map(({ name, sha256 }) => ({ name, sha256 })) };
  await writeFile(path.join(target, 'ui-resource-source.json'), JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  return { status: 'EXPORTED', directory: target, fileCount: resolved.files.length, sourceReceipt: path.join(target, 'ui-resource-source.json'), verification: 'Copied hashes only; verify integrated UI separately.' };
}

export async function recordUsage(options) {
  const resolved = await resolveResources(options);
  const context = await projectContext(options.projectRoot);
  const input = await local(context.root, options.usage);
  const usage = (await jsonFile(input)).value;
  ensure(Array.isArray(usage.targets) && usage.targets.length > 0, 'TARGET_FILES_REQUIRED');
  if (usage.goalId) ensure(context.workflow?.currentGoal?.id === usage.goalId, 'GOAL_ID_MISMATCH');
  const targets = [];
  for (const relative of usage.targets) {
    const target = await local(context.root, relative);
    ensure(!inside(resolved.libraryRoot, target), 'BASELINE_IS_NOT_IMPLEMENTATION');
    targets.push({ path: relative, sha256: hash(await readFile(target)) });
  }
  const evidence = [];
  for (const relative of usage.verificationRefs || []) evidence.push({ path: relative, sha256: hash(await readFile(await local(context.root, relative))) });
  const receipt = { schema: 'co-creation-ui-usage/v1', recordedAt: new Date().toISOString(), projectRoot: context.root, projectId: context.workflow?.project?.id || null, observedWorkflowRevision: context.workflow?.revision ?? null, goalId: usage.goalId || null, library: resolved.library, version: resolved.version, indexHash: resolved.indexHash, resourceIds: resolved.resourceIds, sources: resolved.files.map(({ name, sha256 }) => ({ name, sha256 })), targets, adjustments: usage.adjustments || [], verificationRefs: evidence, verificationMeaning: 'File references and hashes only; does not assert tests passed, user acceptance, or baseline promotion.' };
  const relative = `${context.stateName}/ui-resource-usage/${randomUUID()}.json`;
  const output = await local(context.root, relative, { missing: true });
  await mkdir(path.dirname(output), { recursive: true });
  await writeFile(output, JSON.stringify(receipt, null, 2) + '\n', { flag: 'wx' });
  return { status: 'RECORDED', ref: relative, goalId: receipt.goalId, targets: targets.length, next: 'Link this receipt in the next meaningful record_progress batch; workflow unchanged.' };
}

export async function main(argv) {
  const command = argv[0]; const options = {};
  const keys = { 'project-root': 'projectRoot', library: 'library', ids: 'ids', category: 'category', query: 'query', 'known-hash': 'knownHash', out: 'out', usage: 'usage' };
  for (let i = 1; i < argv.length; i++) {
    const match = /^--([^=]+)(?:=(.*))?$/.exec(argv[i]); ensure(match && keys[match[1]], 'INVALID_ARGUMENT');
    const value = match[2] ?? argv[++i]; ensure(value !== undefined, 'ARGUMENT_VALUE_REQUIRED'); options[keys[match[1]]] = value;
  }
  if (options.ids) options.ids = options.ids.split(',').map(id => id.trim()).filter(Boolean);
  const commands = { design: readDesignGuidance, search: searchResources, resolve: resolveResources, export: exportResources, record: recordUsage };
  ensure(commands[command], 'COMMAND_REQUIRED: design | search | resolve | export | record');
  return commands[command](options);
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(await main(process.argv.slice(2)), null, 2)); }
  catch (error) { console.error(JSON.stringify({ status: 'RESOURCE_UNAVAILABLE', code: error.message, guidance: 'Do not bypass the source/project check. Continue independent work; this is not a new workflow gate.' })); process.exitCode = 1; }
}
