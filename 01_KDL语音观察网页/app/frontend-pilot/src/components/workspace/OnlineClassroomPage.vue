<script setup lang="ts">
import { KdlButton, KdlGoButton, KdlTaskTabs } from '../../ui/index.ts';

import { computed, onBeforeUnmount, ref, watch } from 'vue';
import type { StudentCard } from '../../adapters.ts';
import { stateNames } from '../../contracts.ts';
import { useWorkspace } from '../../workspace.ts';
import StudentDeck from '../StudentDeck.vue';
import { studentCardTone } from '../../cards/palette.ts';
import HandoffView from '../HandoffView.vue';
import MaterialsView from '../MaterialsView.vue';
import ClassroomManagement from './ClassroomManagement.vue';
import WorkspaceFrame from './WorkspaceFrame.vue';
import { transitionPage, type PageTransition } from '../../ui/motion/page-transition.ts';
const workspace = useWorkspace();
const classroom = computed(() => workspace.store.selected), summary = workspace.summary;
// The route owns this screen even before the observer has joined. A summary-only
// join/permission screen is ready UI, not a missing full-classroom response.
const pageClassId = computed(() => workspace.route.value.kind === 'classroom' ? workspace.route.value.id : undefined);
const section = computed(() => workspace.route.value.kind === 'classroom' ? workspace.route.value.section : 'observe');
const tabs=[{id:'observe',label:'观察',tone:'green',testId:'online-section-observe'},{id:'handoff',label:'交接',tone:'blue',testId:'online-section-handoff'},{id:'materials',label:'资料',tone:'red',testId:'online-section-materials'}] as const;
const info = ref<'home' | 'members' | 'indicators' | 'invitations'>('home');
const stage = ref<HTMLElement>();
let pageMotion: PageTransition | undefined;
function setInfo(next: typeof info.value) { if (next === info.value) return; pageMotion?.cancel(); pageMotion = transitionPage(stage.value, () => { info.value = next; }, next === 'home' ? -1 : 1); }
onBeforeUnmount(() => pageMotion?.cancel());
const visited = ref(new Set<string>([section.value]));
watch(section, next => { visited.value.add(next); info.value = 'home'; });
const own = computed(() => classroom.value?.members.find(item => item.memberId === workspace.store.member?.id));
const assigned = computed(() => classroom.value?.assignments.some(item => item.memberId === workspace.store.member?.id));
const cards = computed<StudentCard[]>(() => classroom.value?.students.filter(student => classroom.value?.assignments.some(item => item.studentId === student.id && item.memberId === workspace.store.member?.id)).map(student => ({ ...student, tone: studentCardTone(classroom.value!.students.indexOf(student)), caption: '记录与指标', actionOnly: true, testId: 'online-student-' + student.id })) ?? []);
const goLabel = computed(() => own.value?.observation.state === 'paused' ? '继续观察' : own.value?.observation.state === 'observing' ? '进入观察' : '开始观察');
const goVisible = computed(() => own.value && own.value.observation.state !== 'completed' && (classroom.value?.status === 'open' || own.value.observation.startedAt));
const caption = computed(() => classroom.value ? stateNames[classroom.value.status] + ' · ' + (own.value ? stateNames[own.value.observation.state] : '尚未加入') : (workspace.store.member?.displayName || '') + ' · ' + (workspace.store.isAdmin ? '管理员' : '观察员'));
function back() { if (info.value !== 'home') setInfo('home'); else workspace.back(); }
function readStudent(card: StudentCard, button: HTMLButtonElement) { workspace.runtime.read(button, card.id); }
</script>
<template>
  <WorkspaceFrame :title="classroom?.title || summary?.title || '课堂详情'" :caption="caption" :section="section" :data-class-id="pageClassId" back @back="back">
    <main v-if="!classroom" class="pilot-content"><p class="online-caption">{{ workspace.store.loading || workspace.loadingRoute.value ? '正在读取课堂…' : summary?.joined ? '课堂详情待核对，请刷新。' : '加入后可查看名单和同课资料。' }}</p><KdlButton tone="green" priority="primary" v-if="summary?.canJoin"  data-testid="online-detail-join" :disabled="workspace.store.writing" @click="workspace.act('joinClass', { classId: workspace.store.selectedId })">加入课堂</KdlButton><KdlButton v-if="!summary && !workspace.store.loading"  @click="workspace.back">返回课堂列表</KdlButton></main>
    <main v-else class="pilot-content">
      <KdlTaskTabs v-if="section !== 'manage'" :model-value="section" :items="tabs" label="课堂任务" @change="workspace.switchSection($event as 'observe'|'handoff'|'materials')" />
      <div ref="stage" class="pilot-task-stage">
        <section :hidden="section !== 'observe'" v-show="section === 'observe'" class="online-class-primary pilot-observe" data-testid="pilot-observe" :inert="workspace.runtime.preparing.value" :data-entry-phase="workspace.runtime.preparing.value ? 'preparing' : 'idle'"><div class="online-my-objects"><StudentDeck v-if="cards.length" :cards="cards" test-id="online-own-deck" @select="readStudent" /><p v-else class="online-empty-stage">{{ own ? '领取学生卡牌，准备开始观察' : '加入后选择你负责的学生' }}</p></div>
          <footer class="online-observe-footer"><KdlGoButton v-if="goVisible" class="online-go" data-testid="online-go" :aria-label="goLabel" :disabled="!assigned || workspace.store.writing || workspace.runtime.preparing.value" :aria-busy="workspace.runtime.preparing.value" @click="workspace.runtime.observe(classroom)"></KdlGoButton><div class="online-observe-auxiliary"><strong v-if="goVisible" role="status" data-testid="online-entry-status">{{ workspace.runtime.preparing.value ? '正在准备观察…' : goLabel }}</strong><KdlButton tone="green" priority="primary" v-if="!own && classroom.status === 'open'"  @click="workspace.act('joinClass', { classId: classroom.id })">加入课堂</KdlButton><KdlButton v-if="own && own.observation.state !== 'completed' && classroom.status === 'open' && classroom.students.some(student => !classroom!.assignments.some(item => item.studentId === student.id))"  data-testid="online-claim" @click="workspace.open('claim', $event.currentTarget as HTMLElement)">{{ assigned ? '领取更多对象' : '领取观察对象' }}</KdlButton><KdlButton v-if="own?.observation.state === 'observing'"  @click="workspace.act('observationAction', { classId: classroom.id, action: 'pause' })">暂时退出</KdlButton><KdlButton v-if="own?.observation.startedAt && !goVisible"  @click="workspace.runtime.observe(classroom, true)">查看本机记录</KdlButton><KdlButton v-if="own && classroom.status !== 'open' && own.observation.state !== 'completed'"  @click="workspace.open('complete', $event.currentTarget as HTMLElement)">完成自己的观察</KdlButton></div></footer>
        </section>
        <HandoffView v-if="visited.has('handoff') && workspace.store.member" :hidden="section !== 'handoff'" v-show="section === 'handoff'" :classroom="classroom" :member="workspace.store.member" @delegated="workspace.open('delegated', $event)" />
        <MaterialsView v-if="visited.has('materials')" :hidden="section !== 'materials'" v-show="section === 'materials'" :classroom="classroom" :active="section === 'materials'" />
        <ClassroomManagement v-if="section === 'manage'" :info="info" :classroom="classroom" @update:info="setInfo" />
      </div>
    </main>
  </WorkspaceFrame>
</template>
