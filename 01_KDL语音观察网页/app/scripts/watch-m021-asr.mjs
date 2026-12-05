import { existsSync, statSync, openSync, readSync, closeSync } from 'node:fs';
import { StringDecoder } from 'node:string_decoder';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appRoot } from './files.mjs';

const stages = { reserved: '等待音频到达网关', uploading: '网关接收音频', queued: '等待处理', validating: '校验与解码',
  processing: '云端识别中', succeeded: '转写成功', failed: '转写失败', cancelled: '已取消', expired: '未上传已过期', 'upload-failed': '上传失败（可重试）' };
const timingNames = { reserved: '上传准备/手机传输', uploading: '网关接收', queued: '排队', validating: '校验解码', processing: '云端往返', 'upload-failed': '等待重试' };
const seconds = ms => `${(ms / 1000).toFixed(3)}s`;
export function formatProgress(event) {
  if (event?.kind !== 'asr-progress') return null;
  const at = new Date(event.at).toLocaleTimeString('zh-CN', { hour12: false });
  if (event.stage === 'monitor-started') return `\n[${at}] 服务已启用监控 · 批次 ${event.run}\n`;
  if (!Object.hasOwn(stages, event.stage)) return null;
  const lines = [`[${at}] ${event.entry} 任务#${event.sequence} · ${stages[event.stage]} · 累计 ${seconds(event.elapsedMs)}`];
  if (event.stage === 'reserved') lines.push(`  输入录音 ${seconds(event.inputDurationMs)} · ${(event.inputBytes / 1024).toFixed(1)}KB`);
  if (['succeeded', 'failed', 'cancelled', 'expired', 'upload-failed'].includes(event.stage)) {
    lines.push('  ' + Object.entries(timingNames).filter(([key]) => Number.isFinite(event.timings?.[key])).map(([key,label]) => `${label} ${seconds(event.timings[key])}`).join(' | '));
    lines.push(`  输入 ${seconds(event.inputDurationMs)}${Number.isFinite(event.measuredDurationMs) ? ` · 解码实测 ${seconds(event.measuredDurationMs)}` : ''} · 输出 ${event.outputCharacters === null ? '—' : event.outputCharacters + '字'}${event.code ? ` · ${event.code}` : ''}`);
    if (Number.isFinite(event.usageDurationSeconds)) lines.push(`  服务商报告用量 ${event.usageDurationSeconds.toFixed(3)}s（非本机计费结算）`);
  }
  if (event.dropped) lines.push(`  注意：日志写入拥塞，之前跳过 ${event.dropped} 条监控事件。`);
  return lines.join('\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const path = resolve(appRoot, '.m014-private/m021-monitor/events.jsonl');
  console.log('KDL 实时转写监控\n音频秒数 / 阶段耗时 / 成功失败 / 输出字数（不含空白，含标点）\n云端往返含网络；总耗时从服务器建单开始，不含手机录音、本机保存和结果回显。\n手机TLS入口先缓冲音频：手机上传包含在首段，网关接收只计内部接收。\n任务编号是入口内本次服务的顺序，不是手机卡片序号。\n关闭本窗口只停止查看，不停止转写服务。\n等待新的转写任务……');
  let position = 0, pending = '', decoder = new StringDecoder('utf8'), initialized = false;
  function poll() {
    if (!existsSync(path)) return;
    const size = statSync(path).size;
    if (!initialized) { initialized = true; position = Math.max(0, size - 256 * 1024); if (position) pending = '__skip__'; }
    if (size < position) { position = 0; pending = ''; decoder = new StringDecoder('utf8'); }
    if (size === position) return;
    const file = openSync(path, 'r'), buffer = Buffer.alloc(Math.min(65536, size - position));
    let length;
    try { length = readSync(file, buffer, 0, buffer.length, position); } finally { closeSync(file); }
    position += length; pending += decoder.write(buffer.subarray(0, length));
    const lines = pending.split('\n'); pending = lines.pop();
    for (const line of lines) { try { const output = formatProgress(JSON.parse(line)); if (output) console.log(output); } catch {} }
  }
  const safePoll = () => { try { poll(); } catch { console.log('暂时无法读取监控日志，稍后自动重试。'); } };
  safePoll(); if (!process.argv.includes('--once')) setInterval(safePoll, 400);
}
