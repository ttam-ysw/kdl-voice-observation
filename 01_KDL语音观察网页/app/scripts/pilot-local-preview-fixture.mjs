/** Serialize this function with frame.evaluate; all imports resolve in the isolated browser preview. */
export async function seedLocalPreview({ owner, title, sampleAudioBytes, ruleHash }) {
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname)) throw Error('虚构本地资料只能写入本机预览。');
  if (typeof owner !== 'string' || !owner || typeof title !== 'string' || !title.trim() || title.length > 80
    || !/^[a-f0-9]{64}$/.test(ruleHash)) throw Error('本地预览资料参数不完整。');
  const bytes = new Uint8Array(sampleAudioBytes);
  if (!bytes.byteLength) throw Error('需要预览生成的静音原音。');
  const [{ openFusionPortalStore }, { openTranscriptionServices }, { createFusionApi }, { openFusionStore }, { createFusionSync }, { digest }] = await Promise.all([
    import('/fusion-portal-store.js'), import('/local-transcription-service.js'), import('/fusion/api-client.mjs'),
    import('/fusion/derived-store.mjs'), import('/fusion/sync-coordinator.mjs'), import('/data/value.mjs')
  ]);
  let csrf = '', repository = null, derived = null;
  try {
    const api = createFusionApi({ csrfToken: () => csrf }), session = await api.session();
    if (session.memberId !== owner) throw Error('当前预览账号与本地资料归属不一致。');
    csrf = session.csrfToken;
    const config = await api.config();
    if (config.ruleHash !== ruleHash || config.dataClass !== 'fictional' || config.modelRoute !== 'disabled') throw Error('虚构资料需要关闭模型调用的本地预览配置。');
    repository = await openFusionPortalStore(owner);
    const previous = await repository.read();
    if (!Array.isArray(previous.candidates) || !Array.isArray(previous.classes) || !previous.classes.every(row => row.observer === owner)) throw Error('当前账号的本地课堂资料无法核对。');
    const selected = ['蓝01', '红02'], candidates = [...new Set([...previous.candidates, ...selected, '绿03'])];
    if (candidates.length > 10) throw Error('预览候选对象已超过十个，原数据保持不变。');
    const id = 'preview-local-' + crypto.randomUUID(), draftId = 'preview-draft-' + crypto.randomUUID(), createdAt = new Date().toISOString();
    const classroom = { id, title: title.trim(), selected, observer: owner, createdAt, tone: 'red', fictionalConfirmed: true, previewFixture: 'local-pages-v1' };
    const preparation = { id: draftId, title: '本地课堂 · 个人准备', selected: [], observer: owner, createdAt, tone: 'red', previewFixture: 'local-pages-v1-draft' };
    const runtime = await openTranscriptionServices().get();
    await runtime.data.create(id, { observer: owner, observationTarget: selected.join('、') }, id + '-create');
    await runtime.data.execute(id, { type: 'start', operationId: id + '-start' });
    // Enabling the existing sync adapter requires a new class before any record is written.
    // The preview route supplies class metadata only; no transcript, judgment or model result is fabricated.
    derived = await openFusionStore();
    const subjectIds = await Promise.all(selected.map(async name => 'sub-' + (await digest(new TextEncoder().encode(name.trim()))).value.slice(0, 32)));
    const binding = await api.createClass({ localSessionId: id, context: { subject_ids: subjectIds, boundary_status: 'unclear' }, ruleHash });
    await createFusionSync({ observation: runtime.data, derived, transport: api }).enable(binding);
    const capture = (await runtime.data.execute(id, { type: 'beginCapture', operationId: id + '-begin-preview' })).result;
    await runtime.data.execute(id, { type: 'stageCapturedAudio', operationId: id + '-save-preview-audio', ...capture, bytes,
      metadata: { mimeType: 'audio/webm;codecs=opus', fileExtension: 'webm', durationMs: 600, endReason: 'released', audioIntegrity: 'complete' } });
    await runtime.data.execute(id, { type: 'verifyAudio', operationId: id + '-verify-preview-audio', ...capture });
    await runtime.data.execute(id, { type: 'manualText', operationId: id + '-manual-preview', ...capture, confirmed: true,
      text: '虚构检查资料：蓝01与红02进行传接球练习。本条文字为人工填写的预览说明；原音为程序生成的静音，未进行真实录音、转写或模型分析。' });
    const saved = await runtime.data.read(id), record = saved.records[0];
    if (saved.session.sessionStatus !== 'observing' || saved.records.length !== 1 || record.textSource !== 'manual' || !record.audioId) throw Error('虚构资料未完成原存储核对。');
    const actualAudio = await runtime.data.readAudio(id, record.audioId);
    if (actualAudio.byteLength !== bytes.byteLength || actualAudio.some((byte, index) => byte !== bytes[index])) throw Error('预览原音回读不一致。');
    await repository.save({ ...previous, candidates, candidateTones: { ...previous.candidateTones, 蓝01: 'blue', 红02: 'red', 绿03: 'green' },
      classes: [...previous.classes, preparation, classroom] });
    return id;
  } finally { derived?.close(); repository?.close(); }
}
