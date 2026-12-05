import { pcmWaveBytes } from '../../../contracts/interview-stream-contracts.ts';
import { createStoredZip } from '../../../data/zip-archive.mjs';
import { interviewHash, requireInterview } from '../../../fusion/interview-session.mjs';
import type { InterviewSession, InterviewStore, InterviewPlayableSegment } from './interview-types.ts';

export interface InterviewAudioPart { id:string; segmentId:string; startMs:number; endMs:number; complete:boolean }
export function interviewAudioParts(session:InterviewSession):InterviewAudioPart[] {
  return session.segments.flatMap(segment=>{
    const rows:InterviewAudioPart[]=[];
    for(let startMs=segment.startMs;startMs<segment.endMs;startMs+=600000)rows.push({id:segment.id+'-part-'+rows.length,segmentId:segment.id,startMs,endMs:Math.min(segment.endMs,startMs+600000),complete:segment.state==='complete'});
    return rows;
  });
}
/** At most ten minutes in RAM; every IDB read is bounded to 128 immutable rows. */
export async function readInterviewAudioPart(store:Pick<InterviewStore,'stream'>,id:string,part:InterviewAudioPart):Promise<InterviewPlayableSegment> {
  requireInterview(store.stream && part.endMs>part.startMs && part.endMs-part.startMs<=600000,'INTERVIEW_STREAM_RANGE_INVALID');
  const start=Math.round(part.startMs*16),end=Math.round(part.endMs*16),pcm=new Uint8Array((end-start)*2);
  let position=start,sequence=0,count=0;
  while(position<end){
    const rows=await store.stream!.blocks(id,{segmentId:part.segmentId,startSample:position,endSample:end,afterSequence:sequence,limit:128});
    requireInterview(rows.length,'INTERVIEW_AUDIO_INCOMPLETE');
    for(const row of rows){
      requireInterview(row.startSample<=position && row.startSample+row.sampleCount>position && (!sequence||row.sequence===sequence+1),'INTERVIEW_AUDIO_INCOMPLETE');
      const through=Math.min(end,row.startSample+row.sampleCount),from=(position-row.startSample)*2;
      pcm.set(new Uint8Array(row.pcm,from,(through-position)*2),(position-start)*2);position=through;sequence=row.sequence;count++;
    }
  }
  return {id:part.id,blob:new Blob([pcmWaveBytes(pcm)],{type:'audio/wav'}),startMs:part.startMs,endMs:part.endMs,complete:part.complete,
    mimeType:'audio/wav',chunkCount:count,durationMethod:'capture_clock',missingChunks:0};
}
export async function exportInterviewAudioPart(store:Pick<InterviewStore,'stream'>,session:InterviewSession,includeAudio:boolean,partIndex=0,isCurrent=()=>true){
  const parts=interviewAudioParts(session),part=parts[partIndex],now=new Date().toISOString();
  requireInterview(!includeAudio||part,'INTERVIEW_STREAM_RANGE_INVALID');
  const audio=includeAudio?await readInterviewAudioPart(store,session.id,part!):null;
  requireInterview(isCurrent(),'INTERVIEW_SOURCE_CHANGED');
  const filename=audio?part!.id+'.wav':null;
  const index={schema:'kdl.interview.stream.export.v1',exportedAt:now,session,parts,selectedPart:includeAudio?partIndex:null,
    includedAudio:audio?{...part!,path:filename,sha256:await interviewHash(audio.blob),sampleCount:(audio.endMs-audio.startMs)*16}:null,
    note:includeAudio?'本包仅含所选范围的已核验原音及当前文字。其余音频按分段索引另存；尾部状态以录音段记录为准。':'本包只含当前文字与分段索引，不含音频，也不代表已核验全部原音。'};
  const files=[{name:'访谈资料.json',bytes:new TextEncoder().encode(JSON.stringify(index,null,2))}];
  if(audio)files.push({name:filename!,bytes:new Uint8Array(await audio.blob.arrayBuffer())});
  requireInterview(isCurrent(),'INTERVIEW_SOURCE_CHANGED');
  return {bytes:new Uint8Array(createStoredZip(files,{timestamp:now})),filename:session.id+(includeAudio?'-part-'+(partIndex+1):'-text')+'-'+Date.parse(now)+'.zip',index};
}
