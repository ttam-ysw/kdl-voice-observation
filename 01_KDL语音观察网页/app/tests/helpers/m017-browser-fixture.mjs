// Test-only synthetic source; never included in a product build.
export async function seedClass(data, id, version = '1.4', create = true) {
  if (create) { await data.create(id, { observer: '虚构观察员', observationTarget: '虚构蓝3' }, 'create'); await data.execute(id, { type: 'start', operationId: 'start' }); }
  const wave = number => {
    const samples = 16000, bytes = new Uint8Array(44 + samples * 2), v = new DataView(bytes.buffer);
    const text = (offset, s) => [...s].forEach((c, i) => v.setUint8(offset + i, c.charCodeAt(0)));
    text(0, 'RIFF'); v.setUint32(4, bytes.length - 8, true); text(8, 'WAVE'); text(12, 'fmt '); v.setUint32(16, 16, true);
    v.setUint16(20, 1, true); v.setUint16(22, 1, true); v.setUint32(24, 16000, true); v.setUint32(28, 32000, true);
    v.setUint16(32, 2, true); v.setUint16(34, 16, true); text(36, 'data'); v.setUint32(40, samples * 2, true);
    for (let i = 0; i < samples; i++) v.setInt16(44 + i * 2, Math.round(1500 * Math.sin(i * Math.PI * 2 * (300 + number * 70) / 16000)), true);
    return bytes;
  };
  for (let number = 1; number <= (version === '1.4' ? 3 : 2); number++) {
    const ref = (await data.execute(id, { type: 'beginCapture', operationId: `begin-${number}` })).result;
    const unplayable = number === 3;
    await data.execute(id, { type: unplayable ? 'stageCapturedAudio' : 'stageAudio', operationId: `stage-${number}`, ...ref,
      bytes: unplayable ? new Uint8Array([0, 255, 13, 10, 77, 48, 49, 55]) : wave(number),
      metadata: { endReason: 'released', audioIntegrity: unplayable ? 'unplayable' : 'complete', durationMs: 1000, mimeType: unplayable ? 'audio/webm' : 'audio/wav', fileExtension: unplayable ? 'webm' : 'wav' } });
    await data.execute(id, { type: 'verifyAudio', operationId: `verify-${number}`, ...ref });
    if (unplayable) await data.execute(id, { type: 'manualText', operationId: `manual-${number}`, ...ref, text: '虚构：不可播放原音后确认手打。', confirmed: true, confirmedAudioMissing: true });
    else await data.execute(id, { type: 'asrResult', operationId: `asr-${number}`, ...ref, text: `  虚构观察 ${number}：接球后抬头。  `, expectedAsrGeneration: 0 });
  }
  let snapshot = await data.read(id), first = snapshot.records[0];
  await data.execute(id, { type: 'revoke', operationId: 'revoke', recordId: first.recordId, expectedRevisionCount: 0 });
  const ref = (await data.execute(id, { type: 'beginCapture', operationId: 'begin-missing' })).result;
  await data.execute(id, { type: 'captureUnavailable', operationId: 'unavailable', ...ref, endReason: 'start_failed' });
  await data.execute(id, { type: 'manualText', operationId: 'manual-missing', ...ref, text: '虚构：采集时没有原音，确认手打。', confirmed: true, confirmedAudioMissing: true });
  await data.execute(id, { type: 'end', operationId: 'end' });
  return data.read(id);
}
