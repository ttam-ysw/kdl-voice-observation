const messages = Object.freeze({
  DURATION_MISMATCH: '录音计时与音频实际时长差异过大，本机校验未通过，尚未提交识别服务。原音已保留，请重新录音或手动输入。',
  AUDIO_DURATION_INVALID: '音频实际时长不在 0.8 至 25 秒范围内，尚未提交识别服务。原音已保留，请重新录音或手动输入。',
  AUDIO_INVALID: '音频未通过本机解码校验，尚未提交识别服务。原音已保留，请重新录音或手动输入。',
});
export const transcriptionFailureMessage = code => messages[code] || '本次识别未完成，可重试或重新录音。';
