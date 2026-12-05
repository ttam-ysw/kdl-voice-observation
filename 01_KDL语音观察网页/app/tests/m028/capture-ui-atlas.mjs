import {mkdir,writeFile,readFile} from 'node:fs/promises';
import {resolve} from 'node:path';

export async function captureAtlas({page,context,origin,output,tick}){
 const entries=[];await mkdir(resolve(output,'screens'),{recursive:true});
 async function shot(id,title,parent,kind,entry,note='',scroll=null){
  await page.waitForTimeout(240);
  const images=[`screens/${id}.png`];await page.screenshot({path:resolve(output,images[0])});
  if(scroll&&await page.locator(scroll).count()){
   const extra=await page.locator(scroll).first().evaluate(n=>{if(n.scrollHeight-n.clientHeight<80)return false;n.scrollTop=n.scrollHeight;return true;});
   if(extra){await page.waitForTimeout(100);images.push(`screens/${id}-下部.png`);await page.screenshot({path:resolve(output,images[1])});await page.locator(scroll).first().evaluate(n=>n.scrollTop=0);}
  }
  entries.push({id,title,parents:parent?parent.split(','):[],kind,entry,note,images});
  await writeFile(resolve(output,'screens.json'),JSON.stringify(entries,null,2));
 }
 const close=async()=>{await page.keyboard.press('Escape');await page.waitForTimeout(160);};
 const dialog=()=>page.waitForFunction(()=>document.querySelector('[data-testid="fusion-dialog"]')?.dataset.morph==='open');
 const work=()=>page.waitForFunction(()=>document.querySelector('.m027-card-portal')?.dataset.entry==='settled');
 await shot('W01','工作台 · 进行中的课堂','A01','一级界面','打开智能工作台','当前新版主入口；课堂从左到右按创建时间排列。');
 await page.locator('[data-action="create"]').click();await shot('W02','创建课堂','W01,W04,W20','二级表单','点击「＋ 创建」','「创建并选人」直接保存，没有额外确认页。');await close();
 await page.locator('[data-action="objects"]').click();await shot('W03','候选对象管理','W01,W04,W20','二级表单','点击「对象」','保存和删除候选在本页直接执行；不会删除已开始课堂的记录。');await close();
 await page.locator('[data-action="create"]').click();await page.locator('#class-name').fill('足球 · 测试课堂');await page.locator('[data-panel-ok]').click();await work();
 await shot('W04','工作台 · 新课堂待选人','W02','一级界面的状态','创建课堂后','同一工作台的准备状态，不是独立第二套页面。');
 await page.locator('.candidate-card').first().click();await page.locator('.candidate-card').nth(1).click();
 await shot('W05','工作台 · 已选球员','W04','一级界面的状态','点击候选卡牌','点击 GO 后进入 O01；卡面平移缩小到标题右侧。');
 await page.locator('.class-card').filter({hasText:'虚构课堂'}).click();await work();
 await page.locator('[data-action="progress"]').click();await page.getByTestId('processing-dialog').waitFor();
 await shot('P01','课堂处理进度 · 待处理','W01','二级展开','点击「查看处理进度」','待处理、已处理、全部为同页筛选；点击记录进入 R01 或 R05。', '.fusion-processing-body');
 await page.getByTestId('processing-filter-all').click();await shot('P02','课堂处理进度 · 全部','P01','同页筛选状态','切换「全部」');await page.getByTestId('processing-close').click();
 await tick();
 await page.locator('.review-deck .subject-card').first().click();await page.waitForFunction(()=>document.querySelector('#subject-panel')?.dataset.morph==='open');
 await shot('W06','单个球员的观察记录','W01,W20','二级展开','点击球员卡片','点记录右侧三个点进入记录复核；「查看本课全部记录」进入观察页。','.records-panel .record-list');
 await page.locator('[data-action="close-subject"]').click();
 await page.locator('[data-action="continue"]').click();await page.getByTestId('observation-cue').waitFor();
 await page.getByTestId('guidance-phase').selectOption('P3');
 await shot('O01','观察页 · 记录与单条提醒','W05,W01,W06','一级界面','W05 的 GO / W01 的继续观察','目前标题右侧球员卡、精简提醒、原录音按钮的最新布局。');
 await page.getByTestId('guidance-more').click();await dialog();await shot('O02','观察提醒选项','O01','二级展开','点击提醒卡自己的三个点','与整个页面右上角菜单 O04 不同。选择暂停/本阶段不适用直接生效，没有再次确认。');
 await page.getByTestId('guidance-pause').click();await shot('O03','观察页 · 已暂停提醒','O01,O02','一级界面的状态','提醒选项 → 暂停提醒','可直接恢复提醒。');await page.getByTestId('guidance-resume').click();
 await page.evaluate(async()=>{const r=fixture.control.snapshot().sourceRecords.at(-1);await fixture.control.revoke(r.id,r.version);});
 await page.getByTestId('demo-settings').click();await dialog();await shot('O04','课堂与导出 · 全局菜单','O01,W01,W20','二级展开','点击页面最上方右侧三个点；工作台导出入口也复用此菜单','观察页进入时附带「已撤销」折叠。');
 await page.locator('.fusion-recovery summary').click();await shot('O05','已撤销记录展开','O04','二级界面内的折叠展开','展开「已撤销」','恢复按钮直接恢复原记录，没有独立确认框。','.fusion-dialog-body');await close();
 await page.getByTestId('finish-observation').click();await dialog();await shot('C01','结束观察确认','O01','确认界面','点击「结束观察」','确认对象：结束 O01 的本次课堂。确认后回到已结束课堂工作台 W20。');await page.getByTestId('cancel-finish').click();
 const first=await page.evaluate(()=>fixture.control.snapshot().sourceRecords[0].id);
 await page.getByTestId('details-'+first).click();await dialog();
 await shot('R01','原始记录详情 · 有拆分记录','O01,W06,P01,G02','二级展开 / 多入口共用','点击原始记录三个点或关联来源','记录检查默认折叠；子记录按钮进入 R05。','.fusion-review-body');
 await page.getByTestId('record-checks').locator('summary').click();
 await shot('R02','记录检查与拆分','R01','详情内的折叠展开','展开「记录检查与拆分」','不是独立确认页；保存检查、调整拆分、取消拆分均在此操作。','.fusion-review-body');
 await page.getByTestId('record-checks').locator('summary').click();
 await page.getByText('原文与记录',{exact:true}).click();await page.locator('#edit-record-text').scrollIntoViewIfNeeded();
 await shot('R03','原文、修订历史与修改','R01,R05','详情内的折叠展开','展开「原文与记录」','保存修订在当前详情直接执行；首次原文保留。');
 await page.locator('[data-testid^="review-child-"]').first().click();await dialog();
 await shot('R05','拆分子记录复核 / 确认判断','R01,P01,G02,W06','下一级复核界面','点击「复核这条记录」','确认对象：当前这条记录的对象、指标与证据方向。「确认判断」直接提交，不再另开确认框。','.fusion-review-body');
 const comparisons=page.locator('[data-testid^="model-answers-"]');
 if(await comparisons.count()){await comparisons.first().locator('summary').click();await comparisons.first().scrollIntoViewIfNeeded();await shot('R06','各题的模型回答','R05','复核内的折叠展开','展开「查看各题的模型回答」','逐项回答为只读核对材料。','.fusion-review-body');}
 if(await page.getByTestId('model-diagnostics').count()){
  await page.getByTestId('model-diagnostics').locator('summary').first().click();await page.getByTestId('model-diagnostics').scrollIntoViewIfNeeded();
  await shot('R07','未列为相关指标的模型回答','R05','复核内的折叠展开','展开其他模型回答','不是必须逐项确认的任务列表。');
  const item=page.locator('[data-testid^="diagnostic-"]').first();await item.locator('summary').click();await item.scrollIntoViewIfNeeded();await shot('R08','单项其他指标回答详情','R07','再一级折叠展开','展开一个指标','同一结构用于其余指标，按内容变化，不另外复制35套界面。');
 }
 await close();
 const ordinary=await page.evaluate(()=>fixture.control.snapshot().records.find(r=>!r.isDerived&&!r.children?.length&&!r.revoked&&r.judgments.length)?.id);
 if(ordinary){await page.getByTestId('details-'+ordinary).click();await dialog();await shot('R04','单条记录复核 · 未拆分','O01,W06,P01,G02','二级复核界面','点击未拆分记录三个点','R05 的原始单条记录版本；确认判断仍在本页直接提交。','.fusion-review-body');await close();}
 await page.getByTestId('edit-'+first).click();await page.getByTestId('record-text-input').waitFor();await shot('R09','快捷修改记录文字','O01','二级编辑界面','点击记录正文旁铅笔','右上角勾直接保存；首次原文保留。');await close();
 await page.getByTestId('back-workbench').click();await work();
 await page.locator('[data-action="coverage"]').click();await page.getByTestId('coverage-dialog').waitFor();
 await shot('G01','观察回顾 · 对象与35项指标','W01,W20','二级展开','点击「观察回顾」','对象和覆盖筛选属于本页控件；点击指标进入 G02。','.fusion-coverage-body');
 await page.getByTestId('coverage-cell-U009').click();await shot('G02','单项指标证据详情','G01','下一级展开','点击某项指标','包括来源、观察机会和证据充分判定；来源记录复用 R05。','.fusion-coverage-body');
 const disclosures=await page.locator('.fusion-coverage-body summary').allTextContents();
 for(const [label,id,title] of [['观察机会','G03','本课观察机会设置'],['本课证据充分判定','G04','本课证据充分判定']]){
  const exact=disclosures.find(s=>s.includes(label));if(!exact)continue;await page.getByText(exact,{exact:true}).click();await page.getByText(exact,{exact:true}).scrollIntoViewIfNeeded();await shot(id,title,'G02','详情内的表单 / 原位确认','展开「'+exact+'」',id==='G04'?'确认对象：本对象本项指标的本课证据充分性。填写理由后原位确认，没有独立确认弹窗。':'保存机会状态在本表单直接执行。','.fusion-coverage-body');
 }
 await page.getByTestId('coverage-back').click();
 await page.getByText('本课关注 · 全部指标',{exact:true}).click();await page.getByText('本课关注 · 全部指标',{exact:true}).scrollIntoViewIfNeeded();await shot('G05','本课关注指标设置','G01','回顾内的折叠展开','展开「本课关注」','保存关注项直接执行，不改变已有证据。','.fusion-coverage-body');
 await page.getByText('阶段历史',{exact:true}).click();await page.getByText('阶段历史',{exact:true}).scrollIntoViewIfNeeded();await shot('G06','阶段历史','G01','回顾内的折叠展开','展开「阶段历史」','只读历史，同一回顾页内展开。');await page.getByTestId('coverage-close').click();

 // Additional data states are injected into the same production presentation.
 await page.evaluate(async()=>{
  const {createM021Mock}=await import('./m021-mock.js');
  const {createFusionCardPortal}=await import('./fusion-card-portal.js');
  const {openFusionClassSettings}=await import('./fusion-class-settings.js');
  window.atlasMount=async(scenario)=>{
   const mock=createM021Mock({scenario,context:{observer:'虚构观察员',target:'7号、12号'},paintFlow:true});
   const observation={...mock,snapshot(){const s=mock.snapshot();s.records.forEach(r=>{r.rawText=r.rawText.replaceAll('学生','7号');if(r.editedText)r.editedText=r.editedText.replaceAll('学生','7号');});return s;},subscribe(fn){return mock.subscribe(()=>fn(observation.snapshot()));}};
   const snapshot=()=>{const s=fixture.control.snapshot(),o=observation.snapshot();return {...s,classTitle:'足球 · 传接球练习',ended:o.ended,records:o.records.map(r=>({...r,subjectNames:['7','12'],judgments:[],status:'awaiting_sync',statusText:'原文已保存 · 等待分析',canEdit:true,canReview:true})),sourceRecords:[],endReason:o.pending.length?'尚有待处理记录，请先完成处理。':''};};
   const control={...fixture.control,snapshot,observation,exportController:observation,subscribe(fn){return mock.subscribe(()=>fn(snapshot()));},destroy(){},end:()=>mock.end()};
   window.atlasMock=mock;window.atlasPortal=createFusionCardPortal({account:'虚构观察员',candidateRoster:['7','12'],candidateTones:{'7':'blue','12':'green'},classes:[{id:'atlas-only',title:'足球 · 传接球练习',selected:['7','12'],controller:control}],noticeText:'虚构课堂 · 界面图册示例',persist:async()=>{},createController:async()=>control,openController:async()=>control,onSettings:(controller,trigger,host,onClose,appendExtras)=>openFusionClassSettings({controller,trigger,host,onClose,appendExtras})});
  };
 });
 await page.evaluate(()=>atlasMount('manual'));await work();await page.locator('[data-action="continue"]').click();await page.getByTestId('record-button').waitFor();await page.getByTestId('manual-p4').scrollIntoViewIfNeeded();
 await shot('O08','观察页 · 转写未完成','O01','一级界面的异常状态','转写失败后显示待处理卡','同一正式录音组件，注入虚构失败状态；可手动输入、重试或重新录音。');
 await page.getByTestId('manual-p4').click();await page.getByTestId('record-text-input').waitFor();await shot('R10','手动输入首次原文','O08','二级补录表单','点击待处理卡「手动输入」','保存首次原文在此页直接提交。');await close();
 await page.getByTestId('retry-p4').click();await page.getByTestId('retry-confirm').waitFor();await shot('C02','重新识别确认','O08','确认界面','点击待处理卡「重试识别」','确认对象：对这条原音重新发起识别。截图未执行识别。');await close();
 await page.getByTestId('finish-observation').click();await dialog();await shot('C03','结束观察 · 被待处理记录阻止','O08','确认界面的受限状态','尚有待处理记录时点击结束观察','C01 的受限状态，确认按钮不可用。');await close();
 await page.evaluate(()=>atlasMount('missing'));await work();await page.locator('[data-action="continue"]').click();await page.getByTestId('manual-p4').click();await page.getByTestId('record-text-input').waitFor();await shot('R11','无原音的手动补录确认','O08','二级表单内的确认状态','无可播放原音时进入手动输入','需勾选「此条没有可播放原音」；这是补录表单内的确认，不是额外弹层。');await close();
 await page.evaluate(()=>atlasMount('empty'));await work();await page.locator('[data-action="continue"]').click();await shot('O09','观察页 · 尚无记录','O01','一级界面的空状态','新课堂进入观察后');
 await page.emulateMedia({reducedMotion:'no-preference'});await page.getByTestId('record-button').click();await page.waitForTimeout(850);await page.getByTestId('record-button').focus();await page.keyboard.down(' ');await page.waitForTimeout(900);await shot('O10','观察页 · 按住录音中','O01,O09','一级界面的交互状态','按住原录音按钮','使用无麦克风的本机演示适配器呈现原录音动效；不是实际录音。');await page.keyboard.up(' ');await page.waitForTimeout(400);await shot('O11','观察页 · 保存 / 转写中','O10','一级界面的处理中状态','松开录音按钮后','呈现现有颜料成卡流程，示例没有云调用。');
 await page.emulateMedia({reducedMotion:'reduce'});await page.evaluate(()=>atlasMount('export'));await work();await shot('W20','工作台 · 已结束课堂','C01','一级界面的结束状态','确认结束本次观察后','可查看球员记录、处理进度、观察回顾和导出；不能继续录入。');
 await page.locator('[data-action="export"]').click();await dialog();await shot('E01','已结束课堂的导出菜单','W20','二级展开','点击「导出账本与原音」','O04 的已结束课堂状态，新增本机账本与原音入口。');
 await page.getByTestId('fusion-exports').click();await page.getByTestId('export-page').waitFor();await shot('E02','导出本次观察','E01','下一级导出界面','点击「导出本机账本与原音」','账本、原音、文件确认、本机清理四个顺序步骤；虚构状态注入正式组件。','.m021-export-list');
 await page.getByTestId('export-ledger').click();await page.waitForTimeout(700);await page.getByTestId('export-audio').click();await page.waitForTimeout(700);await page.getByTestId('export-confirm').scrollIntoViewIfNeeded();
 await shot('E03','确认两份导出文件','E02','导出界面内的原位确认','完成两个下载步骤后','确认对象：账本ZIP与原音ZIP可打开。按钮直接保存确认，无独立弹窗。');
 await page.getByTestId('export-confirm').click();await page.waitForTimeout(700);await page.getByTestId('export-cleanup').scrollIntoViewIfNeeded();await shot('E04','导出已确认 / 可清理原音','E02,E03','导出界面的完成状态','确认两份文件后','七天只提醒，不自动清理。');
 await page.getByTestId('export-cleanup').click();await page.getByTestId('cleanup-confirm').waitFor();await shot('C04','清理本节课本机原音确认','E04','确认界面','点击「清理本节课本机原音」','确认对象：仅本节课此浏览器的原音与ZIP副本；账本历史保留。本图册不会执行真实清理。');await page.getByTestId('cleanup-cancel').click();
 await page.getByTestId('export-close').click();await shot('E05','观察已结束 / 继续导出','E02','导出流程的收起状态','点击导出页右上角关闭','可继续导出或返回工作台。');
 const connection=await context.newPage();await connection.route('**/api/fusion/session',r=>r.fulfill({status:401,contentType:'application/json',body:'{}'}));await connection.goto(origin+'/m027-connect.html');await connection.waitForTimeout(350);await connection.screenshot({path:resolve(output,'screens/A01.png')});entries.push({id:'A01',title:'课堂入口 / 配对状态',parents:[],kind:'辅助入口',entry:'扫描手机课堂二维码',note:'当前正式连接页；示例为需要重新配对状态。成功后自动进入 W01。其他连接状态使用同一布局提示。',images:['screens/A01.png']});await connection.close();
 const setupSource=await readFile('scripts/m027-service-setup.mjs','utf8');
 let setup=setupSource.match(/const page = `([\s\S]*?)`;/)[1].replace(/\$\{nonce\}/g,'atlas').replace(/\$\{asrQuota\}/g,'语音转写不限次数（原授权有效期内）').replace(/\$\{modelCap\/2\}/g,'200').replace(/\$\{modelCap\}/g,'400').replace(/\$\{modelUsdCap\}/g,'20').replace(/<script[\s\S]*?<\/script>/g,'');
 const css=setupSource.match(/route === 'style.css'\) return send\(res, 200, '([^']+)'/)[1];setup=setup.replace(/<link[^>]*>/,'<style>'+css+'</style>');
 const aux=await context.newPage();await aux.setContent(setup);await aux.screenshot({path:resolve(output,'screens/A02.png'),fullPage:true});
 entries.push({id:'A02',title:'电脑端 · 连接语音与分析服务',parents:[],kind:'辅助配置界面',entry:'开发时打开本机连接窗口',note:'从当前服务模板渲染，密钥为空、脚本停用。连接后状态显示在本页，不另开确认框；不属于观察员手机主流程。',images:['screens/A02.png']});
 const certSource=await readFile('scripts/start-m027-lan-rehearsal.mjs','utf8');const cert=certSource.match(/const page = Buffer.from\(`([\s\S]*?)`\)/)[1].replace('${root.fingerprint256}','示例指纹（图册不包含实际证书）');await aux.setContent(cert);await aux.screenshot({path:resolve(output,'screens/A03.png'),fullPage:true});await aux.close();
 entries.push({id:'A03',title:'手机端 · 本机测试证书引导',parents:[],kind:'辅助安装界面',entry:'首次使用局域网HTTPS测试入口前',note:'来自当前证书页模板。系统描述文件安装、证书信任、Safari权限和键盘属于操作系统界面，不是本项目自绘页面。',images:['screens/A03.png']});
 await writeFile(resolve(output,'screens.json'),JSON.stringify(entries,null,2));
}
