<script setup lang="ts">
import { KdlButton } from '../ui/index.ts';

import {onBeforeUnmount,ref} from 'vue';
import type {MaterialsSnapshot} from '../contracts.ts';
import type {RequestOptions} from '../api.ts';
import {exportOnlineMaterials} from '../services/online-material-export.ts';
const props=defineProps<{snapshot:MaterialsSnapshot;request:(path:string,options?:RequestOptions)=>Promise<unknown>;refresh:()=>Promise<MaterialsSnapshot>}>();
const busy=ref(false),fault=ref(''),notice=ref('');let alive=true;const abort=new AbortController();
async function download(includeAudio:boolean){if(busy.value)return;busy.value=true;fault.value=notice.value='';const id=props.snapshot.classroom.id;
 try{const latest=await props.refresh();if(!alive||latest.classroom.id!==id)return;const copy=JSON.parse(JSON.stringify(latest)) as MaterialsSnapshot;const result=await exportOnlineMaterials({classroom:copy.classroom,materials:copy.materials,evidenceBundles:copy.bundles,includeAudio,isCurrent:()=>alive&&props.snapshot.classroom.id===id,fetchAudio:async material=>{const bytes=await props.request('/api/online/materials/'+encodeURIComponent(material.id)+'/audio',{binary:true,signal:abort.signal});if(!(bytes instanceof Uint8Array)&&!(bytes instanceof ArrayBuffer))throw Error('原音字节无法核对。');return bytes;}});if(!alive||props.snapshot.classroom.id!==id)return;const url=URL.createObjectURL(new Blob([new Uint8Array(result.bytes).buffer],{type:'application/zip'})),link=document.createElement('a');link.href=url;link.download=result.filename;document.body.append(link);try{link.click();}finally{link.remove();}window.setTimeout(()=>URL.revokeObjectURL(url),60000);notice.value=`已导出当前已有资料${includeAudio?'及可核验原音':''}；缺料、未知和历史版本在索引中保留。`;
 }catch(e){if(alive)fault.value=e instanceof Error?e.message:'导出未完成，原资料保留。';}finally{if(alive)busy.value=false;}}
onBeforeUnmount(()=>{alive=false;abort.abort();});
</script>
<template><section class="pilot-shared-exports pilot-form" data-pilot-surface="shared-exports" data-testid="online-material-utility-panel"><h3>导出课堂资料</h3><div class="pilot-scroll"><p>{{snapshot.classroom.title}} · 当前{{snapshot.materials.length}}份短观察。</p><p>导出当前服务器已提供的文字、证据和来源索引。原音未齐、待处理、设备状态未知会保留说明；后续补齐可以再次导出，旧文件不会改写。</p><p>访谈有各自的文字、索引与原音导出入口，可从“访谈”打开。</p><p>采集时负责学生与证据对象分别记录；关联不代表证据充分或学生评价。</p></div><footer class="online-actions"><KdlButton tone="blue"  data-testid="online-material-export-text" :disabled="busy" @click="download(false)">导出文字与索引</KdlButton><KdlButton tone="green" priority="primary"  data-testid="online-material-export-audio" :disabled="busy" @click="download(true)">导出文字与原音</KdlButton></footer><p v-if="fault" class="online-error" role="alert">{{fault}}</p><p v-if="notice" class="online-caption" role="status">{{notice}}</p></section></template>
