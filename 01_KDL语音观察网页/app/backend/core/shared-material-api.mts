import { Buffer } from 'node:buffer';
import { ASR_LIMITS } from '../../config/asr.mjs';
import type { MaterialListResponse, MaterialResponse } from '../../contracts/collection-contracts.ts';
import type {
  BinaryResponse, MediaRequestContext, SelectedByteRange, SharedRoute, SharedStorePort,
} from '../types/collection-api.ts';

export const SHARED_PROTOCOL = 'kdl.shared.v1';
export const SHARED_LIMITS = Object.freeze({ audioBytes: ASR_LIMITS.audioBytes, jsonBytes: 512 * 1024, textCharacters: 65536 });
const identifier = '[A-Za-z0-9][A-Za-z0-9_-]{0,159}';
const collection = new RegExp(`^/api/online/classes/(${identifier})/materials$`);
const material = new RegExp(`^/api/online/materials/(${identifier})(?:/(source|audio|transcript|revisions))?$`);
const errors: Record<string, [number, string]> = {
  INVALID: [400, '共享材料格式不正确。'], FORBIDDEN: [403, '当前账号不能修改这份材料。'],
  NOT_FOUND: [404, '材料不存在，或当前账号尚未加入本课。'], CONFLICT: [409, '材料已有不同内容，请刷新核对；原始内容不会被覆盖。'],
  NOT_READY: [409, '原音尚未同步完成。'], CORRUPT: [503, '原音完整性校验失败，请保留本机原音并联系管理员。'],
  BUSY: [429, '材料正在保存，请稍后重试。'], UNAVAILABLE: [503, '同课材料共享尚未配置。'],
};

export class SharedMaterialError extends Error {
  declare readonly code: string;
  declare readonly status: number;
  constructor(code: string) {
    const item = errors[code] ?? errors.INVALID!;
    super(item[1]);
    this.code = `ONLINE_MATERIAL_${code}`;
    this.status = item[0];
  }
}

export type SharedMaterialJsonResponse = MaterialListResponse | MaterialResponse;
export type SharedMaterialDispatchResponse = SharedMaterialJsonResponse | BinaryResponse;

export function sharedRoute(target: string, method: string): SharedRoute | null {
  const list = collection.exec(target ?? '');
  if (method === 'GET' && list) return { kind: 'list', classId: list[1]! };
  const match = material.exec(target ?? '');
  if (!match) return null;
  const [,, suffix] = match;
  const kind = method === 'GET' && !suffix ? 'material' : method === 'GET' && suffix === 'audio' ? 'audioRead'
    : method === 'PUT' && (suffix === 'source' || suffix === 'audio' || suffix === 'transcript') ? suffix
      : method === 'POST' && suffix === 'revisions' ? 'revision' : null;
  return kind ? { kind, captureId: match[1]! } : null;
}

export function sharedByteRange(value: unknown, length: number): SelectedByteRange {
  if (value === undefined) return { status: 200, start: 0, end: length - 1 };
  if (typeof value !== 'string') return { status: 416 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(value);
  if (!match || !match[1] && !match[2]) return { status: 416 };
  let start: number, end: number;
  if (!match[1]) {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) return { status: 416 };
    start = Math.max(0, length - suffix); end = length - 1;
  } else { start = Number(match[1]); end = match[2] ? Number(match[2]) : length - 1; }
  if (![start, end].every(Number.isSafeInteger) || start < 0 || start >= length || end < start) return { status: 416 };
  return { status: 206, start, end: Math.min(end, length - 1) };
}

export function dispatchSharedRequest(store: SharedStorePort,
  { target, method, actor, input, bytes, contentType, range }: MediaRequestContext): SharedMaterialDispatchResponse {
  const route = sharedRoute(target, method);
  if (!route) throw new SharedMaterialError('NOT_FOUND');
  if (route.kind === 'list') return store.list(actor, route.classId);
  if (route.kind === 'material') return { protocol: SHARED_PROTOCOL, material: store.material(actor, route.captureId) };
  if (route.kind === 'audioRead') {
    const audio = store.audio(actor, route.captureId), selected = sharedByteRange(range, audio.bytes.length);
    const headers: Record<string, string> = { 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'ETag': `"${audio.sha256}"` };
    if (selected.status === 416) return { binary: true, status: 416, bytes: Buffer.alloc(0), type: audio.mimeType,
      headers: { ...headers, 'Content-Range': `bytes */${audio.bytes.length}` } };
    if (selected.status === 206) headers['Content-Range'] = `bytes ${selected.start}-${selected.end}/${audio.bytes.length}`;
    return { binary: true, status: selected.status, bytes: audio.bytes.subarray(selected.start, selected.end + 1), type: audio.mimeType, headers };
  }
  const result = route.kind === 'source' ? store.registerSource(actor, route.captureId, input)
    : route.kind === 'audio' ? store.putAudio(actor, route.captureId, bytes, contentType)
      : route.kind === 'transcript' ? store.putTranscript(actor, route.captureId, input)
        : store.revise(actor, route.captureId, input);
  return { protocol: SHARED_PROTOCOL, material: result };
}
