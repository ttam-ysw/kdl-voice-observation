/** Deliberately in-memory fixture state for the M009 interaction preview. No media or storage. */
const SAMPLE_TEXTS = [
  '蓝3接到球后，先看了一眼队友，再向左侧传球。',
  '蓝3传球后跑向前方空位。',
  '蓝3接住传球后，把球传给身旁的队友。',
];

export function createObservationModel(context = {}, now = () => Date.now()) {
  let state;
  function reset() {
    state = { demo: true, context: { observer: String(context.observer || 'demo'), target: String(context.target || '蓝3') },
      records: [], pendingCaptures: [], activeCapture: null, ended: false, nextOrder: 1 };
  }
  reset();
  const snapshot = () => structuredClone(state);
  const allCaptures = () => [...state.pendingCaptures, ...(state.activeCapture ? [state.activeCapture] : [])];
  function flush() {
    state.pendingCaptures.sort((a, b) => a.captureOrder - b.captureOrder);
    while (state.pendingCaptures[0]?.status === 'ready') {
      const first = state.pendingCaptures[0];
      if (state.activeCapture && state.activeCapture.captureOrder < first.captureOrder) break;
      state.pendingCaptures.shift();
      state.records.push({ id: state.records.length + 1, captureOrder: first.captureOrder,
        capturedAt: first.capturedAt, rawText: first.rawText, editedText: null,
        textSource: first.textSource || 'asr', manualEntryReason: first.manualEntryReason || null,
        demoAudioAvailable: first.demoAudioAvailable, audioFile: null,
        audioEvidenceStatus: first.demoAudioAvailable ? 'demo_only' : 'missing',
        durationMs: first.durationMs, revoked: false, revisionHistory: [],
        needsReview: !first.demoAudioAvailable || first.maxDurationReached === true,
        reviewReasons: !first.demoAudioAvailable ? ['audio_evidence_missing'] : first.maxDurationReached ? ['max_duration_reached'] : [],
        captureAttemptHistory: first.captureAttemptHistory || [], demo: true });
    }
  }
  function begin() {
    if (state.ended || state.activeCapture) return null;
    const captureOrder = state.nextOrder++;
    state.activeCapture = { key: `demo-capture-${captureOrder}`, captureOrder, capturedAt: now(),
      startedAt: now(), status: 'recording', durationMs: 0, demoAudioAvailable: true, captureAttemptHistory: [] };
    return state.activeCapture.key;
  }
  function stop(reason = 'release') {
    const active = state.activeCapture;
    if (!active || active.status !== 'recording') return null;
    active.durationMs = Math.min(25000, Math.max(0, now() - active.startedAt));
    active.maxDurationReached = reason === 'max-duration';
    active.status = reason === 'interrupted' ? 'interrupted' : active.durationMs < 800 ? 'short' : 'saving';
    return active.key;
  }
  function saved(key) {
    if (state.activeCapture?.key !== key || state.activeCapture.status !== 'saving') return false;
    state.activeCapture.status = 'pending';
    state.pendingCaptures.push(state.activeCapture);
    state.activeCapture = null;
    return true;
  }
  function recognize(key, text) {
    const capture = state.pendingCaptures.find(item => item.key === key);
    if (!capture || !['pending', 'error'].includes(capture.status)) return false;
    capture.status = 'ready';
    capture.rawText = text ?? SAMPLE_TEXTS[(capture.captureOrder - 1) % SAMPLE_TEXTS.length].replaceAll('蓝3', state.context.target);
    capture.textSource = 'asr';
    flush();
    return true;
  }
  function fail(key, status = 'error') {
    const capture = allCaptures().find(item => item.key === key);
    if (!capture || capture.status === 'ready') return false;
    capture.status = status;
    return true;
  }
  function retry(key) {
    const capture = allCaptures().find(item => item.key === key);
    if (!capture) return null;
    if (capture.status === 'storage-error') capture.status = 'saving';
    else if (capture.status === 'error') capture.status = 'pending';
    else return null;
    return capture.status;
  }
  function rerecord(key) {
    const capture = allCaptures().find(item => item.key === key);
    if (!capture || !['short', 'interrupted', 'missing-audio'].includes(capture.status)) return false;
    if (state.activeCapture && state.activeCapture.key !== key) return false;
    state.pendingCaptures = state.pendingCaptures.filter(item => item.key !== key);
    capture.captureAttemptHistory.push({ at: now(), outcome: capture.status });
    Object.assign(capture, { status: 'rerecord', demoAudioAvailable: true, durationMs: 0 });
    state.activeCapture = capture;
    return true;
  }
  function resumeRecording() {
    if (state.activeCapture?.status !== 'rerecord') return begin();
    Object.assign(state.activeCapture, { status: 'recording', startedAt: now() });
    return state.activeCapture.key;
  }
  function manual(key, text, confirmMissing = false) {
    const capture = allCaptures().find(item => item.key === key);
    if (!capture || !['short', 'interrupted', 'missing-audio'].includes(capture.status) || !String(text).trim()) return false;
    if (!capture.demoAudioAvailable && !confirmMissing) return false;
    capture.manualEntryReason = capture.demoAudioAvailable ? capture.status : 'audio_unavailable';
    capture.rawText = String(text).trim();
    capture.textSource = 'manual';
    capture.status = 'ready';
    if (state.activeCapture?.key === key) {
      state.activeCapture = null;
      state.pendingCaptures.push(capture);
    }
    flush();
    return true;
  }
  function edit(id, text) {
    const record = state.records.find(item => item.id === id);
    if (state.ended || !record || !String(text).trim()) return false;
    const before = record.editedText ?? record.rawText;
    const after = String(text).trim();
    if (before === after) return true;
    record.editedText = after;
    record.revisionHistory.push({ type: 'edit', at: now(), before, after });
    return true;
  }
  function revoke(id, revoked = true) {
    const record = state.records.find(item => item.id === id);
    if (state.ended || !record || record.revoked === revoked) return false;
    record.revoked = revoked;
    record.revisionHistory.push({ type: revoked ? 'revoke' : 'restore', at: now() });
    return true;
  }
  function resolveDemoIssue(id, proposedText = '') {
    const record = state.records.find(item => item.id === id);
    const issue = record?.demoWriteIssue;
    if (!record || !issue) return false;
    delete record.demoWriteIssue;
    if (issue === 'result-unknown') {
      const value = String(proposedText).trim();
      if (!value) return false;
      return edit(id, value);
    }
    if (issue === 'conflict-edit') {
      const current = record.editedText ?? record.rawText;
      return edit(id, `${current}（另一页面已更新）`);
    }
    if (issue === 'conflict-revoke') return revoke(id, true);
    if (issue === 'conflict-restore') return revoke(id, false);
    return false;
  }
  const canEnd = () => !state.ended && !state.activeCapture && state.pendingCaptures.length === 0;
  function end() { if (!canEnd()) return false; state.ended = true; return true; }
  function setScenario(name) {
    const known = ['empty', 'filled', 'many-records', 'recording', 'saving', 'pending', 'error', 'interrupted', 'short', 'missing-audio', 'storage-error',
      'm015-edited', 'm015-revoked', 'm015-history', 'm015-conflict-edit', 'm015-conflict-revoke', 'm015-conflict-restore', 'm015-result-unknown', 'm015-ended', 'm015-long-history', 'm015-many-records'];
    if (!known.includes(name)) return false;
    reset();
    if (name === 'empty') return true;
    if (name === 'filled' || name === 'many-records' || name.startsWith('m015-')) {
      const count = ['many-records', 'm015-many-records'].includes(name) ? 24 : name === 'm015-long-history' ? 1 : 3;
      for (let index = 0; index < count; index++) {
        const key = begin(); state.activeCapture.status = 'saving'; state.activeCapture.durationMs = index ? 5000 : 8000;
        saved(key); recognize(key);
        if (name === 'many-records' && index < 12) revoke(index + 1);
      }
      if (name === 'm015-edited') { edit(1, '蓝3第一次接球后先观察，再向左侧传球。'); edit(2, '蓝3传球后主动跑向前方空位。'); }
      if (name === 'm015-revoked') { edit(2, '蓝3传球后主动跑向前方空位。'); revoke(2); }
      if (name === 'm015-history') { edit(1, '蓝3接球后先观察队友位置。'); edit(1, '蓝3接球后先观察，再向左侧传球。'); revoke(1); revoke(1, false); }
      if (name === 'm015-conflict-edit') state.records[0].demoWriteIssue = 'conflict-edit';
      if (name === 'm015-conflict-revoke') state.records[0].demoWriteIssue = 'conflict-revoke';
      if (name === 'm015-conflict-restore') { revoke(1); state.records[0].demoWriteIssue = 'conflict-restore'; }
      if (name === 'm015-result-unknown') state.records[0].demoWriteIssue = 'result-unknown';
      if (name === 'm015-ended') state.ended = true;
      if (name === 'm015-long-history') {
        for (const text of ['蓝3先看左侧。', '蓝3先看左侧队友。', '蓝3接球后先看左侧队友。', '蓝3接球后先观察左侧队友，再传球。', '蓝3接球后先观察，再向左侧准确传球。']) edit(1, text);
        revoke(1); revoke(1, false);
      }
      if (name === 'm015-many-records') for (let index = 4; index <= count; index += 4) revoke(index);
      return true;
    }
    const key = begin();
    Object.assign(state.activeCapture, { durationMs: name === 'short' ? 450 : 6000,
      status: name, demoAudioAvailable: name !== 'missing-audio' });
    if (name === 'pending' || name === 'error') {
      state.activeCapture.status = 'saving'; saved(key);
      if (name === 'error') fail(key);
    }
    return true;
  }
  return { snapshot, begin, resumeRecording, stop, saved, recognize, fail, retry, rerecord, manual, edit, revoke, resolveDemoIssue, canEnd, end, reset, setScenario };
}
