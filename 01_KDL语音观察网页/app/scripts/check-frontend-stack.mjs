import { readFile, readdir, access } from 'node:fs/promises';
import { resolve, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { appRoot, ensureNoLinks } from './files.mjs';
import { inspectNuxtRuntimeOwnership } from './verify-nuxt-runtime-ownership.mjs';
import { inspectUiComponents } from './verify-ui-components.mjs';

export const frontendStack = Object.freeze({
  framework: 'nuxt', language: 'typescript', state: 'pinia', build: 'nuxt-vite', sourceRoot: 'frontend-pilot',
});
const dependencies = ['nuxt', 'vue', 'pinia', 'vite', '@vitejs/plugin-vue', 'typescript', 'vue-tsc', 'reka-ui'];

function fail(code, message) { throw Object.assign(Error(message), { code }); }
async function exists(path) {
  try { await access(path); return true; }
  catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
async function readJson(path) { return JSON.parse(await readFile(path, 'utf8')); }
async function assertNuxtStrictConfiguration(appDirectory) {
  for (const name of ['app', 'node', 'server', 'shared']) {
    const config = await readJson(resolve(appDirectory, 'frontend-pilot/.nuxt', `tsconfig.${name}.json`));
    const options = config.compilerOptions;
    if (options?.strict !== true || options.noCheck === true || options.noUnusedLocals !== true || options.noUnusedParameters !== true)
      fail('NUXT_STRICT_CHECK_DISABLED', `Nuxt ${name}类型配置须保留严格检查。`);
    if (name === 'app' && options.allowJs !== false)
      fail('NUXT_LEGACY_ADAPTER_BOUNDARY_CHANGED', 'Nuxt需通过已声明类型的适配层引用旧JS，不能静默改变过渡边界。');
  }
}
async function sourceFiles(root, directory = root) {
  const result = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = resolve(directory, entry.name);
    await ensureNoLinks(root, path);
    if (entry.isDirectory()) result.push(...await sourceFiles(root, path));
    else result.push(relative(root, path).replaceAll('\\', '/'));
  }
  return result.sort();
}

export async function inspectFrontendStack({ appDirectory = appRoot, requirePilot = false } = {}) {
  const packageJson = await readJson(resolve(appDirectory, 'package.json'));
  for (const [key, value] of Object.entries(frontendStack)) {
    if (packageJson.kdlFrontendStack?.[key] !== value)
      fail('FRONTEND_STACK_CHANGED', `前端技术约定不一致：${key}应为${value}。调整前请核对项目决定。`);
  }
  const pilot = resolve(appDirectory, frontendStack.sourceRoot);
  await ensureNoLinks(appDirectory, pilot, { allowMissing: true });
  if (!await exists(pilot)) {
    if (requirePilot) fail('PILOT_NOT_STARTED', '试迁移尚未开始，不能将新增前端功能的类型检查与构建判为通过。');
    return { status: 'PILOT_NOT_STARTED', stack: frontendStack, typecheck: 'NOT_RUN', build: 'NOT_RUN',
      notice: '技术约定已就绪；尚未创建试点源码或执行迁移验证。' };
  }
  for (const name of ['index.html', 'src/main.ts', 'nuxt.config.ts', 'tsconfig.json', 'app/app.vue',
    'app/pages/index.vue', 'app/pages/recovery.vue', 'app/plugins/collection.client.ts',
    'tsconfig.pilot.json', 'vite.pilot.config.mjs', 'package-lock.json']) {
    const path = resolve(appDirectory, ['tsconfig.pilot.json', 'vite.pilot.config.mjs', 'package-lock.json'].includes(name) ? '.' : frontendStack.sourceRoot, name);
    await ensureNoLinks(appDirectory, path, { allowMissing: true });
    if (!await exists(path)) fail('PILOT_CONFIGURATION_MISSING', `试点缺少${name}，请完成工程接入。`);
  }
  const files = (await Promise.all(['src', 'app', 'entries'].map(async directory =>
    await exists(resolve(pilot, directory)) ? (await sourceFiles(resolve(pilot, directory))).map(name => directory + '/' + name) : []))).flat();
  const unsupported = files.filter(name => /\.(?:js|mjs|cjs|jsx|tsx)$/i.test(name));
  if (unsupported.length) fail('PILOT_SOURCE_LANGUAGE', `试点新增业务源码应使用.ts或.vue：${unsupported.join('、')}。旧JS通过适配层引用。`);
  if (!files.some(name => name.endsWith('.vue'))) fail('PILOT_VUE_PAGE_MISSING', '试点尚无Vue页面。');
  for (const name of files.filter(name => name.endsWith('.vue'))) {
    const source = (await readFile(resolve(pilot, name), 'utf8')).replace(/<!--[\s\S]*?-->/g, '');
    for (const block of source.matchAll(/<script\b([^>]*)>/gi)) {
      if (!/\blang\s*=\s*['"]ts['"]/i.test(block[1]))
        fail('PILOT_SOURCE_LANGUAGE', `${name}的script需声明lang="ts"，防止仅更换扩展名而绕过TS约定。`);
    }
  }
  const lock = await readJson(resolve(appDirectory, 'package-lock.json'));
  for (const [dependency, entry] of [['vue', 'src/main.ts'], ['pinia', 'app/plugins/collection.client.ts']]) {
    const main = await readFile(resolve(pilot, entry), 'utf8');
    if (!new RegExp(`\\bfrom\\s*['"]${dependency}['"]`).test(main))
      fail('PILOT_BOOTSTRAP_MISSING', `试点入口需明确接入${dependency}。`);
  }
  for (const name of dependencies) {
    if (!packageJson.dependencies?.[name] && !packageJson.devDependencies?.[name])
      fail('PILOT_DEPENDENCY_MISSING', `尚未声明${name}依赖。检查不会自动安装或下载。`);
    const path = resolve(appDirectory, 'node_modules', name, 'package.json');
    if (!await exists(path)) fail('PILOT_DEPENDENCY_NOT_INSTALLED', `${name}尚未安装。`);
    const installed = await readJson(path);
    if (installed.name !== name || name === 'vue' && !/^3\./.test(installed.version ?? '') || name === 'nuxt' && !/^4\./.test(installed.version ?? ''))
      fail('PILOT_DEPENDENCY_VERSION', `${name}安装版本与技术约定不符。`);
    const declared = packageJson.dependencies?.[name] ?? packageJson.devDependencies?.[name];
    const locked = lock.packages?.['node_modules/' + name]?.version;
    const lockedDeclared = lock.packages?.['']?.dependencies?.[name] ?? lock.packages?.['']?.devDependencies?.[name];
    if (!/^\d+\.\d+\.\d+(?:-[\w.-]+)?$/.test(declared) || declared !== installed.version || locked !== installed.version || lockedDeclared !== declared)
      fail('PILOT_VERSION_LOCK_MISMATCH', `${name}的声明、版本锁和实际安装不一致，请按锁文件恢复后再检查。`);
  }
  return { status: 'PILOT_CONFIGURED', stack: frontendStack, sourceFiles: files.length,
    typecheck: 'NOT_RUN', build: 'NOT_RUN' };
}

function runNode(args, cwd) {
  const result = spawnSync(process.execPath, args, { cwd, stdio: 'inherit', shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) fail('FRONTEND_CHECK_FAILED', `前端检查未通过（退出码${result.status ?? result.signal}）。`);
}

export async function checkFrontendStack({ appDirectory = appRoot, requirePilot = false, runCommand = runNode } = {}) {
  const report = await inspectFrontendStack({ appDirectory, requirePilot });
  if (report.status === 'PILOT_NOT_STARTED') return report;
  const ownership = await inspectNuxtRuntimeOwnership({ appDirectory });
  const components=await inspectUiComponents({appDirectory});
  if(components.violations.length)fail('UI_COMPONENT_BOUNDARY',components.violations.map(item=>`${item.file}:${item.line} ${item.message??item.code}`).join('\n'));
  await runCommand([resolve(appDirectory, 'node_modules/nuxt/bin/nuxt.mjs'),
    'typecheck', resolve(appDirectory, 'frontend-pilot')], appDirectory);
  await assertNuxtStrictConfiguration(appDirectory);
  await runCommand([resolve(appDirectory, 'node_modules/typescript/bin/tsc'),
    '--noEmit', '--strict', '-p', resolve(appDirectory, 'tsconfig.entries.json')], appDirectory);
  // Build the actual Nuxt public artifact and verify its explicit publication map.
  await runCommand([resolve(appDirectory, 'scripts/nuxt-frontend.mjs')], appDirectory);
  // Transitional Vite entry remains executable until its explicit retirement.
  await runCommand([resolve(appDirectory, 'node_modules/vue-tsc/bin/vue-tsc.js'),
    '--noEmit', '--strict', '-p', resolve(appDirectory, 'tsconfig.pilot.json')], appDirectory);
  await runCommand([resolve(appDirectory, 'node_modules/vite/bin/vite.js'),
    'build', '--config', resolve(appDirectory, 'vite.pilot.config.mjs')], appDirectory);
  return { ...report, status: 'FRONTEND_CHECKS_PASSED', typecheck: 'PASSED', build: 'PASSED',
    runtimeOwnership: { status: ownership.status, boundaries: ownership.boundaries, sha256: ownership.sha256 },
    uiComponents:{status:components.status,files:components.files,instances:components.instances,exceptions:components.exceptions},
    notice: 'Nuxt严格类型、实际静态产物和旧Vue/Vite兼容检查通过；业务、持久化、真机与用户验收需独立验证。' };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.some(arg => arg !== '--require-pilot')) fail('UNKNOWN_ARGUMENT', '只支持--require-pilot参数。');
    console.log(JSON.stringify(await checkFrontendStack({ requirePilot: args.includes('--require-pilot') }), null, 2));
  } catch (error) {
    console.error(JSON.stringify({ status: 'FAILED', code: error.code ?? 'FRONTEND_CHECK_ERROR', message: error.message }));
    process.exitCode = 1;
  }
}
