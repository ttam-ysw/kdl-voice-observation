<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue';
import { zipSync } from 'fflate';
import { KdlActionBar, KdlBackButton, KdlButton, KdlDialog, KdlNativeSelect, KdlNotice, KdlScrollRegion, KdlTaskTabs } from '../../../src/ui/index.ts';
import { TGMD_SKILLS } from '../../../src/tgmd/domain.ts';
import { createTgmdA4Pdf, TGMD_A4, type TgmdA4Page } from '../../../src/tgmd/a4.ts';

const props = defineProps<{ simplified: boolean; scenario: string }>();
const emit = defineEmits<{ notice: [message: string] }>();
type Score = 0 | 1 | null;
type Person = { id: string; name: string; sex: '男' | '女'; age: string; owner: string; absent: boolean; pending: boolean; scores: Score[] };
const sampleScores = (empty: number[] = []): Score[] => Array.from({ length: 100 }, (_, index) => empty.includes(index) ? null : index % 7 === 0 ? 0 : 1);
const students = ref<Person[]>([
  { id: 'mine', name: '林晓晴', sex: '女', age: '7岁2个月', owner: '林老师', absent: false, pending: false, scores: sampleScores([2, 3, 35, 78]) },
  { id: 'other', name: '周亦辰', sex: '男', age: '7岁5个月', owner: '陈老师', absent: false, pending: false, scores: sampleScores() },
  { id: 'unassigned', name: '陈星禾', sex: '男', age: '7岁1个月', owner: '', absent: false, pending: false, scores: Array<Score>(100).fill(null) },
  { id: 'absent', name: '许安然', sex: '女', age: '7岁6个月', owner: '林老师', absent: true, pending: false, scores: Array<Score>(100).fill(null) },
  { id: 'handoff', name: '赵沐阳', sex: '男', age: '7岁3个月', owner: '林老师', absent: false, pending: true, scores: sampleScores([72, 73]) },
]);
const completedStudents = ref<Person[]>([{ id: 'completed', name: '宋知遥', sex: '女', age: '7岁4个月', owner: '林老师', absent: false, pending: false, scores: sampleScores() }]);
const assessmentState = ref('ongoing'), tab = ref('all'), view = ref<'list' | 'score' | 'report'>('list');
const expanded = ref(''), selectedId = ref('mine'), scroll = ref<InstanceType<typeof KdlScrollRegion>>();
const roster = computed(() => assessmentState.value === 'completed' ? completedStudents.value : students.value);
const shown = computed(() => tab.value === 'mine' ? roster.value.filter(person => person.owner === '林老师') : roster.value);
const selected = computed(() => roster.value.find(person => person.id === selectedId.value) ?? roster.value[0]!);
const filled = (person: Person) => person.scores.filter(value => value !== null).length;
const editable = (person: Person) => assessmentState.value === 'ongoing' && person.owner === '林老师' && !person.pending;
const canScore = (person: Person) => editable(person) && !person.absent;
// J05 follows the real all-progress predicate. Unassigned and score entries retain their report menu.
const hideDuplicateReport = (person: Person) => props.simplified && tab.value === 'all' && Boolean(person.owner) && !canScore(person);
const stateLabel = (person: Person) => assessmentState.value === 'completed' ? '测评已结束' : person.pending ? '交接待接' : person.absent ? '本次缺席' : !person.owner ? '待领取' : person.owner === '林老师' ? '我的评分' : '同事负责';
const missing = computed(() => selected.value.scores.reduce<number[]>((result, value, index) => { if (value === null) result.push(index); return result; }, []));
const locatedIndex = ref(-1), scoreValues = [0, 1] as const, trials = [0, 1] as const;
let previousMissing = -1, listScrollTop = 0;
function choose(person: Person, destination: 'score' | 'report') {
  if (destination === 'score' && !canScore(person)) return;
  if (view.value === 'list') listScrollTop = scroll.value?.getElement()?.scrollTop ?? 0;
  selectedId.value = person.id; view.value = destination; expanded.value = ''; locatedIndex.value = -1; previousMissing = -1; reportPage.value = 0;
  if (destination === 'report') void refreshReport();
}
async function backToList() { view.value = 'list'; await nextTick(); const region = scroll.value?.getElement(); if (region) region.scrollTop = listScrollTop; }
function claim(person: Person) {
  if (person.owner || assessmentState.value !== 'ongoing') return;
  person.owner = '林老师'; emit('notice', `已在演示中领取${person.name}，现在可以评分。`);
}
function setScore(index: number, value: 0 | 1) {
  if (!canScore(selected.value)) return;
  selected.value.scores[index] = selected.value.scores[index] === value ? null : value;
}
async function locateMissing() {
  const index = missing.value.find(value => value > previousMissing) ?? missing.value[0];
  if (index === undefined) return;
  previousMissing = index; locatedIndex.value = index; await nextTick();
  const cell = scroll.value?.getElement()?.querySelector<HTMLElement>(`[data-cell-index="${index}"]`);
  cell?.scrollIntoView({ behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth', block: 'center' });
  cell?.querySelector<HTMLButtonElement>('button')?.focus({ preventScroll: true });
  emit('notice', `已定位第${Math.floor(index / 2) + 1}项标准、第${index % 2 + 1}次的空缺。`);
}
const dialog = ref<InstanceType<typeof KdlDialog>>(), dialogMode = ref<'' | 'handoff' | 'exports'>(''), trigger = ref<HTMLElement>();
const handoffPerson = ref<Person>();
function openHandoff(person: Person, event: MouseEvent) { handoffPerson.value = person; trigger.value = event.currentTarget as HTMLElement; dialogMode.value = 'handoff'; }
async function sendHandoff() {
  const person = handoffPerson.value;
  if (!person || !canScore(person)) return;
  person.pending = true;
  emit('notice', `交接已发给陈老师，接受前${person.name}仍归林老师负责；待接收期间暂停评分。`);
  await dialog.value?.close('submit');
}
function acceptHandoff(person: Person) {
  if (!person.pending) return;
  person.pending = false; person.owner = '陈老师';
  emit('notice', `已模拟陈老师接受交接，${person.name}的原评分保留，负责人已更新。`);
}
function cancelHandoff(person: Person) { person.pending = false; emit('notice', '已取消演示交接，原负责人和评分保留。'); }
function openExports(event: MouseEvent) { trigger.value = event.currentTarget as HTMLElement; dialogMode.value = 'exports'; }

const reportPage = ref(0), reportUrls = ref<string[]>([]), reportPages = ref<TgmdA4Page[]>([]), reportBusy = ref(false), exportBusy = ref(false), reportError = ref('');
let reportGeneration = 0;
const shareAvailable = typeof navigator !== 'undefined' && typeof navigator.share === 'function' && typeof navigator.canShare === 'function';
const reportTitle = computed(() => `${selected.value.name} · 动作发展报告`);
function releaseReport() { reportGeneration++; reportUrls.value.forEach(url => URL.revokeObjectURL(url)); reportUrls.value = []; reportPages.value = []; reportBusy.value = false; }
function canvasPage(person: Person, page: number): HTMLCanvasElement {
  const canvas = document.createElement('canvas'); canvas.width = TGMD_A4.width; canvas.height = TGMD_A4.height;
  const context = canvas.getContext('2d'); if (!context) throw new Error('当前浏览器无法生成报告图片。');
  context.scale(2, 2); context.fillStyle = '#fff'; context.fillRect(0, 0, 800, 1132);
  const text = (value: string, x: number, y: number, size = 16, color = '#203246', weight = 400) => { context.fillStyle = color; context.font = `${weight} ${size}px "Microsoft YaHei", "PingFang SC", sans-serif`; context.fillText(value, x, y); };
  ['#c93430', '#155eef', '#248641'].forEach((color, index) => { context.fillStyle = color; context.fillRect(48 + index * 235, 38, 235, 5); });
  text('KDL · TGMD', 48, 79, 18, '#248641', 800); text('虚构演示 · 非真实测评结果', 480, 79, 16, '#c93430', 700);
  text(`${person.name} · 动作发展报告`, 48, 130, 29, '#203246', 700);
  text(`青禾小学（虚构） · 二年级2班 · ${person.sex} · ${person.age}`, 48, 168, 17, '#617084');
  text(`2026-10-29  |  已填 ${filled(person)} / 100 格  |  ${stateLabel(person)}`, 48, 199, 16, '#617084');
  if (page === 0) {
    text('动作表现雷达图', 48, 253, 22, '#203246', 700);
    const centerX = 400, centerY = 437, radius = 141;
    for (let ring = 1; ring <= 4; ring++) {
      context.beginPath(); TGMD_SKILLS.forEach((_, index) => { const angle = index / 13 * Math.PI * 2 - Math.PI / 2; const x = centerX + Math.cos(angle) * radius * ring / 4, y = centerY + Math.sin(angle) * radius * ring / 4; if (index === 0) context.moveTo(x, y); else context.lineTo(x, y); }); context.closePath(); context.strokeStyle = '#dce5e9'; context.stroke();
    }
    if (!person.absent && filled(person) === 100) {
      context.beginPath();
      TGMD_SKILLS.forEach((skill, index) => { const score = person.scores.slice(skill.offset, skill.offset + skill.max).filter(value => value === 1).length / skill.max; const angle = index / 13 * Math.PI * 2 - Math.PI / 2; const x = centerX + Math.cos(angle) * radius * score, y = centerY + Math.sin(angle) * radius * score; if (index === 0) context.moveTo(x, y); else context.lineTo(x, y); });
      context.closePath(); context.fillStyle = '#24864133'; context.fill(); context.strokeStyle = '#248641'; context.lineWidth = 2; context.stroke();
    } else {
      context.fillStyle = '#ffffffec'; context.fillRect(285, 405, 230, 63);
      text(person.absent ? '本次缺席，暂不绘制' : '评分未齐，暂不绘制', 309, 432, 17, '#617084');
      text('未填项不会按 0 分显示', 309, 457, 15, '#617084');
    }
    TGMD_SKILLS.forEach((skill, index) => { const angle = index / 13 * Math.PI * 2 - Math.PI / 2; context.textAlign = Math.cos(angle) > .15 ? 'left' : Math.cos(angle) < -.15 ? 'right' : 'center'; text(skill.name, centerX + Math.cos(angle) * 169, centerY + Math.sin(angle) * 164 + 5, 14); }); context.textAlign = 'left';
    text('标准分比较 · 布局示例', 48, 666, 23, '#203246', 700);
    const bars = [{ name: '移动', value: 12, color: '#155eef' }, { name: '操控', value: 10, color: '#248641' }];
    bars.forEach((bar, index) => { const y = 700 + index * 59; text(bar.name, 48, y + 24, 18); context.fillStyle = '#edf1f5'; context.fillRect(124, y, 560, 32); context.fillStyle = bar.color; context.fillRect(124, y, 560 * bar.value / 20, 32); text(`示例 ${bar.value}`, 137 + 560 * bar.value / 20, y + 24, 17, bar.color, 700); });
    text('发展商数位置 · 布局示例', 48, 875, 23, '#203246', 700);
    context.fillStyle = '#e9edf2'; context.fillRect(68, 938, 646, 13); const markerX = 68 + (106 - 55) / 90 * 646;
    context.fillStyle = '#c93430'; context.beginPath(); context.arc(markerX, 944, 12, 0, Math.PI * 2); context.fill();
    text('55', 58, 979, 16, '#617084'); text('100', 380, 979, 16, '#617084'); text('145', 694, 979, 16, '#617084'); text('示例 106', markerX - 35, 920, 17, '#c93430', 700);
  } else {
    text('动作评分明细', 48, 260, 24, '#203246', 700);
    text('动作', 62, 309, 17, '#617084'); text('已填格数', 431, 309, 17, '#617084'); text('已录入得分', 590, 309, 17, '#617084');
    TGMD_SKILLS.forEach((skill, index) => { const y = 348 + index * 43; const values = person.scores.slice(skill.offset, skill.offset + skill.max); if (index % 2 === 0) { context.fillStyle = '#f5f7fa'; context.fillRect(48, y - 26, 704, 43); } text(skill.name, 62, y, 18); text(`${values.filter(value => value !== null).length} / ${skill.max}`, 454, y, 17); text(`${values.filter(value => value === 1).length}`, 624, y, 17); });
    text('本页反映你在演示中输入的分值。', 48, 961, 18, '#617084');
    text('未填格不代表 0 分；第一页面图表中的标准分与商数为布局示例。', 48, 997, 17, '#617084');
  }
  text('仅供界面体验；标准分与商数为示例值，不用于学生评价或诊断。', 48, 1059, 16, '#c93430');
  text(`KDL 精简界面演示  ·  A4  ·  ${page + 1} / 2`, 48, 1090, 14, '#617084');
  return canvas;
}
async function refreshReport() {
  releaseReport(); const generation = reportGeneration; const person: Person = { ...selected.value, scores: [...selected.value.scores] };
  reportBusy.value = true; reportError.value = '';
  try {
    await document.fonts?.ready;
    const pages: TgmdA4Page[] = [];
    for (let index = 0; index < 2; index++) {
      const canvas = canvasPage(person, index);
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob(value => value ? resolve(value) : reject(new Error('演示报告生成失败，请重试。')), 'image/png'));
      pages.push({ blob, page: index + 1, total: 2, section: index === 0 ? '图表概览' : '动作明细' });
    }
    if (generation !== reportGeneration) return;
    reportPages.value = pages; reportUrls.value = pages.map(page => URL.createObjectURL(page.blob));
  } catch (error) { if (generation === reportGeneration) reportError.value = error instanceof Error ? error.message : String(error); }
  finally { if (generation === reportGeneration) reportBusy.value = false; }
}
function download(blob: Blob, filename: string) { const url = URL.createObjectURL(blob); const link = document.createElement('a'); link.href = url; link.download = filename; link.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
async function exportReport(format: 'pdf' | 'zip' | 'png' | 'share') {
  if (exportBusy.value || reportBusy.value || !reportPages.value.length) return;
  exportBusy.value = true; const name = `KDL_虚构演示_${selected.value.name}`, pages = [...reportPages.value], page = pages[reportPage.value]!;
  try {
    if (format === 'pdf') download(await createTgmdA4Pdf(pages), `${name}_A4.pdf`);
    else if (format === 'zip') {
      const files: Record<string, Uint8Array> = {};
      for (const item of pages) files[`演示_A4_${item.page}.png`] = new Uint8Array(await item.blob.arrayBuffer());
      const bytes = zipSync(files, { level: 0 }); download(new Blob([bytes.slice().buffer], { type: 'application/zip' }), `${name}_全部分页图片.zip`);
    } else if (format === 'share') {
      const file = new File([page.blob], `${name}_${page.page}.png`, { type: 'image/png' });
      if (shareAvailable && navigator.canShare({ files: [file] })) { await navigator.share({ files: [file], title: 'KDL虚构演示报告' }); emit('notice', '已交给设备分享面板处理。'); return; }
      emit('notice', '此设备不支持文件分享，已改为下载本页图片。'); download(page.blob, `${name}_${page.page}.png`); return;
    } else download(page.blob, `${name}_第${page.page}页.png`);
    emit('notice', '已生成标明“虚构演示”的文件，请在浏览器下载中查看。');
  } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) emit('notice', error instanceof Error ? error.message : '导出未完成，请重试。'); }
  finally { exportBusy.value = false; }
}
watch(assessmentState, () => { view.value = 'list'; expanded.value = ''; selectedId.value = roster.value[0]!.id; releaseReport(); });
watch(tab, () => { expanded.value = ''; });
watch(view, value => { if (value !== 'report') releaseReport(); });
onBeforeUnmount(releaseReport);
</script>

