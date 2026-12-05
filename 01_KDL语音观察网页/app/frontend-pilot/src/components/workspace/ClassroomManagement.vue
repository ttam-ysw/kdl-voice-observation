<script setup lang="ts">
import { computed } from 'vue';
import { KdlActionBar, KdlButton, KdlEmptyState, KdlInfoCard, KdlScrollRegion, KdlStatus } from '../../ui/index.ts';
import type { Classroom } from '../../contracts.ts';
import { stateNames } from '../../contracts.ts';
import { useWorkspace } from '../../workspace.ts';
const props = defineProps<{ classroom: Classroom; info: 'home' | 'members' | 'indicators' | 'invitations' }>();
const emit = defineEmits<{ 'update:info': [value: 'home' | 'members' | 'indicators' | 'invitations'] }>();
const workspace = useWorkspace();
const invitations = computed(() => workspace.store.workspace?.invitations.filter(item => item.classId === props.classroom.id && item.status === 'pending') ?? []);
const asTime = (value: string) => new Date(value).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false });
</script>
<template>
  <section class="kdl-class-management" data-testid="online-management-detail">
    <KdlScrollRegion label="课堂管理详情" class="kdl-class-management__content">
      <template v-if="info === 'home'">
        <KdlInfoCard compact>
          <KdlStatus :state="classroom.status === 'open' ? 'success' : 'normal'">{{ stateNames[classroom.status] }}</KdlStatus>
          <p>{{ asTime(classroom.plannedStartAt) }} — {{ asTime(classroom.plannedEndAt) }}</p>
        </KdlInfoCard>
        <KdlActionBar label="课堂资料" layout="two-column">
          <KdlButton @click="emit('update:info', 'members')">观察员 · {{ classroom.members.length }}</KdlButton>
          <KdlButton @click="emit('update:info', 'indicators')">计划指标 · {{ classroom.indicatorIds.length }}</KdlButton>
        </KdlActionBar>
        <section v-if="workspace.store.isAdmin && classroom.status === 'open'" aria-label="管理本课">
          <h2>管理本课</h2>
          <KdlActionBar label="课堂管理操作" layout="two-column">
            <KdlButton tone="neutral" data-testid="online-class-settings" @click="workspace.open('class', $event.currentTarget as HTMLElement)">课堂设置</KdlButton>
            <KdlButton data-testid="online-invite" @click="workspace.open('invite', $event.currentTarget as HTMLElement)">邀请观察员</KdlButton>
            <KdlButton data-testid="online-assign" @click="workspace.open('allocate', $event.currentTarget as HTMLElement)">分配给观察员</KdlButton>
            <KdlButton data-testid="online-delegated-open" @click="workspace.open('delegated', $event.currentTarget as HTMLElement)">代为交接</KdlButton>
            <KdlButton tone="red" class="kdl-class-management__close" data-testid="online-close-class" @click="workspace.open('closeClass', $event.currentTarget as HTMLElement)">结束课堂</KdlButton>
          </KdlActionBar>
        </section>
      </template>
      <template v-else-if="info === 'members'">
        <KdlInfoCard v-for="member in classroom.members" :key="member.memberId" compact>
          <h3>{{ workspace.store.memberName(member.memberId) }}</h3>
          <KdlStatus>{{ stateNames[member.observation.state] }}</KdlStatus>
        </KdlInfoCard>
        <KdlEmptyState v-if="!classroom.members.length" title="暂无观察员" />
      </template>
      <template v-else-if="info === 'indicators'">
        <KdlInfoCard v-for="id in classroom.indicatorIds" :key="id" compact>
          <h3>{{ id }}</h3><p>{{ workspace.store.workspace?.indicators.find(item => item.id === id)?.name }}</p>
        </KdlInfoCard>
        <KdlEmptyState v-if="!classroom.indicatorIds.length" title="本课尚未选择计划指标" />
      </template>
      <template v-else>
        <KdlInfoCard v-for="invitation in invitations" :key="invitation.id" compact>
          <h3>{{ workspace.store.memberName(invitation.toMemberId) }}</h3>
          <KdlButton :disabled="workspace.store.writing" @click="workspace.act('withdrawInvitation', { invitationId: invitation.id })">撤回邀请</KdlButton>
        </KdlInfoCard>
        <KdlEmptyState v-if="!invitations.length" title="暂无待接受邀请" />
      </template>
    </KdlScrollRegion>
  </section>
</template>
<style scoped>.kdl-class-management{display:flex;flex:1;min-height:0;min-width:0}.kdl-class-management__content{display:flex;flex-direction:column;gap:12px}.kdl-class-management__close{grid-column:1/-1}.kdl-class-management h2{margin:12px 0 4px;font-size:var(--kdl-ui-title-sm)}.kdl-class-management p{font-size:var(--kdl-ui-text-sm);color:var(--kdl-ui-muted)}</style>
