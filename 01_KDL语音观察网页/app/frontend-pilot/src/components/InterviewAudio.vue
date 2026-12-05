<script setup lang="ts">
import { KdlButton } from '../ui/index.ts';

import { vMediaPlayback, playCollectionAudio } from '../services/media-playback.ts';
import { computed, onBeforeUnmount, ref, watch } from 'vue';
import { pcmWaveBytes, wavePcmBytes } from '../../../contracts/interview-stream-contracts.ts';
import { interviewHash } from '../../../fusion/interview-session.mjs';
import { useInterviewStore } from '../stores/interviews.ts';
import type { FullInterview, InterviewAudioRange } from '../interview-types.ts';
const props=defineProps<{interview:FullInterview;range?:InterviewAudioRange|null;compact?:boolean;exact?:boolean;sourceIds?:string[];active?:boolean}>(),store=useInterviewStore();
const emit=defineEmits<{audition:[]; fullyPlayed:[]; listened:[source:{id:string;sha256:string}]}>();
const player=ref<HTMLAudioElement>(),url=ref(''),busy=ref(false),fault=ref('');let loadedSource:{id:string;sha256:string}|undefined;let generation=0,start=0,end=Infinity;
const sources=computed(()=>props.sourceIds ? props.interview.chunks.filter(c=>props.sourceIds!.includes(c.id)) : props.interview.chunks);
const segments=computed(()=>props.interview.segments.filter(segment=>!props.range||sources.value.some(c=>c.segmentId===segment.id&&c.endMs>props.range!.startMs&&c.startMs<props.range!.endMs)));
function release(){loadedSource=undefined;generation++;player.value?.pause();if(url.value)URL.revokeObjectURL(url.value);url.value='';busy.value=false;}
async function play(id:string) {
  emit('audition'); release(); const own=generation; busy.value=true; fault.value='';
  try {
    const segment=sources.value.filter(c=>c.segmentId===id).sort((a,b)=>a.segmentSequence-b.segmentSequence);
    if(!segment.length) throw Error('这段原音尚未齐全，请补传后回听。');
    const range=props.range, pad=props.exact || props.compact && range?.method==='asr' ? 0 : 3000;
    const from=range ? Math.max(segment[0]!.startMs,range.startMs-pad) : segment[0]!.startMs;
    const to=range ? Math.min(segment.at(-1)!.endMs,range.endMs+pad) : segment.at(-1)!.endMs;
    if(props.exact && range && (from!==range.startMs || to!==range.endMs))throw Error('需要能完整回听这句话的原音。');
    // Each streamed chunk is a standalone 16 kHz WAV. Decode its verified payload before joining.
    const streamed=segment.every(c=>c.mimeType==='audio/wav' && c.byteLength===44+Math.round((c.endMs-c.startMs)*16)*2);
    const chunks=streamed ? segment.filter(c=>c.endMs>from && c.startMs<to) : segment;
    if(!chunks.length||(streamed && (chunks[0]!.startMs>from || chunks.at(-1)!.endMs<to))||(!streamed&&chunks[0]!.segmentSequence!==1)||chunks.some((c,i)=>!c.audioReady||
      i>0 && (c.segmentSequence!==chunks[i-1]!.segmentSequence+1 || streamed && c.startMs!==chunks[i-1]!.endMs))) throw Error('这段原音尚未齐全，请补传后回听。');
    if(chunks.reduce((total,c)=>total+c.byteLength,0)>128*1024*1024) throw Error('这段原音较长，请在采集设备回听或导出。');
    const pieces:ArrayBuffer[]=[];
    for(const chunk of chunks) {
      const bytes=(await store.audio(props.interview.id,chunk.id)).slice().buffer as ArrayBuffer;
      if(own!==generation) return;
      if(bytes.byteLength!==chunk.byteLength||await interviewHash(new Blob([bytes]))!==chunk.sha256) throw Error('共享原音校验未通过，本机原音仍保留。');
      if(streamed) {
        const pcm=wavePcmBytes(bytes);
        const head=Math.max(0,Math.round((from-chunk.startMs)*16))*2;
        const tail=Math.min(pcm.byteLength,Math.round((to-chunk.startMs)*16)*2);
        pieces.push(pcm.slice(head,tail));
      } else pieces.push(bytes);
    }
    const data=new Blob(pieces,{type:chunks[0]!.mimeType});
    const playable=streamed ? new Blob([pcmWaveBytes(await data.arrayBuffer())],{type:'audio/wav'}) : data;
    if(own!==generation) return;
    start=streamed ? 0 : (from-chunks[0]!.startMs)/1000;
    end=range ? start+(to-from)/1000 : Infinity;
    loadedSource={id:chunks[0]!.id,sha256:chunks[0]!.sha256};
    url.value=URL.createObjectURL(playable);
  } catch(e) { if(own===generation) fault.value=e instanceof Error?e.message:'原音未读到。'; }
  finally { if(own===generation) busy.value=false; }
}
function loaded(){if(player.value){player.value.currentTime=start;void playCollectionAudio(player.value).catch(()=>{});}}
function playing(){if(player.value&&(player.value.currentTime<start||player.value.currentTime>=end))player.value.currentTime=start;}
function finished(){
  const audio=player.value;
  if(!props.exact || !audio || !loadedSource || !Number.isFinite(end))return;
  for(let i=0;i<audio.played.length;i++){
    if(audio.played.start(i)<=start+.025 && audio.played.end(i)>=end-.025){emit('fullyPlayed');return;}
  }
}
watch(()=>[props.interview.id,props.range?.startMs,props.range?.endMs],release);watch(()=>props.active,active=>{if(active===false)release();});onBeforeUnmount(release);
</script>
<template><section class="pilot-interview-audio" data-testid="pilot-interview-audio-tools"><div class="online-actions"><KdlButton tone="blue" v-for="(segment,index) in segments" :key="segment.id"  :disabled="busy" :data-testid="'online-interview-play-'+segment.id" @click="play(segment.id)">{{compact && segments.length===1?'回听这句':'回听原音第'+(index+1)+'段'}}</KdlButton></div><p v-if="!segments.length" class="online-caption">当前没有可读取的原音段，请核对补传状态。</p><p v-if="range&&!compact&&!exact" class="online-caption">回听包含前后最多各3秒上下文，引用范围不变。</p><audio @playing="loadedSource && emit('listened',loadedSource)" v-media-playback @media-blocked="fault = ($event as CustomEvent).detail.message" v-if="url" ref="player" :src="url" controls preload="metadata" data-testid="online-interview-audio" @loadedmetadata="loaded" @play="playing" @ended="finished" @timeupdate="player && player.currentTime>=end && (finished(),player.pause())"/><p v-if="fault" class="online-error" role="alert">{{fault}}</p></section></template>
<style scoped>.pilot-interview-audio{display:flex;flex-direction:column;gap:8px;min-height:0}.online-actions{display:flex;flex-wrap:wrap;gap:6px}audio{width:100%;height:42px}</style>
