<script setup lang="ts">
import { computed, onMounted, onBeforeUnmount, ref, watch } from 'vue';
import { zipSync, strToU8 } from 'fflate';
import { KdlBackButton, KdlButton, KdlDialog, KdlDialogHost, KdlGoButton, KdlTaskTabs } from '../../src/ui/index.ts';
import DemoInterview from './components/DemoInterview.vue';
import DemoTgmd from './components/DemoTgmd.vue';
import '../../src/ui/tokens.css';
import './demo.css';
type Area = 'classroom'|'interview'|'tgmd';
type View = 'workspace'|'manage'|'observe'|'review';
const role=ref('observer'), area=ref<Area>('classroom'), view=ref<View>('workspace');
const simplified=ref(true), scenario=ref('normal'), modal=ref(''), trigger=ref<HTMLElement>();
const dialog=ref<InstanceType<typeof KdlDialog>>(), message=ref(''), selected=ref('林一诺');
const closed=ref(false), finished=ref(false), recording=ref(false), text=ref('林一诺接球后主动传给队友，并提醒同伴保持间距。');
const note=ref(''), saved=ref(false), exportAudio=ref(true), exportBusy=ref(false);
const picked=ref<string[]>(['林一诺','陈子安','许思齐']);
const tabs=[{id:'classroom' as const,label:'课堂',tone:'red' as const},{id:'interview' as const,label:'访谈',tone:'blue' as const},{id:'tgmd' as const,label:'TGMD',tone:'green' as const}];
const adminTabs=[{id:'workspace' as const,label:'课堂工作台'},{id:'manage' as const,label:'在线课堂管理'}];
const readonly=computed(()=>finished.value || scenario.value==='readonly');
const isClosed=computed(()=>closed.value || scenario.value==='closed');
const held=computed(()=>scenario.value==='saving'||scenario.value==='unknown'||recording.value);
const changes=[
 {id:'J01',title:'退出按课堂状态显示',kind:'条件隐藏',where:'观察页',detail:'开放课堂只显示“暂时退出”。管理员关课后，个人仍可采集并“确认完成”；本人完成后进入只读。',impact:'减少误点完成；关闭课堂与个人完成仍分开。',ids:'0141 / 0142 / 0150',area:'classroom',view:'observe'},
 {id:'J02',title:'原版入口统一放回工作台',kind:'去除重复入口',where:'管理页',detail:'管理页移除重复“打开原版”；工作台和加载失败时的兼容入口继续保留。',impact:'管理员少一个重复按钮，兼容退路仍可找到。',ids:'0018 / 0108 / 0114',area:'classroom',view:'manage'},
 {id:'J03',title:'访谈导出集中到资料页',kind:'合并入口',where:'访谈复核',detail:'深层复核页不再重复导出，统一回“资料与导出”选择内容。',impact:'少一处导出操作；复核到导出多一步，文字和原音能力保持。',ids:'0284 / 0285 / 0291 / 0319 / 0320',area:'interview',view:'workspace'},
 {id:'J04',title:'文字与发言人一起整理',kind:'合并弹窗',where:'访谈时间线',detail:'点击一句话，直接修改文字和发言人；外点收回并保留草稿。首文、修订历史及原号核对另有入口。',impact:'减少弹窗切换；默认仅改这一句，不变更团队声纹。',ids:'0277 / 0279 / 0281 / 0297 / 0298 / 0314 / 0324 / 0325 / 0332',area:'interview',view:'workspace'},
 {id:'J05',title:'按学生状态去重“报告”',kind:'条件隐藏',where:'TGMD名单',detail:'主按钮已经是报告时，更多菜单不再重复显示报告；本人评分或待分配时仍可从更多查看报告。',impact:'仅减少重复入口，领取、交接和评分权限保持。',ids:'0623 / 0624 / 0633',area:'tgmd',view:'workspace'},
 {id:'J06',title:'复核页只保留顶部返回',kind:'去除重复入口',where:'观察记录复核',detail:'顶部返回固定可见，移除底部重复返回。保存未决仍先核对。',impact:'底部更清楚；长内容无需滚到末尾才能返回。',ids:'0193 / 0198',area:'classroom',view:'review'},
 {id:'J07',title:'课堂资料统一导出入口',kind:'合并入口',where:'课堂管理',detail:'一个导出按钮，再选文字或文字加原音；资料不全时仍可导出已有内容并标明范围。',impact:'多一步选择内容，减少平行按钮；不等于完整系统备份。',ids:'0432 / 0433',area:'classroom',view:'manage'},
 {id:'J08',title:'PDF优先，其他格式收起',kind:'收进更多',where:'TGMD报告',detail:'PDF作为主要操作；多页图片ZIP、当前页PNG、设备分享放到“图片与分享”。',impact:'高频操作突出；其他格式多一步，功能继续可用。',ids:'0551 / 0552 / 0553 / 0554',area:'tgmd',view:'workspace'},
];
onMounted(()=>{ const q=new URLSearchParams(location.search); role.value=q.get('role')==='admin'?'admin':'observer'; if(q.get('view')==='manage'&&role.value==='admin')view.value='manage'; });
let noticeTimer:ReturnType<typeof setTimeout>|undefined;
onBeforeUnmount(()=>clearTimeout(noticeTimer));
watch(scenario,()=>{closed.value=false;finished.value=false;recording.value=false;});
function notify(value:string){ message.value=value;clearTimeout(noticeTimer);noticeTimer=setTimeout(()=>message.value='',4200); }
function show(kind:string,event?:MouseEvent){trigger.value=event?.currentTarget as HTMLElement|undefined;modal.value=kind;}
function enter(){view.value='observe';notify('已进入虚构课堂。GO 仅演示状态，不使用麦克风。');}
async function jump(change:typeof changes[number]){await dialog.value?.close('submit');area.value=change.area as Area;view.value=change.view as View;if(change.view==='manage')setRole('admin');if(change.view==='manage')view.value='manage';}
function setRole(value:string){role.value=value;view.value='workspace';const url=new URL(location.href);url.searchParams.set('role',value);history.replaceState(null,'',url);}
function leave(){if(held.value){notify(recording.value?'请先停止模拟采集，再暂时退出。':'资料尚未确认，先在状态提示中核对；不会自动重发。');return;}view.value='workspace';notify('已暂时退出，个人记录保留，课堂仍继续。');}
function toggleCapture(){if(readonly.value)return;recording.value=!recording.value;notify(recording.value?'正在演示观察记录，未打开麦克风。':'模拟记录已保存。');}
async function finish(){if(held.value){notify('请先完成原有记录的保存核对。');return;}finished.value=true;await dialog.value?.close('submit');notify('个人观察已完成，可继续只读查看资料。');}
function reconcile(){scenario.value='normal';notify('模拟核对原请求 DEMO-OP-01：已确认保存；没有创建新请求。');}
function download(){exportBusy.value=true;const scope=`KDL虚构演示资料\n足球·四年级2班\n林一诺：${text.value}\n${scenario.value==='missing'?'范围说明：只包含已有文字，缺失的原音未包含。':(exportAudio.value?'范围说明：包含虚构文字与合成提示音，不是真实课堂。':'范围说明：仅包含虚构文字，没有音频。')}`;
 const files:Record<string,Uint8Array>={'演示课堂文字.txt':strToU8(scope),'范围说明.txt':strToU8('这是功能取舍演示，不能作为完整备份。')};
 if(exportAudio.value&&scenario.value!=='missing'){const sampleRate=8000,length=4000,b=new ArrayBuffer(44+length*2),d=new DataView(b);function word(i:number,s:string){for(let j=0;j<s.length;j++)d.setUint8(i+j,s.charCodeAt(j));}word(0,'RIFF');d.setUint32(4,36+length*2,true);word(8,'WAVE');word(12,'fmt ');d.setUint32(16,16,true);d.setUint16(20,1,true);d.setUint16(22,1,true);d.setUint32(24,sampleRate,true);d.setUint32(28,sampleRate*2,true);d.setUint16(32,2,true);d.setUint16(34,16,true);word(36,'data');d.setUint32(40,length*2,true);for(let i=0;i<length;i++)d.setInt16(44+i*2,Math.sin(i*2*Math.PI*440/sampleRate)*1800,true);files['合成提示音_非真实原音.wav']=new Uint8Array(b);}
 const blob=new Blob([zipSync(files) as BlobPart],{type:'application/zip'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='KDL演示_课堂资料.zip';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);exportBusy.value=false;notify('已生成虚构资料ZIP，范围说明随包附带。');}
function backReview(){if(scenario.value==='saving'||scenario.value==='unknown'){notify('保存尚未确认，请先核对原请求。');return;}view.value='observe';}
</script>

<template>
 <main class="demo-layout">
  <aside class="demo-guide">
   <div class="brand-mark"><i/><i/><i/></div><span class="eyebrow">KDL · DESIGN PREVIEW 01</span>
   <h1>让每一步，<br>更清楚。</h1><p class="guide-intro">把重复的入口合并，把低频操作收好。先体验，再决定是否采用。</p>
   <div class="guide-stat"><strong>8</strong><span>组按钮精简建议<br><small>对应合并取舍表 J01—J08</small></span></div>
   <ol class="guide-steps"><li><b>课堂</b><span>退出更明确 · 导出归一</span></li><li><b>访谈</b><span>点击一句话，就能整理</span></li><li><b>TGMD</b><span>状态决定操作 · PDF优先</span></li></ol>
   <p class="guide-foot">虚构资料 · 独立演示<br>不会连接真实课堂或使用麦克风</p>
  </aside>
  <div id="app" class="demo-phone" :data-role="role" :data-simplified="simplified">
   <div class="demo-ribbon"><KdlButton size="sm" priority="quiet" @click="show('changes',$event)" data-testid="demo-changes-ribbon">精简方案演示 ⓘ</KdlButton><KdlButton size="sm" priority="quiet" @click="show('options',$event)" data-testid="demo-options">{{simplified?'新版':'对照'}} · 选项</KdlButton></div>
   <header v-if="area==='classroom'" class="app-heading"><div><span class="eyebrow">KDL / {{role==='admin'?'管理端':'观察端'}}</span><h2>{{view==='observe'?'课堂观察':view==='review'?'指标与复核':'我的课堂'}}</h2></div><KdlButton priority="quiet" class="round-info" aria-label="查看精简说明" @click="show('changes',$event)" data-testid="demo-changes">?</KdlButton></header>
   <section v-if="area==='classroom'" :key="view" class="demo-area" :data-view="view">
    <KdlTaskTabs v-if="role==='admin'&&(view==='workspace'||view==='manage')" :model-value="view" :items="adminTabs" @update:model-value="view=$event" label="管理端入口" class="inset-tabs"/>
    <template v-if="view==='workspace'">
     <div class="area-scroll workspace-scroll">
      <div class="section-caption"><span>正在进行</span><span class="live-tag"><i/>在线课堂</span></div>
      <article class="class-card"><div class="class-card-top"><span class="lesson-tag">足球 · 水平二</span><span class="muted">周四 14:00</span></div><h3>一起踢出好配合</h3><p>四年级2班 · 周老师 · 32人</p><div class="class-footer"><span><b class="avatar small red">周</b><b class="avatar small blue">李</b><b class="avatar small green">我</b></span><span>3位老师协作中</span></div><KdlButton tone="red" priority="primary" block @click="enter" data-testid="demo-enter-class">进入课堂观察 <span aria-hidden="true">→</span></KdlButton></article>
      <div class="section-caption"><span>本次观察对象</span><span class="muted">点击卡片选择</span></div>
      <div class="student-fan"><KdlButton v-for="(name,index) in ['林一诺','陈子安','许思齐']" :key="name" class="student-card" :class="['student-'+index,{selected:picked.includes(name)}]" @click="picked=picked.includes(name)?picked.filter(v=>v!==name):[...picked,name]" :aria-pressed="picked.includes(name)"><span class="student-initial">{{name.slice(-1)}}</span><strong>{{name}}</strong><small>{{index===1?'男 · 9岁':'女 · 10岁'}}</small><span class="card-tick">{{picked.includes(name)?'✓':'＋'}}</span></KdlButton></div>
      <div class="soft-section"><div><strong>原有工作台</strong><p>兼容入口放在固定位置</p></div><KdlButton priority="quiet" @click="show('legacy',$event)" data-testid="demo-legacy-workspace">打开原版 ↗</KdlButton></div>
     </div>
     <div class="inline-guidance">{{picked.length}} 位观察对象已选 · 所有姓名与课堂均为虚构</div>
    </template>
    <template v-else-if="view==='manage'">
     <div class="area-scroll padded">
      <div class="section-caption"><span>课堂资料</span><span class="lesson-tag">{{isClosed?'已发出关课信号':'进行中'}}</span></div>
      <article class="white-card"><h3>一起踢出好配合</h3><p>四年级2班 · 32位学生</p><div class="metric-row"><span><b>24</b>观察记录</span><span><b>3</b>访谈</span><span><b>3/3</b>观察老师</span></div><p class="small-note">{{scenario==='missing'?'部分原音尚未同步，可导出已有内容。':'模拟资料已汇集，可按需要选择导出内容。'}}</p></article>
      <KdlButton v-if="simplified" tone="blue" priority="primary" block @click="show('export',$event)" data-testid="demo-shared-export">导出课堂资料</KdlButton>
      <div v-else class="stack"><KdlButton tone="blue" @click="exportAudio=true;show('export',$event)">导出账本与原音</KdlButton><KdlButton tone="blue" @click="exportAudio=false;show('export',$event)">仅导出文字账本</KdlButton><KdlButton @click="show('legacy',$event)" data-testid="demo-legacy-management">打开原版</KdlButton></div>
      <div class="white-card member-list"><h3>协作老师</h3><div><b class="avatar small red">周</b><span>周老师<small>管理员 · 正在整理</small></span><span class="status-green">在线</span></div><div><b class="avatar small blue">李</b><span>李老师<small>观察员 · 正在观察</small></span><span class="status-green">在线</span></div></div>
      <details class="native-details"><summary>课堂管理与兼容</summary><KdlButton tone="red" block @click="show('close-class',$event)" data-testid="demo-close-class">{{isClosed?'查看关课说明':'结束课堂'}}</KdlButton><KdlButton block @click="show('load-failed',$event)">演示加载失败</KdlButton></details>
     </div>
     <div class="inline-guidance">导出集中一处 · 原版入口仍在“课堂工作台”</div>
    </template>
    <template v-else-if="view==='observe'">
     <div class="context-bar"><span>四年级2班 · 足球</span><span :class="['lesson-tag',readonly?'tag-gray':'']">{{readonly?'本人已完成 · 只读':isClosed?'课堂收尾中':'课堂进行中'}}</span></div>
     <div class="area-scroll padded observation-content">
      <div v-if="scenario==='saving'||scenario==='unknown'" class="state-notice" role="status"><b>{{scenario==='saving'?'记录正在保存':'保存结果待核对'}}</b><p>先保留原记录；使用原请求号核对，不自动重发。</p><KdlButton size="sm" @click="reconcile" data-testid="demo-reconcile">模拟原号核对</KdlButton></div>
      <div v-if="isClosed&&!readonly" class="state-notice">管理员已发出收尾信号。你仍可继续采集，完成后再确认个人观察结束。</div>
      <div class="student-strip"><KdlButton v-for="(name,index) in ['林一诺','陈子安','许思齐']" :key="name" :tone="index===0?'red':index===1?'blue':'green'" :priority="selected===name?'primary':'secondary'" @click="selected=name">{{name}}</KdlButton></div>
      <article class="record-card"><div class="record-top"><span class="avatar small red">{{selected.slice(-1)}}</span><div><strong>{{selected}}</strong><small>14:08 · 技能与合作</small></div><KdlButton priority="quiet" aria-label="打开指标与复核" @click="view='review'" data-testid="demo-review">•••</KdlButton></div><p>{{text}}</p><div class="record-bottom"><span class="status-green">✓ 已保存 · 模拟</span><KdlButton size="sm" priority="quiet" tone="red" @click="view='review'">整理原话</KdlButton></div></article>
      <div class="assistant-hint"><b>?</b><p><strong>观察提醒</strong>可以关注下一次传接球时，学生是否主动调整位置。</p><KdlButton priority="quiet" @click="show('evidence',$event)" aria-label="查看观察提醒">→</KdlButton></div>
      <div v-if="!readonly" class="capture-zone"><p>{{recording?'模拟采集中 · 不使用麦克风':'选好学生，记录这一刻'}}</p><KdlGoButton :label="recording?'停止模拟记录':'开始模拟观察'" @click="toggleCapture" data-testid="demo-go"><span v-if="recording" class="stop-shape"/><template v-else>GO!</template></KdlGoButton><small>演示模式，不录音</small></div>
     </div>
     <footer class="demo-action-footer"><KdlButton v-if="!readonly" block @click="leave" data-testid="demo-temporary-exit">暂时退出</KdlButton><KdlButton v-if="!readonly&&(isClosed||!simplified)" tone="green" block @click="show('finish',$event)" data-testid="demo-finish">{{isClosed?'确认完成':'完成本次观察'}}</KdlButton><KdlButton v-if="readonly" block @click="view='workspace'">返回课堂工作台</KdlButton></footer>
    </template>
    <template v-else>
     <div class="context-bar"><KdlBackButton label="返回观察页" @click="backReview" data-testid="demo-review-back-top"/><strong>{{selected}} · 记录复核</strong><span class="lesson-tag">本地示例</span></div>
     <div class="area-scroll padded"><label class="field-label">观察原话<textarea v-model="text" rows="4" :readonly="readonly"/></label><p class="small-note">原始首文保留：林一诺接球后主动传给队友，并提醒同伴保持间距。</p><div class="white-card"><h3>指标与证据</h3><p>运动技能 · 传接球技术</p><span class="blue-pill">正向证据</span><p>合作行为 · 提醒队友</p><span class="green-pill">有观察机会</span></div><label class="field-label">复核备注<textarea v-model="note" :readonly="readonly" rows="3" placeholder="记录需要补充的细节"/></label><div class="white-card"><h3>机会与充分性</h3><p>有观察机会并不等于证据充分。保留人工确认，避免因精简遗漏判断。</p><KdlButton @click="show('evidence',$event)">查看充分性与依据</KdlButton></div><p class="small-note">{{saved?'本次模拟修改已保存。':'所有修改只在当前演示页内保留。'}}</p><KdlButton v-if="scenario==='saving'||scenario==='unknown'" block @click="reconcile">核对原保存请求</KdlButton></div>
     <footer class="demo-action-footer"><KdlButton v-if="!simplified" block @click="backReview" data-testid="demo-review-back-bottom">返回</KdlButton><KdlButton tone="blue" priority="primary" block :disabled="readonly||scenario==='saving'||scenario==='unknown'" @click="saved=true;notify('模拟复核已保存，顶部返回始终可用。')">保存复核</KdlButton></footer>
    </template>
   </section>
   <div v-show="area==='interview'" class="demo-child"><DemoInterview :active="area==='interview'" :simplified="simplified" :scenario="scenario" @notice="notify"/></div>
   <div v-show="area==='tgmd'" class="demo-child"><DemoTgmd :simplified="simplified" :scenario="scenario" @notice="notify"/></div>
   <div v-if="message" class="demo-toast" role="status" @click="message=''">{{message}}</div>
   <nav class="bottom-nav"><KdlTaskTabs v-model="area" :items="tabs" navigation label="演示功能"/></nav>
   <KdlDialogHost/>
   <KdlDialog v-if="modal" ref="dialog" :title="modal==='options'?'演示选项':modal==='changes'?'本次精简说明':'课堂操作'" :trigger="trigger" bounded body-class="demo-modal-body" :before-close="()=>!exportBusy" @closed="modal=''">
    <template #default="{close}">
     <div class="modal-heading"><KdlBackButton label="收起窗口" @click="close('back')"/><h3>{{modal==='options'?'演示选项':modal==='changes'?'8组建议，逐项体验':modal==='export'?'导出课堂资料':modal==='finish'?'完成个人观察':modal==='close-class'?'课堂收尾':modal==='evidence'?'观察机会与充分性':'兼容入口'}}</h3></div>
     <div class="modal-scroll">
      <template v-if="modal==='options'"><p class="small-note">下面仅切换演示场景，不会改变真实项目。</p><label class="switch-row">显示建议精简后的界面<input v-model="simplified" type="checkbox" data-testid="demo-simple-toggle"/></label><label class="field-label">查看角色<select :value="role" @change="setRole(($event.target as HTMLSelectElement).value)" data-testid="demo-role"><option value="observer">观察端</option><option value="admin">管理端</option></select></label><label class="field-label">模拟状态<select v-model="scenario" data-testid="demo-scenario"><option value="normal">正常</option><option value="closed">管理员已关课，个人未完成</option><option value="readonly">本人已完成，只读</option><option value="saving">保存中</option><option value="unknown">保存结果未知</option><option value="missing">部分原音缺失</option></select></label><p class="small-note">“对照”只补回本轮涉及的重复按钮，便于比较，不是完整旧版重建。</p><KdlButton block @click="close('submit')">开始体验</KdlButton></template>
      <template v-else-if="modal==='changes'"><p class="small-note">优先考虑：J01—J05；可按习惯决定：J06—J08。这里只试做入口变化。</p><article v-for="item in changes" :key="item.id" class="change-item"><div><span class="change-code">{{item.id}}</span><span class="lesson-tag">{{item.kind}}</span></div><h4>{{item.title}}</h4><p>{{item.detail}}</p><p class="impact"><b>影响：</b>{{item.impact}}</p><small>合并表 KDL-{{item.ids}}</small><KdlButton size="sm" block @click="jump(item)">体验 · {{item.where}}</KdlButton></article><div class="state-notice"><b>本轮保持</b><p>J09追问、J10本次提纲、J11人工充分性确认仍保留，不作为重复功能删除。</p></div></template>
      <template v-else-if="modal==='export'"><p>按需要选择内容，已有资料可以先导出。</p><label class="radio-row"><input v-model="exportAudio" type="radio" :value="false"/>仅文字账本</label><label class="radio-row"><input v-model="exportAudio" type="radio" :value="true"/>文字 + 已有原音</label><div class="state-notice">{{scenario==='missing'?'示例中原音缺失，将导出已有文字与范围说明。':'此处下载虚构文字与合成提示音，非真实课堂原音。'}}</div><KdlButton block tone="blue" priority="primary" :busy="exportBusy" @click="download" data-testid="demo-download-shared">下载演示ZIP</KdlButton><p class="small-note">课堂导出不是系统备份，备份与恢复功能保持。</p></template>
      <template v-else-if="modal==='finish'"><p>这会结束你个人的观察；之后可以只读查看资料。不会代替管理员关闭课堂。</p><p v-if="held" class="state-notice">当前仍有采集或保存未决，请先收尾核对。</p><KdlButton tone="green" priority="primary" block :disabled="held" @click="finish" data-testid="demo-confirm-finish">确认个人观察完成</KdlButton></template>
      <template v-else-if="modal==='close-class'"><p>发出收尾信号后，老师仍可完成自己的采集。各自确认完成后才进入个人只读状态。</p><KdlButton tone="red" block @click="closed=true;notify('已模拟发出关课信号，个人观察仍可继续。');close('submit')">模拟结束课堂</KdlButton></template>
      <template v-else-if="modal==='evidence'"><p>示例：学生有一次传接球观察机会，现有一条正向证据。</p><label class="switch-row">本指标证据已充分<input type="checkbox"/></label><p class="small-note">人工确认独立保留，不会因收起重复按钮被删除；此操作仅演示，不计算真实结论。</p></template>
      <template v-else><p>{{modal==='load-failed'?'模拟：工作台暂时加载失败，仍保留原版兼容入口。':'原版入口集中在工作台，管理页不再重复出现。'}}</p><div class="state-notice">此演示仅展示兼容路径，不会跳转到真实课堂。</div><KdlButton block @click="notify('已展示原版兼容入口；演示未连接真实应用。');close('submit')" data-testid="demo-legacy-fallback">打开原版 · 演示</KdlButton></template>
     </div>
    </template>
   </KdlDialog>
  </div>
 </main>
</template>
