// Fictitious metadata and delays. No audio, device, storage or network calls.
export const captureScenarios = [
  ['home', '首页建课'], ['prepare', '录音准备'], ['permission-wait', '权限等待'], ['denied', '权限拒绝'], ['no-device', '没有麦克风'], ['unsupported', '环境不支持'],
  ['saved', '原音已保存待转写'], ['many', '多段音频与列表滚动'], ['save-error', '保存失败与重试'], ['unconfirmed', '保存结果待确认'],
  ['short', '不足0.8秒'], ['interrupted', '录音中断'], ['max-duration', '25秒上限复核'], ['unavailable', '没有原音'], ['unplayable', '音频无法播放'],
  ['play-error', '播放读取失败'], ['other-page', '另一页面占用'], ['unknown-owner', '占用状态不明'], ['storage-fault', '存储损坏'], ['ended', '已结束空课堂'],
];
export function createMockCaptureAdapter({ scenario = 'prepare', delay = 350 } = {}) {
  const saved = new Map(), timers = new Map();
  let prepareFault = true, saveFault = false, verifyFault = false, playTimer = null, playResolve = null, playVersion = 0, ownerReleased = false;
  const pause = ms => new Promise(resolve => { const id = setTimeout(() => { timers.delete(id); resolve(); }, ms ?? delay); timers.set(id, resolve); });
  const error = (code, message) => Object.assign(new Error(message), { code });
  const capture = (order, status = 'pending') => {
    const capturedAt = Date.UTC(2026, 8, 8, 1, 0, order * 8), id = `fixture-${order}`;
    const a = { id: `${id}-attempt-1`, capturedAt, startedAt: capturedAt, durationMs: status === 'short' ? 420 : status === 'max-duration' ? 25018 : 2800,
      status, outcome: ['save-error', 'unconfirmed'].includes(status) ? 'pending' : status, hasAudio: status !== 'unavailable', playable: !['unavailable', 'unplayable'].includes(status), reason: ['interrupted', 'max-duration'].includes(status) ? status : 'release' };
    if (a.hasAudio && status !== 'save-error') saved.set(a.id, structuredClone(a));
    return { id, captureOrder: order, capturedAt, attempts: [a] };
  };
  const initial = { captures: [], readiness: 'not_checked' };
  if (['saved', 'many', 'play-error'].includes(scenario)) initial.captures = Array.from({ length: scenario === 'many' ? 16 : 2 }, (_, i) => capture(i + 1));
  if (['short', 'interrupted', 'max-duration', 'unavailable', 'unplayable', 'save-error', 'unconfirmed'].includes(scenario)) initial.captures = [capture(1, scenario)];
  if (scenario === 'other-page') initial.occupancy = 'other';
  if (scenario === 'unknown-owner') initial.occupancy = 'unknown';
  if (scenario === 'storage-fault') { initial.captures = [capture(1)]; initial.storageFault = true; }
  if (scenario === 'ended') initial.ended = true;
  function stopPlayback() { playVersion++; clearInterval(playTimer); playTimer = null; playResolve?.(); playResolve = null; }
  const adapter = {
    async requestPermission() {
      await pause(scenario === 'permission-wait' ? 3500 : delay);
      if (prepareFault && ['denied', 'no-device', 'unsupported'].includes(scenario)) {
        prepareFault = false;
        const messages = { denied: '麦克风未获允许，请调整浏览器权限后重试', 'no-device': '未找到可用麦克风，请检查连接后重试', unsupported: '当前环境不支持录音，请换用具备录音能力的安全环境' };
        throw error(scenario, messages[scenario]);
      }
    },
    async selfCheck() { await pause(); },
    finish(a) { return { durationMs: a.durationMs, hasAudio: true, playable: true }; },
    async save(a) { await pause(); if (saveFault) { saveFault = false; throw error('save-error', '原音尚未保存，请重试；关闭页面可能丢失未保存内容'); } saved.set(a.id, structuredClone(a)); },
    async verify(a) { await pause(); if (verifyFault) { verifyFault = false; throw error('unconfirmed', '保存结果待确认，请重新核对'); } if (!saved.has(a.id)) throw error('save-error', '未找到已保存原音，请重试保存'); return structuredClone(saved.get(a.id)); },
    async play(a, onProgress) {
      const version = playVersion;
      await pause();
      if (version !== playVersion) return;
      if (scenario === 'play-error') throw error('play-error', '原音读取失败，请重试播放');
      onProgress(0);
      await new Promise(resolve => { playResolve = resolve; const started = Date.now(); playTimer = setInterval(() => { const progress = (Date.now() - started) / a.durationMs; onProgress(Math.min(1, progress)); if (progress >= 1) stopPlayback(); }, 80); });
    },
    stopPlayback,
    async recover(s) {
      await pause();
      if (scenario === 'storage-fault') throw error('storage-fault', '本机原音数据不完整，暂时无法继续');
      const captures = structuredClone(s.captures);
      for (const c of captures) for (const a of c.attempts) {
        if (['saving', 'verifying', 'unconfirmed', 'save-error', 'recording'].includes(a.status)) {
          if (saved.has(a.id)) Object.assign(a, saved.get(a.id), { status: a.outcome || 'interrupted' });
          else Object.assign(a, { status: 'unavailable', hasAudio: false, playable: false, outcome: 'unavailable' });
        }
      }
      return { captures };
    },
    async checkOccupancy(value) { await pause(); return ownerReleased ? 'free' : value; },
    releaseFixtureOwner() { ownerReleased = true; },
    destroy() { stopPlayback(); for (const [id, resolve] of timers) { clearTimeout(id); resolve(); } timers.clear(); },
  };
  return { adapter, initial };
}
