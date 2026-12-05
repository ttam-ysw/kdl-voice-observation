import { Buffer } from 'node:buffer';
import { sharedByteRange } from './shared-material-api.mjs';
import type { InterviewCommandResponse, InterviewListResponse } from '../../contracts/collection-contracts.ts';
import type { BinaryResponse, InterviewRoute, InterviewStorePort, MediaRequestContext } from '../types/collection-api.ts';
import type { InterviewSpeechResponse } from '../../contracts/interview-speech-contracts.ts';

export const INTERVIEW_SCHEMA = 'kdl.interview.v1';
export const INTERVIEW_LIMITS = Object.freeze({ jsonBytes: 1600000, audioBytes: 16 * 1024 * 1024 });
const messages: Record<string, [number, string]> = {
  INVALID: [400, '访谈资料格式不正确。'], FORBIDDEN: [403, '当前账号不能修改这次访谈。'],
  NOT_FOUND: [404, '访谈不存在，或当前账号尚未加入本课。'], CONFLICT: [409, '访谈已有更新，请刷新后重试。'],
  NOT_READY: [409, '请先同步并校验原音。'], CORRUPT: [503, '访谈原音校验失败，请保留本机原音。'],
  UNAVAILABLE: [503, '访谈共享尚未配置。'], BUSY: [429, '访谈正在保存，请稍后重试。'],
  BUDGET_EXHAUSTED: [429, '本次讯飞服务额度已用完，请核对用量设置。'],
  CLOUD_DELETE_REQUIRED: [409, '请通过声纹删除操作核对并删除云端档案。'],
  CLOUD_OUTCOME_UNKNOWN: [409, '云端声纹操作结果尚未确认，请核对原操作。'],
};
export class InterviewError extends Error {
  declare readonly code: string;
  declare readonly status: number;
  constructor(code: string) {
    const [status, message] = messages[code] ?? messages.INVALID!;
    super(message); this.code = 'ONLINE_INTERVIEW_' + code; this.status = status;
  }
}

export type InterviewJsonResponse = InterviewCommandResponse | InterviewListResponse | InterviewSpeechResponse | import('../../contracts/interview-stream-contracts.ts').InterviewStreamState | ReturnType<NonNullable<InterviewStorePort['streamDerived']>>;
export type InterviewDispatchResponse = InterviewJsonResponse | BinaryResponse;

export function interviewRoute(target: string, method: string): InterviewRoute | null {
  if(method==='GET'&&/^\/api\/online\/interviews\/stream-audio\?[A-Za-z0-9_=&-]+$/.test(target)){
    const params=new URLSearchParams(target.split('?')[1]),entries=[...params],classId=params.get('classId'),interviewId=params.get('interviewId'),segmentId=params.get('segmentId'),startSample=Number(params.get('startSample')),endSample=Number(params.get('endSample'));
    return entries.length===5&&new Set(entries.map(([name])=>name)).size===5&&entries.every(([name])=>['classId','interviewId','segmentId','startSample','endSample'].includes(name))&&classId&&interviewId&&segmentId&&[classId,interviewId,segmentId].every(value=>/^[A-Za-z0-9_-]{1,160}$/.test(value))&&Number.isSafeInteger(startSample)&&Number.isSafeInteger(endSample)&&startSample>=0&&endSample>startSample
      ?{kind:'streamAudio',classId,interviewId,segmentId,startSample,endSample}:null;
  }
  if (method === 'POST' && target === '/api/online/interviews/stream-ticket') return {kind:'streamTicket'};
  if (method === 'POST' && target === '/api/online/interviews/stream-retry') return {kind:'streamRetry'};
  if(method==='GET'&&/^\/api\/online\/interviews\/stream-derived\?[A-Za-z0-9_=&-]+$/.test(target)){
    const params=new URLSearchParams(target.split('?')[1]),entries=[...params],classId=params.get('classId'),interviewId=params.get('interviewId');
    return entries.length===2&&new Set(entries.map(([name])=>name)).size===2&&classId&&interviewId&&[classId,interviewId].every(value=>/^[A-Za-z0-9_-]{1,160}$/.test(value))?{kind:'streamDerived',classId,interviewId}:null;
  }
  if (method === 'GET' && /^\/api\/online\/interviews\/stream-state\?[A-Za-z0-9_=&-]+$/.test(target)) {
    const params=new URLSearchParams(target.split('?')[1]),entries=[...params];
    if(new Set(entries.map(([name])=>name)).size!==entries.length || entries.some(([name])=>!['classId','interviewId','cursor','afterSequence'].includes(name)))return null;
    const classId=params.get('classId'),interviewId=params.get('interviewId'),cursor=Number(params.get('cursor')??0),afterSequence=Number(params.get('afterSequence')??0);
    return classId && interviewId && [classId,interviewId].every(value=>/^[A-Za-z0-9_-]{1,160}$/.test(value)) && [cursor,afterSequence].every(value=>Number.isSafeInteger(value)&&value>=0)
      ? {kind:'streamState',classId,interviewId,cursor,afterSequence}:null;
  }
  if (method === 'POST' && target === '/api/online/interviews/speech') return { kind: 'speech' };
  if (method === 'POST' && target === '/api/online/interviews') return { kind: 'command' };
  if (!['GET', 'PUT'].includes(method) || typeof target !== 'string') return null;
  const [path, query, extra] = target.split('?');
  if (extra !== undefined || !query || !['/api/online/interviews', '/api/online/interviews/audio'].includes(path!)
    || !/^[A-Za-z0-9_=&-]+$/.test(query)) return null;
  const params = new URLSearchParams(query), entries = [...params];
  if (new Set(entries.map(([name]) => name)).size !== entries.length
    || entries.some(([name, value]) => !['classId', 'interviewId', 'chunkId'].includes(name) || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value))
    || !params.has('classId')) return null;
  const ids = Object.fromEntries(entries);
  // Query validation above guarantees a non-empty classId; preserve all accepted IDs.
  const classId = ids.classId!;
  if (path!.endsWith('/audio')) return ids.interviewId && ids.chunkId ? { ...ids,
    kind: method === 'PUT' ? 'audioWrite' : 'audioRead', classId, interviewId: ids.interviewId, chunkId: ids.chunkId } : null;
  return method === 'GET' && !ids.chunkId ? ids.interviewId
    ? { ...ids, kind: 'detail', classId, interviewId: ids.interviewId } : { ...ids, kind: 'list', classId } : null;
}

