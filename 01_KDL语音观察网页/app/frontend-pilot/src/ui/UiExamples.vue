<script setup lang="ts">
import { ref } from 'vue';
import { KdlActionBar, KdlBackButton, KdlBadge, KdlButton, KdlChoice, KdlEmptyState, KdlField, KdlGoButton, KdlIconButton, KdlInfoCard, KdlInput, KdlLink, KdlMessageButton, KdlNativeSelect, KdlNotice, KdlPageFrame, KdlPageHeader, KdlProgress, KdlRecordRow, KdlScrollRegion, KdlStatus, KdlTaskTabs, KdlTextarea } from './index.ts';
import KdlDialog from './components/KdlDialog.vue';
import KdlConfirmDialog from './components/KdlConfirmDialog.vue';
import KdlPopover from './components/KdlPopover.vue';
import type { KdlState, KdlTaskTab } from './types.ts';
const emit = defineEmits<{ close: [] }>();
type Tab = 'actions' | 'fields' | 'feedback' | 'surfaces';
const tab = ref<Tab>('actions');
const tabs: KdlTaskTab<Tab>[] = [{ id: 'actions', label: '按钮', tone: 'blue', controls: 'kdl-example-actions' }, { id: 'fields', label: '输入', tone: 'green', controls: 'kdl-example-fields' }, { id: 'feedback', label: '反馈', tone: 'red', controls: 'kdl-example-feedback' }, { id: 'surfaces', label: '弹窗', tone: 'blue', controls: 'kdl-example-surfaces' }];
const text = ref('虚构课堂'), description = ref('组件示例只保存在当前页面，不会写入课堂或请求转写。'), choice = ref(false), select = ref('warmup');
const states: { id: KdlState; text: string }[] = [{ id: 'normal', text: '正常' }, { id: 'loading', text: '正在核对' }, { id: 'success', text: '已确认保存' }, { id: 'error', text: '保存未完成' }, { id: 'unknown', text: '结果未知，等待原号核对' }, { id: 'pending', text: '待同步' }, { id: 'offline', text: '离线' }, { id: 'readonly', text: '只读' }];
const message = ref('请选择要核对的组件状态。'), surface = ref<'' | 'small' | 'page' | 'confirm' | 'popover'>(''), trigger = ref<HTMLElement>();
const dialog = ref<InstanceType<typeof KdlDialog>>(), confirm = ref<InstanceType<typeof KdlConfirmDialog>>(), held = ref(false), nested = ref(false), nestedTrigger = ref<HTMLElement>();
function show(kind: typeof surface.value, event: MouseEvent) { trigger.value = event.currentTarget as HTMLElement; surface.value = kind; }
function closeSurface() { surface.value = ''; held.value = false; nested.value = false; }
async function confirmExample() { await confirm.value?.close('submit'); message.value = '确认按钮只发出一次动作；本例没有调用任何业务服务。'; }
</script>