<template>
  <section class="demo-tgmd" data-testid="demo-tgmd">
    <template v-if="view === 'list'">
      <header class="dt-context"><div><strong>二年级2班 · TGMD</strong><span>青禾小学 · 虚构名单</span></div><KdlNativeSelect v-model="assessmentState" aria-label="演示测评状态" data-testid="tgmd-assessment-state"><option value="ongoing">进行中测评</option><option value="completed">已结束测评</option></KdlNativeSelect></header>
      <KdlTaskTabs v-model="tab" :items="[{ id: 'all', label: '全场进度', testId: 'tgmd-tab-all' }, { id: 'mine', label: '我的学生', testId: 'tgmd-tab-mine' }]" label="TGMD演示名单" />
      <KdlNotice v-if="assessmentState === 'completed'" state="readonly" class="dt-notice">测评已结束，报告仍可查看与导出。</KdlNotice>
      <KdlScrollRegion ref="scroll" label="虚构学生名单" class="dt-scroll">
        <article v-for="(person, index) in shown" :key="person.id" class="dt-person" :data-testid="'tgmd-student-' + person.id" :data-report-hidden="hideDuplicateReport(person)">
          <div class="dt-person-main"><span class="dt-number" :data-tone="index % 3">{{ String(index + 1).padStart(2, '0') }}</span><div class="dt-person-name"><strong>{{ person.name }}</strong><span>{{ person.sex }} · {{ person.age }}</span></div>
            <KdlButton v-if="tab === 'all' && !person.owner" size="sm" tone="blue" :disabled="assessmentState === 'completed'" :data-testid="'tgmd-claim-' + person.id" @click="claim(person)">领取</KdlButton>
            <KdlButton v-else-if="tab === 'all' && canScore(person)" size="sm" tone="green" :data-testid="'tgmd-primary-score-' + person.id" @click="choose(person, 'score')">{{ filled(person) ? '继续评分' : '开始评分' }}</KdlButton>
            <KdlButton v-else-if="tab === 'all'" size="sm" tone="green" priority="quiet" :data-testid="'tgmd-primary-report-' + person.id" @click="choose(person, 'report')">查看报告</KdlButton>
            <KdlButton size="sm" priority="quiet" class="dt-more" :aria-label="person.name + '更多操作'" :aria-expanded="expanded === person.id" :data-testid="'tgmd-more-' + person.id" @click="expanded = expanded === person.id ? '' : person.id">⋯</KdlButton>
          </div>
          <p class="dt-person-status">{{ stateLabel(person) }} · {{ person.owner || '尚无负责人' }}<span v-if="!person.absent"> · {{ filled(person) }} / 100 格</span></p>
          <KdlActionBar v-if="tab === 'mine'" label="我的学生操作" layout="two-column" class="dt-actions"><KdlButton tone="blue" :disabled="!canScore(person)" :data-testid="'tgmd-primary-score-' + person.id" @click="choose(person, 'score')">{{ canScore(person) ? '继续评分' : '暂不可评分' }}</KdlButton><KdlButton :data-testid="'tgmd-primary-report-' + person.id" @click="choose(person, 'report')">查看报告</KdlButton></KdlActionBar>
          <div v-if="person.pending" class="dt-pending"><p>发给陈老师，待接受。负责人仍是{{ person.owner }}，评分暂锁定。</p><div class="dt-inline"><KdlButton size="sm" tone="green" :data-testid="'tgmd-accept-' + person.id" @click="acceptHandoff(person)">模拟陈老师接受</KdlButton><KdlButton size="sm" :data-testid="'tgmd-cancel-handoff-' + person.id" @click="cancelHandoff(person)">取消交接</KdlButton></div></div>
          <div v-if="expanded === person.id" class="dt-extra" :data-testid="'tgmd-expanded-' + person.id">
            <KdlButton v-if="!hideDuplicateReport(person)" size="sm" :data-testid="'tgmd-menu-report-' + person.id" @click="choose(person, 'report')">查看报告</KdlButton>
            <KdlButton v-if="canScore(person)" size="sm" tone="blue" :data-testid="'tgmd-send-handoff-' + person.id" @click="openHandoff(person, $event)">交接给老师</KdlButton>
            <KdlButton v-if="person.absent && editable(person)" size="sm" @click="person.absent = false; emit('notice', '已在演示中改为到场，可以继续评分。')">改为到场</KdlButton>
            <span v-if="hideDuplicateReport(person) && !canScore(person) && !person.absent" class="dt-quiet">报告从上方“查看报告”进入。</span>
          </div>
        </article>
        <p class="dt-list-foot">刷新演示后重置，不写入真实测评。</p>
      </KdlScrollRegion>
    </template>

    <template v-else-if="view === 'score'">
      <header class="dt-page-heading"><KdlBackButton label="返回学生名单" data-testid="tgmd-score-back" @click="backToList"/><div><strong>{{ selected.name }} · 评分</strong><span>{{ selected.sex }} · {{ selected.age }} · 已填 {{ filled(selected) }}/100</span></div></header>
      <p class="dt-score-hint">同页填写两次正式试次；练习不计分。再点已选分值可清空。</p>
      <KdlScrollRegion ref="scroll" label="全部动作的双次评分" class="dt-scroll dt-scoring" data-testid="tgmd-score-scroll">
        <section v-for="skill in TGMD_SKILLS" :key="skill.id" class="dt-skill" :data-testid="'tgmd-skill-' + skill.id"><h3>{{ skill.name }} <span>{{ skill.category === 'locomotor' ? '移动技能' : '操控技能' }}</span></h3>
          <div v-for="(criterion, criterionIndex) in skill.criteria" :key="criterionIndex" class="dt-criterion"><p>{{ criterionIndex + 1 }}. {{ criterion }}</p><div class="dt-trials"><div v-for="trial in trials" :key="trial" class="dt-trial" :class="{ 'dt-located': locatedIndex === skill.offset + criterionIndex * 2 + trial }" :data-cell-index="skill.offset + criterionIndex * 2 + trial"><span>第{{ trial + 1 }}次</span><div class="dt-score-pair"><KdlButton v-for="value in scoreValues" :key="value" :tone="selected.scores[skill.offset + criterionIndex * 2 + trial] === value ? (value ? 'green' : 'red') : 'neutral'" :priority="selected.scores[skill.offset + criterionIndex * 2 + trial] === value ? 'primary' : 'secondary'" :aria-pressed="selected.scores[skill.offset + criterionIndex * 2 + trial] === value" :aria-label="skill.name + '标准' + (criterionIndex + 1) + '第' + (trial + 1) + '次：' + value + '分'" :data-testid="'tgmd-score-' + (skill.offset + criterionIndex * 2 + trial) + '-' + value" @click="setScore(skill.offset + criterionIndex * 2 + trial, value)">{{ value }}</KdlButton></div></div></div></div>
        </section>
      </KdlScrollRegion>
      <KdlActionBar label="评分操作" layout="two-column" class="dt-footer"><KdlButton tone="blue" :disabled="!missing.length" data-testid="tgmd-locate-missing" @click="locateMissing">{{ missing.length ? `定位空缺（${missing.length}）` : '已无空缺' }}</KdlButton><KdlButton data-testid="tgmd-score-report" @click="choose(selected, 'report')">查看报告</KdlButton></KdlActionBar>
    </template>

    <template v-else>
      <header class="dt-page-heading"><KdlBackButton label="返回学生名单" data-testid="tgmd-report-back" @click="backToList"/><div><strong>{{ reportTitle }}</strong><span>A4 · {{ reportPage + 1 }}/2页 · 虚构演示</span></div></header>
      <KdlScrollRegion label="演示A4报告" class="dt-scroll dt-report-scroll">
        <KdlNotice state="pending" class="dt-notice">图表中的标准分、商数为布局示例，不用于真实评价。</KdlNotice>
        <KdlNotice v-if="filled(selected) < 100 || selected.absent" state="pending" class="dt-notice">{{ selected.absent ? '本次缺席；' : '' }}已填 {{ filled(selected) }}/100 格，可导出已有内容。</KdlNotice>
        <p v-if="reportBusy" role="status">正在生成两页演示报告…</p>
        <KdlNotice v-if="reportError" state="error">{{ reportError }} <KdlButton @click="refreshReport">重新生成</KdlButton></KdlNotice>
        <img v-if="reportUrls[reportPage]" class="dt-a4" :src="reportUrls[reportPage]" :alt="reportTitle + '，第' + (reportPage + 1) + '页，虚构演示'" data-testid="tgmd-a4-image"/>
        <KdlActionBar label="报告翻页" layout="two-column" class="dt-actions"><KdlButton :disabled="reportPage === 0" data-testid="tgmd-report-previous" @click="reportPage--">上一页</KdlButton><KdlButton :disabled="reportPage === 1" data-testid="tgmd-report-next" @click="reportPage++">下一页</KdlButton></KdlActionBar>
      </KdlScrollRegion>
      <KdlActionBar label="导出演示报告" layout="two-column" class="dt-footer"><KdlButton tone="blue" priority="primary" :disabled="reportBusy || !reportPages.length" :busy="exportBusy" data-testid="tgmd-download-pdf" @click="exportReport('pdf')">下载 A4 PDF</KdlButton><KdlButton v-if="simplified" :disabled="reportBusy || !reportPages.length" data-testid="tgmd-export-more" @click="openExports">图片与分享</KdlButton><template v-else><KdlButton :disabled="reportBusy || exportBusy || !reportPages.length" data-testid="tgmd-download-zip" @click="exportReport('zip')">全部分页图片</KdlButton><KdlButton :disabled="reportBusy || exportBusy || !reportPages.length" data-testid="tgmd-download-png" @click="exportReport('png')">保存本页图片</KdlButton><KdlButton v-if="shareAvailable" :disabled="reportBusy || exportBusy || !reportPages.length" data-testid="tgmd-share" @click="exportReport('share')">分享本页图片</KdlButton></template></KdlActionBar>
    </template>

    <KdlDialog v-if="dialogMode" ref="dialog" :title="dialogMode === 'handoff' ? '交接给老师' : '图片与分享'" :trigger="trigger" bounded :before-close="() => !exportBusy" :max-width="390" @closed="dialogMode = ''">
      <div class="dt-dialog"><template v-if="dialogMode === 'handoff'"><h3>交接 {{ handoffPerson?.name }}</h3><p>发给陈老师后需对方接受，才会转移负责人；已有评分保持。</p><KdlButton tone="green" priority="primary" data-testid="tgmd-confirm-handoff" @click="sendHandoff">发给陈老师</KdlButton></template><template v-else><h3>图片与分享</h3><KdlButton :disabled="exportBusy" data-testid="tgmd-download-zip" @click="exportReport('zip')">全部分页图片 · ZIP</KdlButton><KdlButton :disabled="exportBusy" data-testid="tgmd-download-png" @click="exportReport('png')">保存第 {{ reportPage + 1 }} 页 · PNG</KdlButton><KdlButton v-if="shareAvailable" :disabled="exportBusy" data-testid="tgmd-share" @click="exportReport('share')">用设备分享本页</KdlButton><p v-else class="dt-quiet">此设备未提供文件分享，可保存图片后分享。</p></template><KdlButton priority="quiet" :disabled="exportBusy" data-testid="tgmd-dialog-close" @click="dialog?.close('back')">收起</KdlButton></div>
    </KdlDialog>
  </section>
</template>

<style scoped src="./tgmd-demo.css"></style>
