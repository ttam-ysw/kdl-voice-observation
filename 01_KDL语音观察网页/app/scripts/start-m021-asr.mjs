import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { m021LocalAssets } from './m021-local.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { openM021UnlimitedAuthorization } from '../backend/m021-unlimited-authorization.mjs';
import { createM014Server } from '../backend/m014-server.mjs';
import { loadM014LanCertificate, createM014IphoneServer } from '../backend/m014-iphone.mjs';
import { createProgressLog } from '../backend/asr/progress-log.mjs';

const stops = [];
try {
  if (process.argv.slice(2).some(a => a !== '--check')) throw Error('INVALID_ARGUMENT');
  const configuration = asrConfiguration(process.env);
  delete process.env.KDL_ASR_API_KEY; delete process.env.KDL_DOUBAO_API_KEY;
  delete process.env.KDL_ASR_CLIENT_TOKEN; delete process.env.KDL_DOUBAO_BOOSTING_TABLE_ID;
  if (!configuration.ready) throw Error(configuration.code);
  const info = JSON.parse(await readFile(resolve(appRoot, 'evidence/m012-iphone-lan/certificate-info.json'), 'utf8'));
  const certificate = await loadM014LanCertificate(info.configPath), bundled = await m021LocalAssets();
  if (process.argv.includes('--check')) {
    console.log(JSON.stringify({ status: 'M022_ASR_CONFIG_READY', provider: configuration.provider,
      model: configuration.model, hotwords: { version: configuration.hotwords.version,
        count: configuration.hotwords.count, remote: configuration.hotwords.enabled },
      sha256: bundled.manifest.sha256, paidCalls: 0 }));
  } else {
    const monitor = createProgressLog(resolve(appRoot, '.m014-private/m021-monitor/events.jsonl'));
    stops.push(() => monitor.close());
    let active = null;
    const authorization = { get enabled() { return !!active; }, remaining: () => active?.remaining() ?? 0,
      allow: (...args) => { if (!active) throw Error('ASR_DISABLED'); return active.allow(...args); } };
    const desktop = createM014Server({ port: 4213, ...bundled, configuration, authorization,
      dependencies: { onProgress: monitor.observer('电脑') } });
    stops.push(() => new Promise(done => { desktop.server.close(done); desktop.server.closeAllConnections(); }));
    await new Promise((done, reject) => { desktop.server.once('error', reject); desktop.server.listen(4213, '127.0.0.1', done); });
    const phones = [];
    for (const port of [4214, 4215]) {
      const phone = await createM014IphoneServer({ certificate, ...bundled, configuration, authorization, port,
        dependencies: { onProgress: monitor.observer(port === 4214 ? '安卓入口' : 'iPhone入口') } });
      phones.push(phone); stops.push(phone.stop);
    }
    active = openM021UnlimitedAuthorization(resolve(appRoot, '.m014-private/m021-unlimited-20260917'));
    if (active.remaining() <= 0) throw Error('ASR_DISABLED');
    console.log(JSON.stringify({ status: 'M022_ASR_READY', provider: configuration.provider, model: configuration.model,
      desktop: 'http://127.0.0.1:4213/',
      android: phones[0].pairingUrl, iphone: phones[1].pairingUrl, expiresAt: phones[0].expiresAt,
      unlimited: true, remainingCalls: null, maxCalls: null, maxCostCny: null, sha256: bundled.manifest.sha256 }));
    console.log('请分别打开以上入口，新建虚构测试课堂。手机配对窗口为1小时；旧页面记录仍在原地址。保持本窗口开启。');
  }
} catch (error) {
  await Promise.all(stops.map(stop => stop()));
  const known = ['ASR_DISABLED', 'CREDENTIALS_NOT_READY', 'DECODER_NOT_READY', 'HOTWORDS_INVALID',
    'HOTWORDS_REMOTE_NOT_READY', 'AUTHORIZATION_INVALID', 'CERTIFICATE_INVALID'];
  console.error(JSON.stringify({ status: 'M022_ASR_NOT_STARTED', code: known.includes(error.message) ? error.message : error.code === 'EADDRINUSE' ? 'EADDRINUSE' : 'CHECK_FAILED' }));
  process.exitCode = 1;
}
