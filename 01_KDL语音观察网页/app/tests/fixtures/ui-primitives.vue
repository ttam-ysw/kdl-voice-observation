<script setup lang="ts">
import { computed, ref } from 'vue';
import { KdlActionBar, KdlButton, KdlInput, KdlTextarea, KdlNativeSelect, KdlChoice, KdlMessageButton, KdlTaskTabs, KdlProgress } from '../../frontend-pilot/src/ui/index.ts';
const clicks = ref(0), submits = ref(0), busy = ref(false), currentTarget = ref('');
const text = ref('初始'), trim = ref('原值'), amount = ref(3), lazy = ref('原值'), paragraph = ref('段落');
const checks = ref(['a']), radio = ref('r1'), choiceOptions = [{ id: 'a', label: '选项甲' }, { id: 'b', label: '选项乙' }], selected = ref(choiceOptions[0]), multiple = ref(['a']);
const active = ref('one'), tabChanges = ref(0), messageCount = ref<number | null>(4), oneWay = ref('单向文字'), oneWayChoice = ref(false), oneWaySelect = ref('b');
const snapshot = computed(() => ({ clicks: clicks.value, submits: submits.value, busy: busy.value, currentTarget: currentTarget.value, text: text.value, trim: trim.value, amount: amount.value, lazy: lazy.value, paragraph: paragraph.value, checks: checks.value, radio: radio.value, selected: selected.value?.id, multiple: multiple.value, active: active.value, tabChanges: tabChanges.value }));
function click(event: MouseEvent) { clicks.value++; currentTarget.value = event.currentTarget instanceof HTMLButtonElement ? event.currentTarget.dataset.testid ?? '' : 'INVALID'; }
</script>
<template><main class="online-classroom-hub pilot-shell" style="padding:16px;width:100%;max-width:390px;box-sizing:border-box;height:auto;display:block">
  <form @submit.prevent="submits++"><KdlButton data-testid="default" @click="click">普通</KdlButton><KdlButton data-testid="submit" type="submit">提交</KdlButton></form>
  <KdlButton data-testid="busy" :busy="busy" busy-label="保存中…" @click="click">保存</KdlButton><button data-testid="toggle-busy" @click="busy=!busy">切换等待</button>
  <KdlInput v-model="text" data-testid="text" aria-label="文字" /><KdlInput v-model.trim="trim" data-testid="trim" aria-label="去空格" /><KdlInput v-model.number="amount" type="number" data-testid="number" aria-label="数字" /><KdlInput v-model.lazy="lazy" data-testid="lazy" aria-label="离开后保存" /><KdlTextarea v-model="paragraph" data-testid="paragraph" aria-label="长文" />
  <KdlInput :value="oneWay" data-testid="one-way-input" @input="oneWay=($event.currentTarget as HTMLInputElement).value" /><KdlTextarea :value="oneWay" readonly data-testid="one-way-readonly" />
  <KdlNativeSelect :value="oneWaySelect" data-testid="one-way-select" @change="oneWaySelect=($event.currentTarget as HTMLSelectElement).value"><option value="a">甲</option><option value="b">乙</option></KdlNativeSelect>
  <KdlChoice :checked="oneWayChoice" data-testid="one-way-choice" @change="oneWayChoice=($event.currentTarget as HTMLInputElement).checked" /><button data-testid="one-way-toggle" @click="oneWayChoice=!oneWayChoice">外部切换</button>
  <label><KdlChoice v-model="checks" value="a" data-testid="check-a" />甲</label><label><KdlChoice v-model="checks" value="b" data-testid="check-b" />乙</label>
  <label><KdlChoice v-model="radio" value="r1" type="radio" name="fictional" data-testid="radio-a" />一</label><label><KdlChoice v-model="radio" value="r2" type="radio" name="fictional" data-testid="radio-b" />二</label>
  <KdlNativeSelect v-model="selected" data-testid="select-object" aria-label="对象选项"><option v-for="option in choiceOptions" :key="option.id" :value="option">{{ option.label }}</option></KdlNativeSelect>
  <KdlNativeSelect v-model="multiple" multiple data-testid="select-many" aria-label="多选"><option value="a">甲</option><option value="b">乙</option><option value="c">丙</option></KdlNativeSelect>
  <KdlMessageButton :count="messageCount" data-testid="message" /><button data-testid="unknown-message" @click="messageCount=null">未知消息</button><button data-testid="zero-message" @click="messageCount=0">空消息</button>
  <KdlTaskTabs v-model="active" :items="[{id:'one',label:'一',testId:'tab-one'},{id:'blocked',label:'未开放',disabled:true,testId:'tab-blocked'},{id:'two',label:'二',testId:'tab-two'}]" @change="tabChanges++" />
  <KdlProgress label="待确认任务" :value="null" data-testid="unknown-progress" /><KdlProgress label="已完成" :value="25" :max="50" data-testid="known-progress" />
  <section data-testid="action-layouts">
    <KdlActionBar data-testid="flow-default" label="默认操作栏"><KdlButton>刷新课堂</KdlButton><KdlButton>创建课堂</KdlButton></KdlActionBar>
    <KdlActionBar data-testid="flow-start" align="start" :wrap="false" label="靠前操作"><KdlButton>返回</KdlButton><KdlButton>保存</KdlButton></KdlActionBar>
    <KdlActionBar data-testid="grid-home" layout="two-column" label="在线管理"><KdlButton class="fixture-action-full">＋ 创建课堂</KdlButton><KdlButton>课堂名单</KdlButton><KdlButton>账号管理</KdlButton></KdlActionBar>
    <KdlActionBar data-testid="grid-management" layout="two-column" label="课堂管理"><KdlButton>课堂设置</KdlButton><KdlButton>邀请观察员</KdlButton><KdlButton>分配给观察员</KdlButton><KdlButton>代为交接</KdlButton><KdlButton class="fixture-action-full" tone="red">结束课堂</KdlButton></KdlActionBar>
    <KdlActionBar data-testid="grid-materials" layout="two-column" label="资料操作"><KdlButton>刷新资料</KdlButton><KdlButton>补传本机</KdlButton><KdlButton class="fixture-action-full" tone="blue">证据与导出</KdlButton></KdlActionBar>
  </section>
  <output data-testid="state">{{ JSON.stringify(snapshot) }}</output>
</main></template>
<style scoped>.fixture-action-full{grid-column:1/-1}</style>
