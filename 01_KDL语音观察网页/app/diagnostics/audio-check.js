import { openRecordingServices } from '/local-recording-service.js';
import { createCaptureLock } from '/local-capture-lock.js';
import { createMicrophoneCheck } from '/microphone-check.js';
import { createDiagnosticPlayback } from '/diagnostic-playback.js';
import { readInputPreference, saveInputPreference } from '/recording/input-preference.mjs';
const by = id => document.getElementById(id), player = by('player');
const services = openRecordingServices();
const playback = createDiagnosticPlayback(player, { canPlay: () => !document.hidden, onBlocked: error => status(error.message) });
let saved = null, sessionId = null, lease = null, audioUrl = null, generation = 0;
let activeTask = null, microphoneCheck = null;
const status = text => { by('status').textContent = text; };
async function stop() {
  const playbackStopped = playback.stop();
  if (microphoneCheck) { const current = microphoneCheck; microphoneCheck = null; await current.stop(); }
  by('mic-level').value = 0;
  player.pause(); player.removeAttribute('src'); player.load(); player.hidden = true;
  if (audioUrl) URL.revokeObjectURL(audioUrl); audioUrl = null;
  if (lease) { const previous = lease; lease = null; await previous.release(); }
  await playbackStopped;
}
function action(task) {
  if (activeTask) return;
  const ticket = ++generation;
  for (const id of ['tone', 'inspect', 'original', 'mic', 'microphone-device', 'refresh-inputs', 'apply-input']) by(id).disabled = true;
  activeTask = (async () => { try { await stop(); await task(ticket); } catch (error) { if (ticket === generation) status(error.message || '检查未能完成，请重试。'); }
    finally { activeTask = null; for (const id of ['tone', 'inspect', 'mic', 'microphone-device', 'refresh-inputs', 'apply-input']) by(id).disabled = false; by('original').disabled = !saved; } })();
}
function showDevices(devices, preferred = by('microphone-device').value) {
  const select = by('microphone-device');
  select.replaceChildren(new Option('浏览器默认麦克风', ''));
  for (const device of devices) if (device.deviceId && !['default', 'communications'].includes(device.deviceId)) select.add(new Option(device.label || '未命名麦克风', device.deviceId));
  if ([...select.options].some(option => option.value === preferred)) select.value = preferred;
  else if (preferred) { select.add(new Option('上次所选麦克风（当前列表未找到）', preferred)); select.value = preferred; }
}
async function refreshInputs(ticket, useSaved = false) {
  if (!navigator.mediaDevices?.enumerateDevices) throw new Error('浏览器不能列出麦克风设备。');
  const devices = (await navigator.mediaDevices.enumerateDevices()).filter(device => device.kind === 'audioinput');
  if (ticket !== generation) return;
  const preference = readInputPreference();
  showDevices(devices, useSaved ? preference?.deviceId || '' : by('microphone-device').value);
  by('input-setting').textContent = preference ? `已保存选择：${preference.label || '指定麦克风'}` : '尚未指定设备，正式录音跟随浏览器默认麦克风。';
  if (!devices.some(device => device.label)) status('设备名称尚不可见，请先点击检查麦克风并允许访问，再选择设备。');
}
async function claimIdleClassroom() {
  const exists = !indexedDB.databases || (await indexedDB.databases()).some(db => db.name === 'kdl-observation-data-v1');
  if (!exists) return null;
  const runtime = await services.get(), found = await runtime.sessions.locate();
  if (found.kind === 'ambiguous') throw new Error('当前课堂未能唯一确定，请先返回录音页检查。');
  if (found.kind !== 'session') return null;
  const current = createCaptureLock(found.session.id);
  if (!await current.acquire()) throw new Error('请先停止录音页面中的录音或播放，再操作麦克风。');
  try {
    const snapshot = await runtime.data.read(found.session.id);
    if (['recording', 'saving'].includes(snapshot.session.activeCapture?.phase)) throw new Error('请先回到录音页处理未结束的录音，再操作麦克风。');
    return current;
  } catch (error) { await current.release(); throw error; }
}
async function play(bytes, type, label, ticket, sid = null) {
  if (sid) {
    const current = createCaptureLock(sid);
    if (!await current.acquire()) throw new Error('该课堂仍在另一页面录音或播放，请先结束那里的操作。');
    if (ticket !== generation) { await current.release(); return; } lease = current;
  }
  if (ticket !== generation) return;
  audioUrl = URL.createObjectURL(new Blob([bytes], { type })); player.src = audioUrl; player.muted = false; player.volume = 1; player.hidden = false;
  try { await playback.play(() => ticket === generation); if (ticket !== generation) { await stop(); return; } status(`${label}正在播放。播放器未静音。请确认能否听见。`); }
  catch (error) { await stop(); throw new Error(`播放未开始：${error.name}。请重新点击播放。`); }
}
function toneBytes() {
  const rate = 24000, samples = rate, bytes = new Uint8Array(44 + samples * 2), v = new DataView(bytes.buffer);
  const text = (offset, value) => [...value].forEach((c, i) => v.setUint8(offset + i, c.charCodeAt(0)));
  text(0, 'RIFF'); v.setUint32(4, bytes.length - 8, true); text(8, 'WAVE'); text(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, samples * 2, true);
  for (let i = 0; i < samples; i++) { const t = i / rate, local = t % .5, envelope = Math.max(0, Math.min(1, local / .015, (.28 - local) / .015)); v.setInt16(44 + i * 2, Math.round(32767 * .12 * envelope * Math.sin(2 * Math.PI * 660 * t)), true); }
  return bytes;
}
by('tone').onclick = () => action(ticket => play(toneBytes(), 'audio/wav', '固定测试声', ticket));
by('inspect').onclick = () => action(async ticket => {
  saved = null; status('正在本机读取原音并检查声音信号…');
  if (indexedDB.databases && !(await indexedDB.databases()).some(db => db.name === 'kdl-observation-data-v1')) throw new Error('当前浏览器没有本机课堂。Chrome与内置浏览器的录音不会自动共享。');
  const runtime = await services.get(), found = await runtime.sessions.locate();
  if (found.kind !== 'session') throw new Error('当前课堂未能唯一确定，请先返回录音页检查。');
  sessionId = found.session.id;
  const snapshot = await runtime.data.read(sessionId);
  if (['recording', 'saving'].includes(snapshot.session.activeCapture?.phase)) throw new Error('请先结束当前录音并等待保存，再检查原音。');
  const drafts = [...snapshot.session.pendingCaptures, ...(snapshot.session.activeCapture ? [snapshot.session.activeCapture] : [])].sort((a, b) => b.captureOrder - a.captureOrder);
  const draft = drafts.find(d => d.attempts.some(a => a.storageStatus === 'saved' && a.temporaryAudioKey));
  const attempt = draft?.attempts.findLast(a => a.storageStatus === 'saved' && a.temporaryAudioKey);
  if (!attempt) throw new Error('当前课堂没有已保存的原音。');
  const original = await runtime.data.readAttemptAudio(sessionId, draft.draftId, attempt.attemptId);
  if (ticket !== generation) return;
  saved = original;
  const Context = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  let timer;
  try {
    if (!Context) throw new Error('Audio decoding unavailable');
    const decoded = await Promise.race([new Context(1, 1, 48000).decodeAudioData(original.bytes.slice().buffer), new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('decode timeout')), 5000); })]);
    let peak = 0, sum = 0, count = 0;
    for (let ch = 0; ch < decoded.numberOfChannels; ch++) for (const value of decoded.getChannelData(ch)) { peak = Math.max(peak, Math.abs(value)); sum += value * value; count++; }
    if (ticket !== generation) return;
    const db = value => value > 0 ? (20 * Math.log10(value)).toFixed(1) + ' dBFS' : '完全为零';
    by('signal').textContent = `音频片段 ${draft.captureOrder} · 第 ${attempt.attemptSequence} 次尝试\n${peak < .0003 ? '声音信号很弱或接近静音。' : '检测到声音信号，请再播放确认内容。'}\n峰值：${db(peak)}；平均：${db(Math.sqrt(sum / count))}\n格式：${attempt.mimeType}；大小：${original.bytes.byteLength} 字节`;
    status('原音检查完成，未修改录音。可点击“播放这段原音”。');
  } catch { if (ticket === generation) { by('signal').textContent = `音频片段 ${draft.captureOrder}：当前浏览器未能解码检查；可尝试点击播放原音。格式：${attempt.mimeType}`; status('已读取原音，但解码检查未成功。'); } }
  finally { clearTimeout(timer); }
});
by('original').onclick = () => action(ticket => saved && play(saved.bytes, saved.attempt.mimeType, '已保存原音', ticket, sessionId));
by('mic').onclick = () => action(async ticket => {
  status('准备检查麦克风，请允许浏览器使用麦克风。');
  let currentLease = null;
  try {
    currentLease = await claimIdleClassroom();
    if (ticket !== generation) return;
    const current = microphoneCheck = createMicrophoneCheck({ deviceId: by('microphone-device').value,
      onProgress: ({ label, peak, muted }) => {
        if (ticket !== generation) return;
        by('mic-level').value = Math.min(1, peak * 4);
        by('microphone-result').textContent = `正在检查，请持续说话…\n设备：${label || '浏览器未提供名称'}\n${muted ? '浏览器音轨处于静音状态' : peak >= .0003 ? '检测到声音输入' : '当前输入接近静音'}`;
      } });
    const result = await current.done;
    if (microphoneCheck === current) microphoneCheck = null;
    by('mic-level').value = 0;
    if (ticket !== generation || result.cancelled) return;
    if (result.error) throw new Error(result.error);
    showDevices(result.devices);
    const db = value => value >= .000001 ? `${(20 * Math.log10(value)).toFixed(1)} dBFS` : '低于检测范围';
    by('microphone-result').textContent = `设备：${result.input?.label || '浏览器未提供名称'}\n${!result.samples ? '未取得可分析的音量采样，请重试。' : result.peak < .0003 ? '输入信号很弱或接近静音。请核对所选设备，也可换设备再测。' : '检测到声音输入。'}\n峰值：${db(result.peak)}；平均：${db(result.rms)}\n音轨：${result.input?.readyState || '未知'}；启用：${result.input?.enabled ? '是' : '否'}；曾静音：${result.mutedDuringCheck || result.input?.muted ? '是' : '否'}`;
    status('麦克风检查结束，已关闭麦克风；未录音或修改课堂。');
  } finally { if (currentLease) await currentLease.release(); }
});
by('refresh-inputs').onclick = () => action(ticket => refreshInputs(ticket));
by('apply-input').onclick = () => action(async ticket => {
  let currentLease;
  try {
    currentLease = await claimIdleClassroom();
    const select = by('microphone-device'), selected = select.value;
    if (selected) {
      const devices = await navigator.mediaDevices.enumerateDevices();
      if (!devices.some(device => device.kind === 'audioinput' && device.deviceId === selected)) throw new Error('所选麦克风当前不可用，请刷新设备列表后重新选择。');
    }
    if (ticket !== generation) return;
    saveInputPreference(selected ? { deviceId: selected, label: select.selectedOptions[0].textContent } : null);
    status('麦克风选择已保存，正在返回录音页；请重新准备麦克风。');
    if (currentLease) { await currentLease.release(); currentLease = null; }
    if (ticket !== generation) return;
    window.location.assign('/');
  } finally { if (currentLease) await currentLease.release(); }
});
by('stop').onclick = () => { generation++; void stop(); status('已停止。'); };
player.onended = () => { status('播放计时已结束，请确认是否听到声音。'); if (lease) { const previous = lease; lease = null; void previous.release(); } };
player.onerror = () => { status(`浏览器播放器报错：${player.error?.code ?? '未知'}。`); void stop(); };
window.addEventListener('pagehide', () => { generation++; void stop(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) { generation++; void stop(); } });
// Enumeration does not request microphone access. Tests and saving a preference
// remain separate explicit actions.
action(ticket => refreshInputs(ticket, true));
