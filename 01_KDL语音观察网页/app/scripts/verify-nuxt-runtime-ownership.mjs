import { readFile, readdir, access } from 'node:fs/promises';
import { resolve, relative, dirname, extname, isAbsolute, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import ts from 'typescript';
import { parse } from '@vue/compiler-sfc';
import { appRoot, ensureNoLinks } from './files.mjs';

// A module's presence in this closure does not execute it. This allowlist names
// retained contracts/effects individually; it never permits another old owner.
const groups = {
  sharedInterview: ['contracts/interview-question-bank.ts','contracts/interview-stream-contracts.ts'],
  sharedAccounts: ['contracts/teacher-account-contracts.ts'],
  sharedTgmd: ['contracts/tgmd-contracts.ts', 'contracts/tgmd-collaboration-contracts.ts'],
  contracts: ['data/audio-cleanup-contract.mjs','data/capture-cancellation.mjs','data/contract.mjs','data/delivery-contract-v14.mjs','data/domain.mjs','data/value.mjs','data/zip-archive.mjs',
    'data/generated/audio-index.mjs','data/generated/formats.mjs','data/generated/invariants.mjs','data/generated/ledger-snapshot.mjs','data/generated/schema.mjs',
    'data/generated/v14/audio-index.mjs','data/generated/v14/invariants.mjs','data/generated/v14/ledger-snapshot.mjs','data/generated/v14/observation-local.mjs'],
  domain: ['fusion/evidence-coverage.mjs','fusion/guidance-catalog.mjs','fusion/guidance-prompts.mjs','fusion/interview-document.mjs','fusion/interview-session.mjs','fusion/observation-guidance.mjs',
    'fusion/online-evidence.mjs','fusion/online-material-source.mjs','fusion/processing-progress.mjs','fusion/record-grammar.mjs','fusion/result-view.mjs','fusion/source-event.mjs'],
  integrity: ['fusion/online-material-export.mjs'],
  effects: ['frontend/brand-asset.js','frontend/components.js','frontend/fusion-player-transition.js','frontend/fusion-touch.js','frontend/history-popover-motion.js','frontend/interaction-motion.js',
    'frontend/interaction-tokens.js','frontend/interview-motion.js','frontend/letter-flight.js','frontend/m021-capture-rules.js','frontend/m021-paint.js','frontend/m021-pigment-mesh.js','frontend/motion-tokens.js','frontend/screen-motion.js','frontend/transcription-failure-message.js'],
  lockProtocol: ['frontend/local-capture-lock.js','recording/media-owner-protocol.mjs',
    // The two shared control modules only deny new admission and retain a local
    // profile inventory. They never execute an old recorder, store or controller.
    'data/browser-write-intent.mjs','data/browser-participant-roster.mjs'],
  styles: ['tokens','styles','observation','interaction','m011','fixed-layout','m012','m014','m015','m016','m017','m018','m019','m021','fusion-workspace','fusion-mobile','fusion-card-portal','fusion-card-review','fusion-processing','fusion-coverage','fusion-touch','online-classroom','interview','online-reading-layout','single-screen'].map(name=>'frontend/'+name+'.css'),
  assets: ['frontend/assets/kdl-logo-hd.png'],
};
const retained = new Map(Object.entries(groups).flatMap(([group,files])=>files.map(file=>[file,group])));
const packages = new Set(['vue','pinia','#app','#imports','reka-ui','fflate']);
const forbiddenOwners = new Set(['frontend/online-observation-bridge.js','frontend/fusion-workspace.js','frontend/interview-panel.js','frontend/online-guidance.js','frontend/fusion-class-settings.js',
  'frontend/local-session-service.js','frontend/local-recording-service.js','frontend/local-transcription-service.js','frontend/local-capture-controller.js','frontend/local-transcription-controller.js',
  'frontend/m021-real-controller.js','frontend/m021-export-controller.js','frontend/fusion-live-controller.js','frontend/record-revision-controller.js','frontend/m021-workspace.js','frontend/m021-recorder.js',
  'frontend/online-material-sync.js','frontend/online-interviews.js','frontend/fusion-portal-store.js','fusion/close-class.mjs','fusion/api-client.mjs','fusion/derived-store.mjs','fusion/sync-coordinator.mjs',
  'data/indexeddb-store.mjs','data/observation-service.mjs','data/session-navigation.mjs','data/ledger-export.mjs','data/audio-export.mjs','data/export-confirmation.mjs','data/audio-cleanup.mjs',
  'transcription/coordinator.mjs','transcription/http-client.mjs','transcription/task-store.mjs','storage/interview-store.mjs','recording/media-recorder.mjs','recording/prepared-microphone.mjs',
  'data/legacy-write-fence.mjs']);
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
function fail(code,message) { throw Object.assign(Error(message),{code}); }
async function exists(file) { try{await access(file);return true;}catch(error){if(error.code==='ENOENT')return false;throw error;} }
async function filesBelow(directory, root) {
  if (!await exists(directory)) return [];
  await ensureNoLinks(root,directory);const files=[];
  for(const entry of await readdir(directory,{withFileTypes:true})){const file=resolve(directory,entry.name);await ensureNoLinks(root,file);if(entry.isDirectory())files.push(...await filesBelow(file,root));else if(/\.(?:ts|js|mjs|vue)$/.test(file)&&!file.endsWith('.d.ts')&&!/\.server\.(?:ts|js|mjs)$/.test(file))files.push(file);}
  return files.sort();
}

/** Read-only AST inspection. No application module, supplier, browser or database
 * is imported. sourceOverrides exists solely for mutation-free analyzer tests. */
export async function inspectNuxtRuntimeOwnership({ appDirectory=appRoot, entries, sourceOverrides=new Map() }={}) {
  const root=resolve(appDirectory),pilot=resolve(root,'frontend-pilot'),app=resolve(pilot,'app');
  const name=file=>relative(root,file).split(sep).join('/');
  const read=async file=>sourceOverrides.has(name(file))?Buffer.from(sourceOverrides.get(name(file))):readFile(file);
  const available=async file=>sourceOverrides.has(name(file))||exists(file);
  const roots=entries?entries.map(file=>resolve(root,file)):[resolve(app,'app.vue'),...await filesBelow(resolve(app,'plugins'),root),...await filesBelow(resolve(app,'pages'),root),...await filesBelow(resolve(app,'middleware'),root),resolve(app,'assets/pilot-entry.css')];
  const visited=new Map(),edges=[],external=new Set();
  async function resolveImport(from,specifier) {
    let file;
    if(specifier==='reka-ui'&&!name(from).startsWith('frontend-pilot/src/ui/'))fail('NUXT_REKA_OUTSIDE_UI',`${name(from)}必须通过公共UI层使用Reka`);
    // Vite emits this strictly typed worklet as an independent browser asset.
    // Audit the actual TS dependency, never skip its closure because of a query.
    if(specifier.endsWith('.ts?worker&url'))specifier=specifier.slice(0,-'?worker&url'.length);
    if(specifier.startsWith('.'))file=resolve(dirname(from),specifier);
    else if(specifier.startsWith('~/')||specifier.startsWith('@/'))file=resolve(app,specifier.slice(2));
    else if(specifier.startsWith('~~/')||specifier.startsWith('@@/'))file=resolve(pilot,specifier.slice(3));
    else {if(!packages.has(specifier))fail('NUXT_RUNTIME_EXTERNAL_UNREVIEWED',`${name(from)}引用了未登记的运行依赖${specifier}`);external.add(specifier);return null;}
    const suffix=relative(root,file);if(isAbsolute(suffix)||suffix==='..'||suffix.startsWith('..'+sep))fail('NUXT_RUNTIME_OUTSIDE_ROOT',`${name(from)}的依赖超出app目录`);
    if(!await available(file)){let resolved;for(const extension of ['.ts','.vue','.js','.mjs','/index.ts'])if(await available(file+extension)){resolved=file+extension;break;}if(!resolved)fail('NUXT_RUNTIME_DEPENDENCY_MISSING',`${name(from)}的依赖不存在：${specifier}`);file=resolved;}
    return file;
  }
  async function add(from,specifier,kind) {
    const file=await resolveImport(from,specifier);if(!file)return;
    if(file.endsWith('.d.ts'))fail('NUXT_RUNTIME_DECLARATION_IMPORTED',`${name(from)}将类型声明当成运行模块`);
    edges.push({from:name(from),to:name(file),kind});await walk(file);
  }
  async function walk(file) {
    const local=name(file);if(visited.has(local))return;await ensureNoLinks(root,file,{allowMissing:sourceOverrides.has(local)});
    if(forbiddenOwners.has(local))fail('NUXT_RETIRED_RUNTIME_OWNER',`Nuxt运行闭包重新接入旧负责方：${local}`);
    const category=local.startsWith('frontend-pilot/')?'typescript-vue':retained.get(local);
    if(!category)fail('NUXT_RUNTIME_DEPENDENCY_UNREVIEWED',`Nuxt运行闭包出现未登记依赖：${local}`);
    const bytes=await read(file);visited.set(local,{path:local,sha256:digest(bytes),category});
    if(extname(file)==='.css') {
      const source=bytes.toString('utf8').replace(/\/\*[\s\S]*?\*\//g,'');
      for(const match of source.matchAll(/@import\s+(?:url\(\s*)?['"]([^'"]+)['"]/g))await add(file,match[1],'style');
      return;
    }
    if(!/\.(?:ts|js|mjs|vue)$/.test(file))return;
    let source=bytes.toString('utf8');
    if(file.endsWith('.vue')){const parsed=parse(source,{filename:file});if(parsed.errors.length)fail('NUXT_RUNTIME_PARSE_FAILED',`${local}不能解析`);source=[parsed.descriptor.script?.content,parsed.descriptor.scriptSetup?.content].filter(Boolean).join('\n');}
    const ast=ts.createSourceFile(file,source,ts.ScriptTarget.Latest,true,ts.ScriptKind.TS),imports=[],rootFactories=new Set(['createApp','createSSRApp']),vueNamespaces=new Set();
    function visit(node) {
      if(ts.isImportDeclaration(node)&&!node.importClause?.isTypeOnly) {
        const binding=node.importClause?.namedBindings;
        if(binding&&ts.isNamedImports(binding)&&!node.importClause.name&&binding.elements.length&&binding.elements.every(item=>item.isTypeOnly))return;
        if(node.moduleSpecifier.text==='vue'&&binding){if(ts.isNamespaceImport(binding))vueNamespaces.add(binding.name.text);else for(const item of binding.elements)if(!item.isTypeOnly&&['createApp','createSSRApp'].includes(item.propertyName?.text??item.name.text))fail('NUXT_DUPLICATE_VUE_ROOT',`${local}接入了额外Vue应用工厂`);}
        if(node.moduleSpecifier.text.endsWith('/fusion/online-material-export.mjs')&&(!binding||!ts.isNamedImports(binding)||binding.elements.some(item=>!item.isTypeOnly&&(item.propertyName?.text??item.name.text)!=='verifyMaterialAudio')))
          fail('NUXT_RETIRED_RUNTIME_OWNER',`${local}接入了旧资料导出负责方，只有共用原音核验函数可保留`);
        imports.push([node.moduleSpecifier.text,'static']);
      } else if(ts.isExportDeclaration(node)&&!node.isTypeOnly&&node.moduleSpecifier) {
        if(node.exportClause&&ts.isNamedExports(node.exportClause)&&node.exportClause.elements.length&&node.exportClause.elements.every(item=>item.isTypeOnly))return;
        if(node.moduleSpecifier.text==='vue'&&(!node.exportClause||!ts.isNamedExports(node.exportClause)||node.exportClause.elements.some(item=>['createApp','createSSRApp'].includes(item.propertyName?.text??item.name.text))))fail('NUXT_DUPLICATE_VUE_ROOT',`${local}重新导出了额外Vue应用工厂`);
        imports.push([node.moduleSpecifier.text,'re-export']);
      } else if(ts.isImportEqualsDeclaration(node)&&!node.isTypeOnly) {
        if(!ts.isExternalModuleReference(node.moduleReference)||!node.moduleReference.expression||!ts.isStringLiteral(node.moduleReference.expression))fail('NUXT_DYNAMIC_RUNTIME_UNRESOLVED',`${local}包含无法静态核对的模块赋值`);
        imports.push([node.moduleReference.expression.text,'static']);
      } else if(ts.isCallExpression(node)) {
        if(node.expression.kind===ts.SyntaxKind.ImportKeyword){const target=node.arguments[0];if(!target||!(ts.isStringLiteral(target)||ts.isNoSubstitutionTemplateLiteral(target)))fail('NUXT_DYNAMIC_RUNTIME_UNRESOLVED',`${local}包含无法静态核对的动态加载`);imports.push([target.text,'dynamic']);}
        const callee=node.expression;
        if(ts.isIdentifier(callee)&&rootFactories.has(callee.text)||ts.isPropertyAccessExpression(callee)&&ts.isIdentifier(callee.expression)&&vueNamespaces.has(callee.expression.text)&&['createApp','createSSRApp'].includes(callee.name.text))fail('NUXT_DUPLICATE_VUE_ROOT',`${local}试图创建额外Vue应用`);
        if(ts.isElementAccessExpression(callee)&&ts.isIdentifier(callee.expression)&&vueNamespaces.has(callee.expression.text)&&callee.argumentExpression&&ts.isStringLiteral(callee.argumentExpression)&&['createApp','createSSRApp'].includes(callee.argumentExpression.text))fail('NUXT_DUPLICATE_VUE_ROOT',`${local}试图创建额外Vue应用`);
        if(ts.isIdentifier(callee)&&['require','eval'].includes(callee.text))fail('NUXT_DYNAMIC_RUNTIME_UNRESOLVED',`${local}包含未登记的动态执行入口`);
      } else if(ts.isNewExpression(node)&&ts.isIdentifier(node.expression)) {
        if(node.expression.text==='Function')fail('NUXT_DYNAMIC_RUNTIME_UNRESOLVED',`${local}包含未登记的动态执行入口`);
        if(node.expression.text==='URL'&&node.arguments?.length===2&&ts.isStringLiteral(node.arguments[0])&&node.arguments[0].text.startsWith('.'))imports.push([node.arguments[0].text,'asset']);
      }
      if(ts.isPropertyAccessExpression(node)&&ts.isIdentifier(node.expression)&&vueNamespaces.has(node.expression.text)&&['createApp','createSSRApp'].includes(node.name.text))fail('NUXT_DUPLICATE_VUE_ROOT',`${local}接入了额外Vue应用工厂`);
      if(ts.isElementAccessExpression(node)&&ts.isIdentifier(node.expression)&&vueNamespaces.has(node.expression.text)&&node.argumentExpression&&ts.isStringLiteral(node.argumentExpression)&&['createApp','createSSRApp'].includes(node.argumentExpression.text))fail('NUXT_DUPLICATE_VUE_ROOT',`${local}接入了额外Vue应用工厂`);
      ts.forEachChild(node,visit);
    }
    visit(ast);for(const [specifier,kind]of imports)await add(file,specifier,kind);
  }
  for(const entry of roots)await walk(entry);
  const files=[...visited.values()].sort((a,b)=>a.path.localeCompare(b.path)),manifest=Object.fromEntries(files.map(row=>[row.path,row.sha256]));
  return{status:'NUXT_RUNTIME_SINGLE_OWNER',entries:roots.map(name),sourceFiles:files.length,sha256:digest(JSON.stringify(manifest)),files,edges,external:[...external].sort(),
    boundaries:{retiredOwners:0,extraVueRoots:0,typeOnlyImports:'excluded',declarations:'excluded',runtimeExecution:'none',retainedViteEntry:'frontend-pilot/src/main.ts is a separate entry; never in the Nuxt client closure',legacyHelpers:'explicit allowlist; contracts, domain rules, effects, assets and lock protocol'}};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href) {
  try{const report=await inspectNuxtRuntimeOwnership();console.log(JSON.stringify(report,null,2));}
  catch(error){console.error(JSON.stringify({status:'FAILED',code:error.code??'NUXT_RUNTIME_CHECK_FAILED',message:error.message}));process.exitCode=1;}
}