export function dispatchInterviewRequest(store: InterviewStorePort,
  { target, method, actor, input, bytes, contentType, range }: MediaRequestContext): InterviewDispatchResponse | Promise<InterviewSpeechResponse> {
  const route = interviewRoute(target, method);
  if (!route) throw new InterviewError('NOT_FOUND');
  if(route.kind==='streamTicket'||route.kind==='streamAudio')throw new InterviewError('UNAVAILABLE'); // Cookie-bound tickets and backpressured exports belong to the HTTPS host.
  if(route.kind==='streamDerived'){if(!store.streamDerived)throw new InterviewError('UNAVAILABLE');return store.streamDerived(actor,route.classId,route.interviewId);}
  if(route.kind==='streamRetry'){
    const value=input as Record<string,unknown>|undefined;
    if(!store.stream||!value||value.schema!=='kdl.interview.stream.v1'||typeof value.classId!=='string'||typeof value.interviewId!=='string'||typeof value.epochId!=='string'||typeof value.operationId!=='string'||value.confirmed!==true)throw new InterviewError('INVALID');
    return store.stream.retryUnknown({actor,classId:value.classId,interviewId:value.interviewId},{epochId:value.epochId,operationId:value.operationId,confirmed:true});
  }
  if(route.kind==='streamState'){
    if(!store.stream)throw new InterviewError('UNAVAILABLE');
    return store.stream.state({actor,classId:route.classId,interviewId:route.interviewId},route.cursor,route.afterSequence);
  }
  if (route.kind === 'speech') {
    if (!store.speech) throw new InterviewError('UNAVAILABLE');
    return store.speech(actor, input);
  }
  if (route.kind === 'command') return store.execute(actor, input);
  if (route.kind === 'list') return store.list(actor, route.classId);
  if (route.kind === 'detail') return { schema: INTERVIEW_SCHEMA, interview: store.interview(actor, route.classId, route.interviewId) };
  if (route.kind === 'audioWrite') return { schema: INTERVIEW_SCHEMA,
    interview: store.putAudio(actor, route.classId, route.interviewId, route.chunkId, bytes, contentType) };
  const audio = store.audio(actor, route.classId, route.interviewId, route.chunkId);
  const selected = sharedByteRange(range, audio.bytes.length);
  const headers: Record<string, string> = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', ETag: `"${audio.sha256}"` };
  if (selected.status === 416) return { binary: true, status: 416, bytes: Buffer.alloc(0), type: audio.mimeType,
    headers: { ...headers, 'Content-Range': `bytes */${audio.bytes.length}` } };
  if (selected.status === 206) headers['Content-Range'] = `bytes ${selected.start}-${selected.end}/${audio.bytes.length}`;
  return { binary: true, status: selected.status, type: audio.mimeType, headers,
    bytes: audio.bytes.subarray(selected.start, selected.end + 1) };
}
