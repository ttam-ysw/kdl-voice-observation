/** Fictitious in-memory effects for UI review only. Never imported by a product adapter. */
const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
export const m021Scenes = [ ['home','首页与进入观察'], ['normal','记录、编辑与撤销恢复'], ['empty','空课堂与按住录音'], ['manual','手动输入待办'], ['missing','无原音手动输入'], ['long','长文字与多条记录'], ['permission','准备失败'], ['slow-start','启动较慢与早松手'], ['edit-conflict','修改冲突'], ['edit-fail','修改失败'], ['undo-conflict','撤销冲突'], ['end-fail','结束失败'], ['export','导出流程'], ['export-fail','导出失败重试'], ['export-unknown','导出结果未知'], ['export-conflict','导出状态冲突'], ['confirmed','文件已确认'], ['cancel-fail','取消清理失败重试'] ];
const words = ['学生主动把球传给同伴。', '学生练习接球后，主动邀请另一位同学一起尝试。', '学生在比赛结束后帮助同伴整理器材。'];
m021Scenes.splice(1, 0, ['paint', '颜料喷出、成卡与转写'], ['paint-slow-save', '慢速保存：成卡与按钮补充'], ['paint-slow-asr', '慢速转写：可继续录下一条'], ['paint-asr-fail', '转写失败：保留待处理卡片'], ['paint-save-fail', '保存失败：不显示完成']);
m021Scenes.splice(3, 0, ['revoked', '已撤销一条，可恢复'], ['all-revoked', '全部已撤销'], ['pending-revoked', '全部撤销但仍有待办'], ['undo-fail', '撤销失败重试'], ['restore-conflict', '恢复冲突']);
m021Scenes.splice(2, 0, ['paint-long', '多条记录：转写后保持最新卡片']);
export function createM021Mock({ scenario = 'normal', context = { observer: '虚构观察员', target: '虚构蓝3' }, paintFlow = false } = {}) {
  const records = [], pending = [], listeners = new Set(), cancelled = new Set(), active = new Set();
  const transcriptionTimers = new Set();
  let alive = true, ended = ['export','export-fail','export-unknown','export-conflict','confirmed'].includes(scenario), busy = false, message = '', sequence = 0, failureUsed = false, exportFailureUsed = false, cancelFailure = false, calls = 0, playback = null, player, selected = null;
  const status = { ledger: ended && scenario === 'confirmed' ? 'done' : scenario === 'export-unknown' ? 'unknown' : scenario === 'export-conflict' ? 'conflict' : 'ready', audio: scenario === 'confirmed' ? 'done' : 'locked', confirm: scenario === 'confirmed' ? 'done' : 'locked', cleanup: scenario === 'confirmed' ? 'ready' : 'locked' };
  function record(text, seq = ++sequence) { return { id: `r${seq}`, sequence: seq, at: '2026-09-12T10:24:00+08:00', rawText: text, editedText: null, version: 0, history: [], revoked: false, source: 'asr', durationMs: 4100, hasAudio: true }; }
  if (!['home','empty','permission','slow-start','cancel-fail'].includes(scenario)) for (let i = 0; i < (['long','paint-long'].includes(scenario) ? 24 : 3); i++) records.push(record(scenario === 'long' && i === 1 ? words[1].repeat(24) : words[i % words.length]));
  if (scenario === 'normal' && records[0]) { records[0].editedText = '学生主动把球传给身旁的同伴。'; records[0].history.push({ at: '2026-09-12T10:25:00+08:00', text: `修改文字：${records[0].rawText} → ${records[0].editedText}` }); records[0].version++; }
  if (['manual','missing','pending-revoked'].includes(scenario)) pending.push({ id: 'p4', sequence: ++sequence, at: '2026-09-12T10:28:00+08:00', durationMs: 2800, hasAudio: scenario !== 'missing', reason: scenario === 'missing' ? '未取得可播放原音，请处理' : '识别失败，请手动输入或稍后重试' });
  if (['revoked', 'all-revoked', 'pending-revoked', 'restore-conflict'].includes(scenario)) {
    for (const r of records) if (['all-revoked', 'pending-revoked'].includes(scenario) || r.sequence === 2) {
      r.revoked = true; r.version++; r.history.push({ at: '2026-09-12T10:30:00+08:00', text: '撤销记录' });
    }
  }
  function exportView(id) {
    const p = status[id]; const names = { ledger: '导出账本 ZIP', audio: '导出原音 ZIP', confirm: '确认两份文件可打开', cleanup: '清理本节课本机原音' };
    const details = { ledger: 'UTF-8 TXT + JSON，保存在同一个 ZIP。', audio: '原始音频 + 音频索引，保留原格式。', confirm: '请自行打开两份文件检查；确认后开始七天保留提醒。', cleanup: '仅清理此浏览器中本节课的原音及原音 ZIP，保留账本与历史。' };
    if (id === 'audio' && status.cleanup === 'done') return { phase: 'cleaned', disabled: true, label: '本机原音已清理', status: '请使用此前保存的文件', detail: '本浏览器无法重新下载原音 ZIP；账本与索引仍保留。' };
    return { phase: p, disabled: ['locked','busy'].includes(p) || p === 'done' && ['confirm','cleanup'].includes(id),
      label: p === 'unknown' ? '核对原操作结果' : p === 'conflict' ? '载入最新状态' : p === 'busy' ? '正在处理' : p === 'failed' ? '重试本次操作' : p === 'done' && ['ledger','audio'].includes(id) ? '重新下载同一文件' : p === 'done' ? id === 'confirm' ? '已确认文件' : '已清理本机原音' : names[id],
      status: p === 'locked' ? id === 'audio' ? '请先导出账本' : id === 'confirm' ? '请先下载账本和原音' : '请先确认两份文件' : p === 'busy' ? '正在处理，请稍候' : p === 'failed' ? '操作未完成，可以重试' : p === 'unknown' ? '结果待确认，请先核对' : p === 'conflict' ? '另一页面已更新，请载入最新状态' : p === 'done' ? id === 'cleanup' ? '本机原音已清理' : id === 'confirm' ? '已保存你的确认' : '已交付' : '可以开始',
      detail: p === 'done' && ['ledger','audio'].includes(id) ? `KDL-虚构课堂-同一批次-${id === 'ledger' ? '账本' : '原音'}.zip` : details[id] };
  }
  const snapshot = () => structuredClone({ context, records, pending, ended, busy, message, playback, exports: Object.fromEntries(Object.keys(status).map(id => [id, exportView(id)])), demoFacts: { calls, cancelled: [...cancelled], active: [...active] } });
  const emit = () => { if (alive) for (const fn of listeners) fn(snapshot()); };
  const tick = async (ms = 350) => { await wait(ms); return alive; };
  function changed(r, text) { r.history.push({ at: new Date().toISOString(), text }); r.version++; }
  async function mutation(id, version, run, failure) {
    if (busy || ended) return { error: '当前暂不可修改。' }; busy = true; emit(); await tick();
    const r = records.find(r => r.id === id); busy = false;
    if (!r || r.version !== version || scenario === failure && !failureUsed) { failureUsed = true; emit(); return { error: '记录已更新，本次操作未执行。请关闭窗口后查看最新内容。' }; }
    if (['edit-fail', 'undo-fail'].includes(scenario) && !failureUsed) { failureUsed = true; emit(); return { error: scenario === 'edit-fail' ? '保存未完成，输入仍保留，请重试。' : '操作未完成，记录保持不变，请重试。' }; }
    run(r); emit(); return true;
  }
  const api = { snapshot, subscribe(fn) { listeners.add(fn); fn(snapshot()); return () => listeners.delete(fn); },
    edit(id, version, text) { if (!text.trim()) return false; return mutation(id, version, r => { changed(r, `修改文字：${r.editedText ?? r.rawText} → ${text}`); r.editedText = text; }, 'edit-conflict'); },
    revise(id, version, restoring) { return mutation(id, version, r => { if (r.revoked !== restoring) return; r.revoked = !restoring; changed(r, restoring ? '恢复记录' : '撤销记录'); if (!restoring && playback?.id === id) { clearInterval(player); playback.playing = false; } }, restoring ? 'restore-conflict' : 'undo-conflict'); },
    async manual(id, text, checked) {
      const p = pending.find(p => p.id === id); if (!p || busy || !text.trim() || !p.hasAudio && !checked) return false;
      busy = true; emit(); await tick(); busy = false; if (!alive) return false;
      const r = { ...record(text, p.sequence), id: p.id, source: 'manual', durationMs: p.durationMs, hasAudio: p.hasAudio }; r.history.push({ at: new Date().toISOString(), text: `原处理事项：${p.reason}；用户确认手动输入，原录音尝试保留。` }); records.push(r); pending.splice(pending.indexOf(p), 1); emit(); return true;
    },
    selectRerecord(id) { selected = id; message = '请按住录音按钮重新录音；原有尝试仍保留。'; emit(); },
    async retryRecognition(id) { const p = pending.find(p => p.id === id); if (!p?.hasAudio || busy) return false; busy = true; emit(); await tick(); busy = false; calls++; const r = { ...record(words[0], p.sequence), id: p.id }; r.history.push({ at: new Date().toISOString(), text: '用户确认重新识别；原有尝试保留。' }); records.push(r); pending.splice(pending.indexOf(p),1); emit(); return true; },
    async end() { if (busy || pending.length || active.size) return { error: '请先处理录音和待办。' }; busy = true; emit(); await tick(); busy = false; if (scenario === 'end-fail' && !failureUsed) { failureUsed = true; emit(); return { error: '结束未保存，请重试；课堂仍在观察中。' }; } ended = true; emit(); return true; },
    async exportAction(id) {
      if (!ended || exportView(id).disabled) return false;
      const old = status[id]; status[id] = 'busy'; emit(); await tick(600); if (!alive) return false;
      if (scenario === 'export-fail' && !exportFailureUsed) { exportFailureUsed = true; status[id] = 'failed'; emit(); return { error: '操作失败，请重试。' }; }
      if (['unknown','conflict'].includes(old)) status[id] = 'ready';
      else { status[id] = 'done'; if (id === 'ledger' && status.audio === 'locked') status.audio = 'ready'; if (id === 'audio') status.confirm = 'ready'; if (id === 'confirm') status.cleanup = 'ready'; if (id === 'cleanup') { for (const r of records) r.hasAudio = false; } }
      emit(); return true;
    },
    play(id) { clearInterval(player); if (playback?.id === id && playback.playing) { playback.playing = false; emit(); return; } playback = { id, playing: true, progress: 0 }; emit(); player = setInterval(() => { playback.progress = Math.min(1, playback.progress + .05); if (playback.progress === 1) { playback.playing = false; clearInterval(player); } emit(); }, 200); },
    capture: {
      async prepare() { await tick(700); if (scenario === 'permission' && !failureUsed) { failureUsed = true; throw new Error('Demo permission denied'); } },
      async begin(id) { active.add(id); if (scenario === 'slow-start') await tick(1400); if (!alive || cancelled.has(id) || !active.has(id)) throw new Error('Cancelled'); return { startedAt: performance.now() }; },
      async cancel(id) { cancelled.add(id); active.delete(id); if (scenario === 'cancel-fail' && !cancelFailure) { cancelFailure = true; throw new Error('Demo cleanup failed'); } await tick(120); },
      async interrupt(id) { active.delete(id); cancelled.add(id); },
      async finish(id, durationMs, outcome, reason) {
        if (paintFlow && !selected) {
          if (!active.has(id) || cancelled.has(id)) return;
          active.delete(id);
          const p = { id: `p${++sequence}`, sequence, at: new Date().toISOString(), durationMs, hasAudio: false, paintPhase: 'saving', reason: '正在保存', canManual: false, canRetry: false, canRerecord: false };
          pending.push(p); emit();
          await tick(scenario === 'paint-slow-save' ? 2400 : 350);
          if (!alive || cancelled.has(id)) return;
          if (scenario === 'paint-save-fail' || outcome === 'review') {
            if (scenario === 'paint-save-fail') delete p.paintPhase; else p.paintPhase = 'review';
            p.hasAudio = true; p.canManual = p.canRetry = p.canRerecord = true;
            p.reason = scenario === 'paint-save-fail' ? '模拟保存未完成，请处理待办' : reason === 'max-duration' ? '已达25秒上限，请复核原音' : '录音中断，原音已保留，请处理';
            emit(); if (scenario === 'paint-save-fail') throw new Error('Demo save failed'); return;
          }
          p.hasAudio = true; p.paintPhase = 'transcribing'; p.reason = '正在转写'; calls++; emit();
          const timer = setTimeout(() => {
            transcriptionTimers.delete(timer);
            if (!alive || !pending.includes(p) || p.paintPhase !== 'transcribing') return;
            if (scenario === 'paint-asr-fail') {
              delete p.paintPhase; p.reason = '转写未完成，原音已保留，可重试或手动输入'; p.canManual = p.canRetry = p.canRerecord = true;
            } else {
              records.push({ ...record(words[(p.sequence - 1) % words.length], p.sequence), id: p.id, at: p.at, durationMs });
              pending.splice(pending.indexOf(p), 1);
            }
            emit();
          }, scenario === 'paint-slow-asr' ? 6500 : 2100);
          transcriptionTimers.add(timer); return;
        }
        if (!active.has(id) || cancelled.has(id)) return; active.delete(id); await tick(scenario === 'paint-slow-save' ? 2400 : 350); if (!alive || cancelled.has(id)) return;
        if (scenario === 'paint-save-fail') { pending.push({ id: `p${++sequence}`, sequence, at: new Date().toISOString(), durationMs, hasAudio: true, reason: '模拟保存未完成，请处理待办' }); emit(); throw new Error('Demo save failed'); }
        if (outcome === 'review') pending.push({ id: `p${++sequence}`, sequence, at: new Date().toISOString(), durationMs, hasAudio: true, reason: reason === 'max-duration' ? '已达25秒上限，请复核原音' : '录音中断，原音已保留，请处理' });
        else { calls++; const p = pending.find(p => p.id === selected); const r = p ? { ...record(words[0],p.sequence), id:p.id } : record(words[sequence % words.length]); if (p) { r.history.push({at:new Date().toISOString(),text:'重新录音后识别，旧尝试保留。'}); pending.splice(pending.indexOf(p),1); } r.durationMs = durationMs; records.push(r); selected = null; message = ''; }
        emit();
      }
    },
    // Controlled UI fixture, never a real recording or clock/persistence claim.
    injectBoundary(ms) { if (ended || busy) return; if (ms < 800) message = '模拟799毫秒：已取消，没有新记录或识别请求。'; else if (ms >= 25000) { pending.push({ id: `p${++sequence}`, sequence, at: new Date().toISOString(), durationMs: ms, hasAudio: true, reason: '已达25秒上限，请复核原音' }); message = '模拟25秒：停止并保留待复核音频。'; } else { const r = record(words[sequence % 3]); r.durationMs = ms; records.push(r); calls++; message = `模拟${ms}毫秒：正常提交路径。`; } emit(); },
    late() { message = '模拟迟到回调已忽略，记录保持不变。'; emit(); },
    destroy() { alive = false; clearInterval(player); for (const timer of transcriptionTimers) clearTimeout(timer); transcriptionTimers.clear(); listeners.clear(); }
  };
  return api;
}
