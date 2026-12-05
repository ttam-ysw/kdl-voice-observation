<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from 'vue';
import StudentCardSurface from './StudentCardSurface.vue';
import KdlDialog from '../ui/components/KdlDialog.vue';
import KdlBackButton from '../ui/components/KdlBackButton.vue';
import KdlButton from '../ui/components/KdlButton.vue';
import type { DialogMotionContext } from '../ui/dialog/types.ts';
import type { LocalController, LocalSnapshot } from '../local-contracts.ts';
const props=defineProps<{controller:LocalController;subject:{name:string;tone:string};title:string;trigger:HTMLElement;host:HTMLElement}>(),emit=defineEmits<{close:[];detail:[id:string,trigger:HTMLElement,host:HTMLElement];all:[]}>();
const dialog=ref<InstanceType<typeof KdlDialog>>(),surface=ref<InstanceType<typeof StudentCardSurface>>(),snapshot=shallowRef<LocalSnapshot>(props.controller.snapshot());
const rows=computed(()=>snapshot.value.records.filter(r=>!r.revoked&&r.subjectNames?.includes(props.subject.name)));
let unsubscribe:(()=>void)|null=null,showAll=false;
async function close(all=false){showAll=all;await dialog.value?.close('back');}
function closed(){emit('close');if(showAll)emit('all');}
function cardMotion(context:DialogMotionContext){return surface.value!.start(context.panel,props.trigger);}
onMounted(()=>{unsubscribe=props.controller.subscribe(value=>snapshot.value=value);});
onBeforeUnmount(()=>{unsubscribe?.();});
</script>
<template><KdlDialog ref="dialog" class="online-dialog online-material-dialog pilot-local-subject" :class="'tone-'+subject.tone" data-testid="pilot-local-subject" title="对象观察记录" :host="host" :trigger="trigger" variant="custom" :create-motion="cardMotion" @close="closed"><StudentCardSurface ref="surface" :enabled="true"><div class="records-panel"><nav class="simple-nav"><span>{{ title }}</span><KdlBackButton data-action="close-subject" label="收起对象记录" @click="close()"/></nav><header class="record-header"><span class="chip" :class="'tone-'+subject.tone">{{ subject.name }}</span><div><h2>{{ rows.length }} 条观察记录</h2><p>点右上角三个点，逐项复核</p></div></header><div class="record-list"><article v-for="record in rows" :key="record.id" class="record"><div class="record-meta"><span>#{{ record.sequence }}　{{ record.at }}</span><KdlButton :data-record="record.id" :aria-label="'复核第 '+record.sequence+' 条'" @click="emit('detail',record.id,$event.currentTarget as HTMLElement,dialog!.element!)">•••</KdlButton></div><p>{{ record.editedText ?? record.rawText }}</p><small>{{ record.statusText || '原文已保存' }}</small></article><article v-if="!rows.length" class="record"><p>暂时没有已归属于这个对象的记录。对象待确认的内容可在课堂记录中查看。</p></article></div><KdlButton data-action="view-all" @click="close(true)">查看本课全部记录</KdlButton></div></StudentCardSurface></KdlDialog></template>
<style scoped>.pilot-local-subject{width:min(358px,calc(100vw - 32px));height:min(680px,calc(100dvh - 100px));padding:0;border:1px solid var(--accent);background:var(--soft);border-radius:22px;overflow:hidden}.pilot-local-subject:deep(.online-card-detail-back){display:flex;flex-direction:column;padding:0!important}.records-panel{width:100%;height:100%;padding:16px;display:flex;flex-direction:column;gap:16px;min-height:0;overflow:hidden}.pilot-local-subject:deep(.online-card-detail-front>.subject-card){position:absolute;inset:0!important;width:100%!important;height:100%!important;transform:none!important;transition:none!important;margin:0}.record-list{min-height:0;flex:1;overflow:auto}.record-header,.simple-nav,.records-panel>.kdl-button{flex:none}</style>