<template>
  <KdlPageFrame class="kdl-examples" label="开发组件样例" data-testid="kdl-ui-examples">
    <template #header><KdlPageHeader title="组件样例" caption="开发核对 · 虚构状态 · 无数据写入"><template #leading><KdlBackButton label="退出组件样例" @click="emit('close')"/></template><template #trailing><KdlMessageButton :count="3" @click="message='消息图标与数量由外部传入。'"/></template></KdlPageHeader><KdlTaskTabs v-model="tab" :items="tabs" label="组件种类"/></template>
    <KdlScrollRegion label="当前组件示例" padded>
      <section v-if="tab==='actions'" id="kdl-example-actions" role="tabpanel" class="kdl-examples-group">
        <KdlNotice :live="false">同用途使用相同尺寸与颜色语义，按压仅有一个负责方。</KdlNotice>
        <KdlActionBar label="行动颜色"><KdlButton tone="blue" priority="primary" @click="message='蓝色主要行动'">主要行动</KdlButton><KdlButton tone="green" @click="message='绿色确认或正常状态'">确认</KdlButton><KdlButton tone="red" @click="message='红色危险操作仍需要业务确认'">危险操作</KdlButton></KdlActionBar>
        <KdlActionBar label="等待与禁用"><KdlButton tone="blue" :busy="true" busy-label="正在保存">保存</KdlButton><KdlButton disabled>当前不可操作</KdlButton></KdlActionBar>
        <KdlActionBar label="大小"><KdlButton size="sm">小号</KdlButton><KdlButton>标准</KdlButton><KdlButton size="lg">主要任务</KdlButton></KdlActionBar>
        <KdlActionBar label="链接"><KdlLink href="/legacy.html" tone="red" target="_blank" rel="noopener">原版入口 · 新窗口</KdlLink></KdlActionBar>
        <KdlActionBar label="图标与消息" align="start"><KdlBackButton @click="message='返回只发出动作，由任务决定方向。'"/><KdlIconButton label="更多操作" @click="message='图标按钮具有可读名称。'"><span aria-hidden="true">•••</span></KdlIconButton><KdlMessageButton :count="0"/><KdlMessageButton :count="125"/><KdlMessageButton :count="null"/><KdlBadge :count="7"/><KdlBadge dot label="有新消息"/></KdlActionBar>
        <div class="kdl-examples-go"><KdlGoButton @click="message='示例不开始录音。真实GO继续使用原采集服务。'"/><KdlGoButton busy/></div>
      </section>
      <section v-else-if="tab==='fields'" id="kdl-example-fields" role="tabpanel" class="kdl-examples-group">
        <KdlField label="课堂名称" help="支持正常输入法组合输入；本例不会保存。" required><KdlInput v-model="text" maxlength="50"/></KdlField>
        <KdlField label="说明"><KdlTextarea v-model="description" rows="3"/></KdlField>
        <KdlField label="课堂阶段"><KdlNativeSelect v-model="select"><option value="warmup">热身</option><option value="practice">练习</option><option value="review">回顾</option></KdlNativeSelect></KdlField>
        <KdlField label="校验错误" error="请填写课堂名称。"><KdlInput model-value="" invalid/></KdlField>
        <KdlField label="只读资料"><KdlInput model-value="已有首次文字保持原样" readonly/></KdlField>
        <KdlField label="暂不可编辑"><KdlInput model-value="正在核对原命令" disabled/></KdlField>
        <KdlChoice v-model="choice">我已查看示例说明</KdlChoice>
      </section>
      <section v-else-if="tab==='feedback'" id="kdl-example-feedback" role="tabpanel" class="kdl-examples-group">
        <div class="kdl-examples-status"><KdlStatus v-for="state in states" :key="state.id" :state="state.id">{{state.text}}</KdlStatus></div>
        <KdlProgress :value="35" label="模拟已知进度"/><KdlProgress :value="null" label="等待原任务结果（没有百分比）"/>
        <KdlInfoCard tone="green"><h2>课堂信息卡</h2><p>此组件用于说明与状态，不替代学生扇形卡牌。</p></KdlInfoCard>
        <KdlRecordRow title="第 1 条观察" meta="虚构对象 · 12:30" @click="message='记录行发出动作，原业务服务负责打开资料。'">这是一段仅供组件布局检查的文字。</KdlRecordRow>
        <KdlEmptyState title="还没有记录" detail="完成一次观察后，记录会显示在对应对象下。"/>
      </section>
      <section v-else id="kdl-example-surfaces" role="tabpanel" class="kdl-examples-group">
        <KdlNotice :live="false">观察从触发按钮展开、文字宽度、收回衔接、嵌套焦点与未决关闭保护。</KdlNotice>
        <KdlButton block @click="show('small',$event)">导出账本与原音 · 小窗口示例</KdlButton>
        <KdlButton block tone="blue" @click="show('page',$event)">展开完整任务</KdlButton>
        <KdlButton block tone="red" @click="show('confirm',$event)">确认窗口</KdlButton>
        <KdlButton block @click="show('popover',$event)">轻量浮层</KdlButton>
      </section>
    </KdlScrollRegion>
    <template #footer><KdlActionBar class="kdl-examples-footer"><KdlStatus :live="true">{{message}}</KdlStatus></KdlActionBar></template>
  </KdlPageFrame>
  <KdlDialog v-if="surface==='small'||surface==='page'" ref="dialog" title="原音与账本" :trigger="trigger" :variant="surface==='page'?'page':'anchored'" :before-close="()=>!held" body-class="kdl-examples-dialog" @close="closeSurface">
    <KdlPageHeader title="原音与账本"><template #leading><KdlBackButton :disabled="held" @click="dialog?.close('back')"/></template></KdlPageHeader>
    <KdlNotice :state="held?'pending':'normal'">{{held?'未决保护启用，请先取消勾选再关闭。':'点击窗口外、返回或按Esc，都会完整收回。'}}</KdlNotice>
    <KdlField label="虚构文件名称"><KdlInput model-value="课堂账本与原音"/></KdlField>
    <KdlChoice v-model="held">模拟保存未决，暂不允许关闭</KdlChoice>
    <KdlButton @click="event=>{nestedTrigger=event.currentTarget as HTMLElement;nested=true;}">打开嵌套说明</KdlButton>
    <KdlDialog v-if="nested" title="嵌套说明" :trigger="nestedTrigger" variant="anchored" body-class="kdl-examples-dialog" @close="nested=false"><template #default="{close}"><KdlPageHeader title="嵌套说明"><template #leading><KdlBackButton @click="close('back')"/></template></KdlPageHeader><p>只有这一层处理Esc；关闭后焦点回到原按钮。</p></template></KdlDialog>
  </KdlDialog>
  <KdlConfirmDialog v-if="surface==='confirm'" ref="confirm" title="确认示例" :trigger="trigger" confirm-label="确认此示例" @confirm="confirmExample" @close="closeSurface">确认窗口阻止点外误关闭；这里只修改当前示例文字。</KdlConfirmDialog>
  <KdlPopover v-if="surface==='popover'&&trigger" title="查看方式" :trigger="trigger" @close="closeSurface"><p>轻量浮层同样使用唯一手机内宿主与动效。</p></KdlPopover>
</template>

<style scoped>
.kdl-examples{height:100%;min-height:0}.kdl-examples-group{display:flex;flex-direction:column;gap:16px}.kdl-examples-status{display:flex;flex-wrap:wrap;gap:10px}.kdl-examples-go{display:flex;justify-content:space-around;gap:12px;padding:12px 0}.kdl-examples-footer{padding:10px 12px;border-top:1px solid var(--kdl-ui-line)}.kdl-examples h2{font-size:18px;margin:0 0 8px}.kdl-examples p{margin:0;line-height:1.6}
</style>
<style>.kdl-examples-dialog{padding:16px;gap:16px}.kdl-examples-dialog p{margin:0;line-height:1.6}</style>
