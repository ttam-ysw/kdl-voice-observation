import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, realpath, readdir, symlink, cp } from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath, pathToFileURL } from 'node:url';
const helper=process.env.CO_CREATION_UI_HELPER || fileURLToPath(new URL('../skills/co-creation-workflow/scripts/ui-resources.mjs',import.meta.url));
const { projectContext, readDesignGuidance, searchResources, resolveResources, exportResources, recordUsage, main } = await import(pathToFileURL(helper).href);
const hash=value=>createHash('sha256').update(value).digest('hex');
const writeJson=(file,value)=>writeFile(file,JSON.stringify(value,null,2)+'\n');
async function fixture(t,{stateName='共创',configured=true}={}){
  const parent=await realpath(os.tmpdir()),temp=await mkdtemp(path.join(parent,'co-ui-resource-test-'));
  t.after(async()=>{const actual=await realpath(temp);assert.equal(path.dirname(actual),parent);assert.ok(path.basename(actual).startsWith('co-ui-resource-test-'));await rm(actual,{recursive:true,force:true});});
  const root=path.join(temp,'project');await mkdir(root);const state=path.join(root,stateName);await mkdir(state);
  const workflow={revision:7,project:{id:'fixture',root},currentGoal:{id:'M_TEST',stage:'IMPLEMENTING'}};
  const workflowPath=path.join(state,'workflow.json');await writeJson(workflowPath,workflow);
  const library=path.join(root,'library');await mkdir(library);
  const sources={'button.js':"import './shared.js'; export const button=1;",'shared.js':'export const shared=1;', 'motion.js':'export const motion=1;', 'tokens.css':"@import url('./extra.css');",'extra.css':':root{--blue:#155eef}', 'logo.png':'synthetic-not-real-png','unused.js':'unused'};
  const files=[];for(const [name,code] of Object.entries(sources)){await writeFile(path.join(library,name),code);files.push({name,path:name,sha256:hash(code)});}
  const manifest={buildSha256:'fixture-v1',files};await writeJson(path.join(library,'来源清单.json'),manifest);
  const index={schema:'co-creation-ui-index/v1',buildSha256:'fixture-v1',styles:['tokens.css'],brandFiles:['logo.png'],resources:[
    {id:'button',title:'按钮',category:'static',summary:'generic button',files:['button.js'],dependencies:[],tags:['表单']},
    {id:'motion',title:'动画',category:'motion',files:['motion.js'],dependencies:[],tags:['动效']},
    {id:'brand',title:'品牌',category:'static',brand:'TEST',files:['logo.png'],dependencies:[]},
  ]};await writeJson(path.join(library,'资源索引.json'),index);
  const binding={id:'fixture',root:'library',allowBrand:false,allowExternal:false,categories:['static','motion'],pin:{buildSha256:manifest.buildSha256,manifestSha256:hash(await readFile(path.join(library,'来源清单.json'))),indexSha256:hash(await readFile(path.join(library,'资源索引.json')))}};
  const config={schema:'co-creation-ui-resources/v1',projectRoot:root,enabled:true,libraries:[binding]};const configPath=path.join(state,'ui-resources.json');if(configured)await writeJson(configPath,config);
  return {temp,root,state,stateName,workflow,workflowPath,library,index,manifest,binding,config,configPath,save:()=>writeJson(configPath,config),opts:{projectRoot:root,library:'fixture'}};
}
test('read-only discovery does not create configuration or workflow for an unconfigured project',async t=>{
  const f=await fixture(t,{configured:false});const before=await readFile(f.workflowPath);const result=await searchResources({projectRoot:f.root});assert.equal(result.status,'NOT_CONFIGURED');assert.equal(result.continueWithoutLibrary,true);assert.deepEqual(await readFile(f.workflowPath),before);assert.deepEqual(await readdir(f.state),['workflow.json']);
  const empty=path.join(f.temp,'empty');await mkdir(empty);assert.equal((await searchResources({projectRoot:empty})).status,'NOT_CONFIGURED');assert.deepEqual(await readdir(empty),[]);
});
test('disabled configuration and missing library allow independent work',async t=>{
  const f=await fixture(t);f.config.enabled=false;await f.save();assert.equal((await searchResources(f.opts)).status,'DISABLED');f.config.enabled=true;f.binding.root='missing';await f.save();const result=await searchResources(f.opts);assert.equal(result.continueWithoutLibrary,true);assert.equal(result.unavailable[0].status,'LIBRARY_MISSING');
});
test('search is compact and category/query scoped, supports context cache',async t=>{
  const f=await fixture(t);const options={...f.opts,category:'static',query:'表单'};const found=await searchResources(options);assert.deepEqual(found.resources.map(item=>item.id),['button']);assert.equal(found.resources[0].source,undefined);assert.equal((await searchResources({...options,knownHash:found.contextHash})).status,'UNCHANGED');assert.equal((await searchResources({...options,query:'missing',knownHash:found.contextHash})).continueWithoutLibrary,true);
});
async function addDesignGuidance(f) {
  await mkdir(path.join(f.root,'design'));
  await writeFile(path.join(f.root,'design/rules.md'),'# Project page rules\n\nUse the existing typography, spacing and state colors.\n');
  await writeFile(path.join(f.root,'design/rejected.md'),'# Classroom review still needs improvement\n\nUSER FEEDBACK: this layout is not accepted.\n');
  f.config.designGuidance={schema:'co-creation-ui-design-guidance/v1',rulesRef:'design/rules.md',examplesRefs:['design/rejected.md']};
  await f.save();
}
test('design discovery is read-only and does not initialize or inherit project rules',async t=>{
  const f=await fixture(t,{configured:false});const before=await readFile(f.workflowPath);
  assert.equal((await readDesignGuidance(f.opts)).status,'NOT_CONFIGURED');
  assert.deepEqual(await readdir(f.state),['workflow.json']);assert.deepEqual(await readFile(f.workflowPath),before);
  const empty=path.join(f.temp,'empty-design');await mkdir(empty);
  assert.equal((await readDesignGuidance({projectRoot:empty})).status,'NOT_CONFIGURED');assert.deepEqual(await readdir(empty),[]);
});
test('legacy projects without design guidance keep resource resolution available',async t=>{
  const f=await fixture(t,{stateName:'.co-creation'});const before=await readFile(f.workflowPath);
  assert.equal((await readDesignGuidance(f.opts)).status,'NO_DESIGN_GUIDANCE');
  assert.equal((await searchResources(f.opts)).designGuidance.status,'NO_DESIGN_GUIDANCE');
  assert.ok((await resolveResources({...f.opts,ids:['button']})).files.length);
  assert.deepEqual(await readFile(f.workflowPath),before);
});
test('design command returns traceable local rules and examples without approval or file mutation',async t=>{
  const f=await fixture(t);await addDesignGuidance(f);
  const before=await readFile(f.workflowPath),configBefore=await readFile(f.configPath);
  const result=await main(['design','--project-root',f.root]);
  assert.equal(result.status,'READY');assert.deepEqual(result.references.map(item=>item.role),['rules','example']);
  for(const item of result.references){assert.equal(item.source,path.join(f.root,item.ref));assert.equal(item.sha256,hash(await readFile(item.source)));assert.equal(item.content,undefined);}
  assert.equal(result.accepted,undefined);assert.equal(result.baselinePromoted,undefined);
  assert.deepEqual(await readFile(f.workflowPath),before);assert.deepEqual(await readFile(f.configPath),configBefore);
  const selected=await readDesignGuidance({...f.opts,query:'classroom'});assert.equal(selected.references.length,2);
  assert.deepEqual((await readDesignGuidance({...f.opts,query:'different'})).references.map(item=>item.role),['rules']);
});
test('changing page or style rules invalidates both design and resource discovery caches',async t=>{
  const f=await fixture(t);await addDesignGuidance(f);
  const design=await readDesignGuidance(f.opts),found=await searchResources(f.opts);
  assert.equal((await readDesignGuidance({...f.opts,knownHash:design.contextHash})).status,'UNCHANGED');
  assert.equal((await searchResources({...f.opts,knownHash:found.contextHash})).status,'UNCHANGED');
  await writeFile(path.join(f.root,'design/rules.md'),'# Project page rules\n\nUpdated operation hierarchy and typography.\n');
  assert.notEqual((await readDesignGuidance({...f.opts,knownHash:design.contextHash})).contextHash,design.contextHash);
  const refreshed=await searchResources({...f.opts,knownHash:found.contextHash});assert.equal(refreshed.status,'READY');assert.notEqual(refreshed.contextHash,found.contextHash);
  assert.deepEqual(refreshed.resources.map(item=>item.id),found.resources.map(item=>item.id));
});
test('invalid or missing design references do not bypass containment or block ordinary resources',async t=>{
  const f=await fixture(t);await addDesignGuidance(f);
  for(const [ref,code]of [['../outside.md','PATH_OUTSIDE_ROOT'],[path.join(f.temp,'outside.md'),'RELATIVE_PATH_REQUIRED'],['design/missing.md','FILE_MISSING'],['design/rules.js','DESIGN_MARKDOWN_REQUIRED']]){
    f.config.designGuidance.rulesRef=ref;await f.save();const result=await readDesignGuidance(f.opts);assert.equal(result.status,'UNAVAILABLE');assert.equal(result.code,code);assert.deepEqual(result.references,[]);
    const found=await searchResources(f.opts);assert.equal(found.status,'READY');assert.equal(found.resources.length,3);assert.equal(found.designGuidance.status,'UNAVAILABLE');
  }
  f.config.designGuidance={schema:'unknown',rulesRef:'design/rules.md'};await f.save();assert.equal((await readDesignGuidance(f.opts)).code,'INVALID_DESIGN_GUIDANCE');
});
test('design references reject redirected paths and respect disabled project configuration',async t=>{
  const f=await fixture(t);await addDesignGuidance(f);
  const outside=path.join(f.temp,'outside-design');await mkdir(outside);await writeFile(path.join(outside,'rules.md'),'# Outside project');
  await symlink(outside,path.join(f.root,'redirect-design'),process.platform==='win32'?'junction':'dir');
  f.config.designGuidance.rulesRef='redirect-design/rules.md';await f.save();assert.equal((await readDesignGuidance(f.opts)).code,'PATH_REDIRECTED');
  f.config.enabled=false;await f.save();assert.equal((await readDesignGuidance(f.opts)).status,'DISABLED');
});
test('resolve closes JS and CSS dependencies, skips unrelated changed source',async t=>{
  const f=await fixture(t);await writeFile(path.join(f.library,'unused.js'),'changed unrelated');const result=await resolveResources({...f.opts,ids:['button']});assert.deepEqual(new Set(result.files.map(file=>file.name)),new Set(['button.js','shared.js','tokens.css','extra.css']));
});
test('selected source corruption is refused and not repinned',async t=>{
  const f=await fixture(t);const before=await readFile(f.configPath);await writeFile(path.join(f.library,'shared.js'),'changed');await assert.rejects(resolveResources({...f.opts,ids:['button']}),/SOURCE_HASH_MISMATCH/);assert.deepEqual(await readFile(f.configPath),before);
});
test('manifest or index drift is refused before reuse',async t=>{
  const f=await fixture(t);await writeFile(path.join(f.library,'资源索引.json'),JSON.stringify({...f.index,title:'changed'}));await assert.rejects(searchResources(f.opts),/PIN_MISMATCH/);await writeJson(path.join(f.library,'资源索引.json'),f.index);f.manifest.files[0].sha256=hash('other');await writeJson(path.join(f.library,'来源清单.json'),f.manifest);await assert.rejects(searchResources(f.opts),/PIN_MISMATCH/);
});
test('brand disabled by default; explicit brand permission allows hash-checked export',async t=>{
  const f=await fixture(t);await assert.rejects(resolveResources({...f.opts,ids:['brand']}),/BRAND_NOT_ALLOWED/);f.binding.allowBrand=true;await f.save();assert.ok((await resolveResources({...f.opts,ids:['brand']})).files.some(file=>file.name==='logo.png'));
});
test('brand file guard also applies to an unbranded resource with a branded dependency',async t=>{
  const f=await fixture(t);f.index.resources[0].files.push('logo.png');await writeJson(path.join(f.library,'资源索引.json'),f.index);f.binding.pin.indexSha256=hash(await readFile(path.join(f.library,'资源索引.json')));await f.save();await assert.rejects(resolveResources({...f.opts,ids:['button']}),/BRAND_FILE_NOT_ALLOWED/);
});
test('library category policy applies to selected resources',async t=>{
  const f=await fixture(t);f.binding.categories=['static'];await f.save();assert.equal((await searchResources({...f.opts,category:'motion'})).resources.length,0);await assert.rejects(resolveResources({...f.opts,ids:['motion']}),/CATEGORY_NOT_ALLOWED/);
});
test('absolute root mandatory; copied config/workflow and two state folders rejected',async t=>{
  await assert.rejects(projectContext('relative'),/ABSOLUTE_PROJECT_ROOT_REQUIRED/);const f=await fixture(t);f.config.projectRoot=f.temp;await f.save();await assert.rejects(searchResources(f.opts),/CONFIG_PROJECT_ROOT_MISMATCH/);f.config.projectRoot=f.root;await f.save();f.workflow.project.root=f.temp;await writeJson(f.workflowPath,f.workflow);await assert.rejects(searchResources(f.opts),/PROJECT_ROOT_MISMATCH/);await mkdir(path.join(f.root,'.co-creation'));await assert.rejects(searchResources(f.opts),/AMBIGUOUS_STATE_DIRECTORY/);
});
test('legacy state directory reused without new directory or workflow writes',async t=>{
  const f=await fixture(t,{stateName:'.co-creation'});const before=await readFile(f.workflowPath);assert.equal((await searchResources(f.opts)).resources.length,3);await assert.rejects(readdir(path.join(f.root,'共创')),/ENOENT/);assert.deepEqual(await readFile(f.workflowPath),before);
});
test('different projects never inherit binding; external shared library requires explicit permission',async t=>{
  const f=await fixture(t),other=path.join(f.temp,'other');await mkdir(other);assert.equal((await searchResources({projectRoot:other})).status,'NOT_CONFIGURED');await mkdir(path.join(other,'共创'));const binding={...f.binding,root:f.library};const config={...f.config,projectRoot:other,libraries:[binding]};await writeJson(path.join(other,'共创/ui-resources.json'),config);await assert.rejects(searchResources({projectRoot:other}),/EXTERNAL_LIBRARY_NOT_AUTHORIZED/);binding.allowExternal=true;await writeJson(path.join(other,'共创/ui-resources.json'),config);assert.equal((await searchResources({projectRoot:other})).resources.length,3);
});
test('exports selected closure into a new project folder and refuses overwrite/traversal/state',async t=>{
  const f=await fixture(t),options={...f.opts,ids:['button']};const result=await exportResources({...options,out:'src/vendor/v1'});assert.equal(result.fileCount,4);assert.equal(await readFile(path.join(result.directory,'button.js'),'utf8'),await readFile(path.join(f.library,'button.js'),'utf8'));await assert.rejects(exportResources({...options,out:'src/vendor/v1'}),/DESTINATION_EXISTS/);await assert.rejects(exportResources({...options,out:'../escape'}),/PATH_OUTSIDE_ROOT/);await assert.rejects(exportResources({...options,out:'library/new'}),/CANNOT_EXPORT_INTO_BASELINE/);await assert.rejects(exportResources({...options,out:'共创/assets'}),/CANNOT_EXPORT_INTO_STATE/);
});
test('symlink/junction destination escapes and state redirects are rejected',async t=>{
  const f=await fixture(t);const outside=path.join(f.temp,'outside');await mkdir(outside);await symlink(outside,path.join(f.root,'redirect'),process.platform==='win32'?'junction':'dir');await assert.rejects(exportResources({...f.opts,ids:['button'],out:'redirect/export'}),/PATH_REDIRECTED/);
  const root=path.join(f.temp,'redirected-project');await mkdir(root);await symlink(f.state,path.join(root,'共创'),process.platform==='win32'?'junction':'dir');await assert.rejects(projectContext(root),/STATE_PATH_REDIRECTED/);
});
test('usage receipts append hashes and evidence without changing workflow or acceptance',async t=>{
  const f=await fixture(t);await writeFile(path.join(f.root,'target.js'),'adapted implementation');await writeFile(path.join(f.root,'check.json'),'synthetic evidence');await writeJson(path.join(f.root,'usage.json'),{goalId:'M_TEST',targets:['target.js'],adjustments:['adapted'],verificationRefs:['check.json']});const before=await readFile(f.workflowPath);const one=await recordUsage({...f.opts,ids:['button'],usage:'usage.json'}),two=await recordUsage({...f.opts,ids:['button'],usage:'usage.json'});assert.notEqual(one.ref,two.ref);const receipt=JSON.parse(await readFile(path.join(f.root,one.ref),'utf8'));assert.equal(receipt.targets[0].sha256,hash('adapted implementation'));assert.equal(receipt.verificationRefs[0].sha256,hash('synthetic evidence'));assert.equal(receipt.goalId,'M_TEST');assert.deepEqual(await readFile(f.workflowPath),before);assert.equal(receipt.accepted,undefined);
});
test('usage refuses foreign goal, missing evidence, external paths and baseline-as-target',async t=>{
  const f=await fixture(t);await writeFile(path.join(f.root,'target.js'),'target');const usage={goalId:'OTHER',targets:['target.js']};const input=path.join(f.root,'usage.json');await writeJson(input,usage);const options={...f.opts,ids:['button'],usage:'usage.json'};await assert.rejects(recordUsage(options),/GOAL_ID_MISMATCH/);delete usage.goalId;usage.verificationRefs=['missing.json'];await writeJson(input,usage);await assert.rejects(recordUsage(options),/FILE_MISSING/);usage.verificationRefs=[];usage.targets=['../outside'];await writeJson(input,usage);await assert.rejects(recordUsage(options),/PATH_OUTSIDE_ROOT/);usage.targets=['library/button.js'];await writeJson(input,usage);await assert.rejects(recordUsage(options),/BASELINE_IS_NOT_IMPLEMENTATION/);
});
test('bundled helper remains standalone outside repository and installed cwd',async t=>{
  const f=await fixture(t);const installed=path.join(f.temp,'plugin');await mkdir(installed);await cp(helper,path.join(installed,'ui-resources.mjs'));const {stdout}=await promisify(execFile)(process.execPath,[path.join(installed,'ui-resources.mjs'),'search','--project-root',f.root,'--query','按钮'],{cwd:os.tmpdir()});assert.deepEqual(JSON.parse(stdout).resources.map(item=>item.id),['button']);
});
test('unsupported bare/computed imports are reported, not silently exported as complete',async t=>{
  const f=await fixture(t);
  for(const [code,expected]of [["import x from 'framework';",/UNSUPPORTED_IMPORT/],["const name='x'; import(name);",/COMPUTED_IMPORT/]]){
    await writeFile(path.join(f.library,'button.js'),code);f.manifest.files.find(item=>item.name==='button.js').sha256=hash(code);await writeJson(path.join(f.library,'来源清单.json'),f.manifest);f.binding.pin.manifestSha256=hash(await readFile(path.join(f.library,'来源清单.json')));await f.save();await assert.rejects(resolveResources({...f.opts,ids:['button']}),expected);
  }
});
