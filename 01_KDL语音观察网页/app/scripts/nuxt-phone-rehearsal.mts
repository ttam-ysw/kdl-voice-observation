// An explicit, isolated LAN fixture. Never reads a production directory or provider key.
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createTcpServer, connect, type Socket, type AddressInfo } from 'node:net';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, join } from 'node:path';
import { tmpdir } from 'node:os';
import { X509Certificate, createPrivateKey, randomBytes, randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { appRoot, ensureNoLinks } from './files.mjs';
import { lanBoundary, allowedPeer, certificateProfile } from './serve-iphone-lan.mjs';
import { nuxtAssets } from './nuxt-frontend.mjs';
import { createTeamServer } from '../backend/m025-server.mjs';
import { changeMember, openMembers } from '../backend/m025-members.mjs';
import { openOnlineClassroomStore } from '../backend/m028-online-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';
import { openInterviewStore } from '../backend/m028-interview-store.mjs';
import { openEvidenceStore } from '../backend/m028-evidence-store.mjs';
import { openClassroomGuidanceStore } from '../backend/m028-guidance-store.mjs';
import { loadClassroomNitro } from '../backend/nitro/load-classroom-nitro.mjs';
import { asrConfiguration } from '../config/asr.mjs';
import { guidanceCatalog } from '../fusion/guidance-catalog.mjs';
import type { Classroom, Roster } from '../contracts/collection-contracts.ts';
import type { TeamRuntime } from '../backend/types/team-gateway.ts';
import type { NuxtFrontendRelease } from '../backend/types/nuxt-frontend.ts';

type Role = 'admin' | 'android' | 'iphone';
interface Account { id: string; token: string; displayName: string }
interface PrivateState {
  schema: 'kdl.phone-rehearsal.private.v1'; origin: string; classId: string;
  accounts: Record<Role, Account>;
}
interface Options { configPath: string; httpsPort?: number; setupPort?: number }
const inside = (parent: string, child: string) => {
  const name = relative(resolve(parent), resolve(child));
  return !!name && name !== '..' && !name.startsWith('..' + (process.platform === 'win32' ? '\\' : '/')) && !isAbsolute(name);
};
const escape = (value: string) => value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const listen = (server: Server | ReturnType<typeof createTcpServer>, port: number, host: string) =>
  new Promise<void>((done, reject) => { server.once('error', reject); server.listen(port, host, done); });

export async function startPhoneRehearsal({ configPath, httpsPort = 4297, setupPort = 4298 }: Options) {
  if (![httpsPort, setupPort].every(port => Number.isInteger(port) && port >= 1024 && port <= 65535) || httpsPort === setupPort)
    throw Error('PHONE_REHEARSAL_PORT_INVALID');
  const privateRoot = dirname(resolve(configPath));
  if (!inside(tmpdir(), privateRoot) || !/^kdl-iphone-lan-[a-f0-9]{32}$/.test(privateRoot.split(/[\\/]/).at(-1) ?? '')
    || resolve(configPath) !== join(privateRoot, 'server-config.json')) throw Error('PHONE_REHEARSAL_PRIVATE_ROOT_REQUIRED');
  for (const file of ['server-config.json', 'server.key', 'server.crt', 'root.crt']) await ensureNoLinks(privateRoot, join(privateRoot, file));
  const config = JSON.parse(await readFile(configPath, 'utf8')) as { schemaVersion: number; address: string; name: string; rootSigningKeyRetained: boolean };
  if (config.schemaVersion !== 1 || config.rootSigningKeyRetained !== false || !/^KDL LAN Test \d{4}-\d{2}-\d{2}$/.test(config.name))
    throw Error('PHONE_REHEARSAL_CERTIFICATE_CONFIG_INVALID');
  const boundary = lanBoundary(config.address), origin = `https://${boundary.address}:${httpsPort}`;
  const key = await readFile(join(privateRoot, 'server.key')), cert = await readFile(join(privateRoot, 'server.crt'));
  const ca = await readFile(join(privateRoot, 'root.crt')), root = new X509Certificate(ca), leaf = new X509Certificate(cert);
  if (!root.ca || leaf.ca || !root.verify(root.publicKey) || !leaf.verify(root.publicKey) || !leaf.checkIssued(root)
    || !leaf.checkPrivateKey(createPrivateKey(key)) || !leaf.checkIP(boundary.address)
    || [root, leaf].some(item => Date.now() < Date.parse(item.validFrom) || Date.now() >= Date.parse(item.validTo)
      || Date.parse(item.validTo) - Date.parse(item.validFrom) > 8 * 86400000)) throw Error('PHONE_REHEARSAL_CERTIFICATE_INVALID');
  const directory = join(privateRoot, 'fictional-state');
  await ensureNoLinks(privateRoot, directory, { allowMissing: true }); await mkdir(directory, { recursive: true });
  const privateStatePath = join(privateRoot, 'phone-accounts.private.json');
  await ensureNoLinks(privateRoot, privateStatePath, { allowMissing: true });
  let saved: PrivateState | undefined;
  try { saved = JSON.parse(await readFile(privateStatePath, 'utf8')) as PrivateState; }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  if (saved && (saved.schema !== 'kdl.phone-rehearsal.private.v1' || saved.origin !== origin)) throw Error('PHONE_REHEARSAL_RESUME_MISMATCH');
  const definitions: Record<Role, { id: string; displayName: string }> = {
    admin: { id: 'phone-test-admin', displayName: '真机测试管理员' },
    android: { id: 'phone-test-android', displayName: '安卓测试观察员' },
    iphone: { id: 'phone-test-iphone', displayName: 'iPhone测试观察员' },
  };
  const accounts = saved?.accounts ?? Object.fromEntries(Object.entries(definitions).map(([role, item]) =>
    [role, { ...item, token: changeMember(directory, 'create', item.id).token! }])) as Record<Role, Account>;
  const members = openMembers(directory);
  for (const role of ['admin', 'android', 'iphone'] as const) {
    if (accounts[role]?.id !== definitions[role].id || members.authenticate(accounts[role].token) !== definitions[role].id)
      throw Error('PHONE_REHEARSAL_ACCOUNT_INVALID');
  }
  // No classifier, advisor, ASR source or paid executor is supplied to any Store.
  const online = openOnlineClassroomStore({ directory, members });
  const materials = openSharedMaterialStore({ directory, onlineClassrooms: online });
  const interviews = openInterviewStore({ directory, onlineClassrooms: online });
  const evidence = openEvidenceStore({ directory, onlineClassrooms: online, onlineMaterials: materials });
  const guidance = openClassroomGuidanceStore({ directory, onlineClassrooms: online, onlineMaterials: materials, onlineInterviews: interviews, onlineEvidence: evidence });
  let team: TeamRuntime | undefined, fusion: Server | undefined, setup: Server | undefined;
  let proxy: ReturnType<typeof createTcpServer> | undefined, timer: ReturnType<typeof setInterval> | undefined;
  const sockets = new Set<Socket>();
  let stopping: Promise<void> | undefined, providerGuardInvocations = 0;
  const counters = { requests: 0, asrRequests: 0, rejectedAsrRequests: 0, nitroRequests: 0, analysisDenied: 0 };
  const stop = () => stopping ??= (async () => {
    if (timer) clearInterval(timer);
    for (const socket of sockets) socket.destroy();
    await Promise.all([proxy, setup, fusion].filter(Boolean).map(server => new Promise<void>(done => {
      server!.close(() => done()); if ('closeAllConnections' in server!) (server as Server).closeAllConnections();
    })));
    await team?.stop(); guidance.close(); evidence.close(); interviews.close(); materials.close(); online.close();
  })();
  try {
    if (!saved) {
      online.initializeAdmin(accounts.admin.id);
      const execute = (command: string, payload: unknown) => online.execute(accounts.admin.id, {
        operationId: randomUUID(), expectedRevision: online.workspace(accounts.admin.id).revision, command, payload,
      }).result;
      for (const role of ['admin', 'android', 'iphone'] as const) execute('setRole', {
        memberId: accounts[role].id, role: role === 'admin' ? 'admin' : 'observer', displayName: accounts[role].displayName,
      });
      const roster = execute('saveRoster', { schoolName: '虚构测试学校', className: '安卓与iPhone测试班',
        students: Array.from({ length: 10 }, (_, index) => ({ name: '测试学生' + String(index + 1).padStart(2, '0'), number: index + 1 })) }) as Roster;
      const classroom = execute('createClass', { title: '双手机录音测试（无收费）', rosterId: roster.id,
        studentIds: roster.students.map(student => student.id), plannedStartAt: new Date(Date.now() - 60000).toISOString(),
        plannedEndAt: new Date(Date.now() + 86400000).toISOString(), indicatorIds: ['U001'], visibility: 'public' }) as Classroom;
      for (const role of ['admin', 'android', 'iphone'] as const) online.execute(accounts[role].id, {
        operationId: randomUUID(), expectedRevision: online.workspace(accounts[role].id).revision,
        command: 'joinClass', payload: { classId: classroom.id },
      });
      execute('claimStudents', { classId: classroom.id, memberId: accounts.android.id, studentIds: classroom.students.slice(0, 5).map(student => student.id) });
      execute('claimStudents', { classId: classroom.id, memberId: accounts.iphone.id, studentIds: classroom.students.slice(5).map(student => student.id) });
      saved = { schema: 'kdl.phone-rehearsal.private.v1', origin, classId: classroom.id, accounts };
      await writeFile(privateStatePath, JSON.stringify(saved, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    }
    for (const role of ['admin', 'android', 'iphone'] as const) {
      if (online.profile(accounts[role].id).role !== (role === 'admin' ? 'admin' : 'observer')) throw Error('PHONE_REHEARSAL_ROLE_MISMATCH');
      online.classDetails(accounts[role].id, saved.classId);
    }
    // Only a disabled config is available here. Every analysis request is rejected;
    // this loopback fixture never imports Python, providers or authorization files.
    fusion = createHttpServer((req, res) => {
      const isConfig = req.method === 'GET' && req.url === '/api/fusion/config';
      if (!isConfig) counters.analysisDenied++;
      const bytes = Buffer.from(JSON.stringify(isConfig ? { protocol: 'kdl.fusion.v1', ruleHash: 'f'.repeat(64), dataClass: 'fictional',
        supportedIndicators: guidanceCatalog.indicators.map(item => item.id), modelRoute: 'disabled',
        features: { recordSplit: false, autoPreparation: false } } : {
        ok: false, error: { code: 'PHONE_TEST_CLOUD_DISABLED', message: '手机测试未开启转写或分析；原音保存在本机。', automaticRetry: false },
      }));
      res.writeHead(isConfig ? 200 : 503, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': bytes.length, 'Cache-Control': 'no-store' });
      res.end(bytes); req.resume();
    });
    await listen(fusion, 0, '127.0.0.1');
    const bundle = await nuxtAssets(), loaded = await loadClassroomNitro();
    const configuration = asrConfiguration({});
    if (configuration.enabled || configuration.ready || configuration.apiKey || configuration.clientToken) throw Error('PHONE_REHEARSAL_ASR_MUST_BE_DISABLED');
    const disabled = () => { providerGuardInvocations++; throw Error('PHONE_REHEARSAL_PROVIDER_FORBIDDEN'); };
    team = await createTeamServer({ ...bundle, frontendRelease: bundle.frontendRelease as NuxtFrontendRelease,
      certificate: { key, cert: Buffer.concat([cert, Buffer.from('\n'), ca]) }, members,
      origin, configuration, authorization: { enabled: false, expiresAt: new Date(Date.now() - 60000).toISOString(), sessionCreatedAfter: Date.now(), remaining: () => 0, allow: disabled },
      dependencies: { transcribe: disabled }, onlineClassrooms: online, onlineMaterials: materials, onlineInterviews: interviews,
      onlineEvidence: evidence, onlineGuidance: guidance, entryPath: '/fusion-live.html',
      fusionBackend: { host: '127.0.0.1', port: (fusion.address() as AddressInfo).port, key: randomBytes(32) },
      classroomNitro: { ...loaded, async invokeClassroomNitro(...args) { counters.nitroRequests++; return loaded.invokeClassroomNitro(...args); } },
    });
    team.server.on('request', (req, res) => {
      counters.requests++;
      if (/^\/api\/(?:m014|v1\/asr)\//.test(req.url ?? '')) {
        counters.asrRequests++; res.once('finish', () => { if (res.statusCode >= 400) counters.rejectedAsrRequests++; });
      }
    });
    const innerPort = (team.server.address() as AddressInfo).port;
    proxy = createTcpServer(socket => {
      if (!allowedPeer(socket.remoteAddress, boundary) || sockets.size >= 64) { socket.destroy(); return; }
      const upstream = connect(innerPort, '127.0.0.1'); sockets.add(socket); sockets.add(upstream);
      socket.setTimeout(120000, () => socket.destroy()); upstream.setTimeout(120000, () => upstream.destroy());
      socket.on('error', () => upstream.destroy()); upstream.on('error', () => socket.destroy());
      socket.on('close', () => { sockets.delete(socket); upstream.destroy(); });
      upstream.on('close', () => { sockets.delete(upstream); socket.destroy(); });
      socket.pipe(upstream).pipe(socket);
    });
    const publicStatus = () => ({ schema: 'kdl.phone-rehearsal.status.v1', at: new Date().toISOString(), pid: process.pid,
      origin, setupUrl: `http://${boundary.address}:${setupPort}/`, classId: saved!.classId,
      fictionalOnly: true, paidServicesEnabled: false, configuredRealProviders: 0, providerGuardInvocations,
      asr: { enabled: false, ready: false, authorizationEnabled: false, remaining: 0 },
      analysis: { enabled: false }, voiceprintCloud: { enabled: false }, worker: { started: false },
      certificateName: config.name, certificateFingerprintSha256: root.fingerprint256, certificateExpiresAt: new Date(leaf.validTo).toISOString(),
      frontendSha256: bundle.manifest.sha256, nitroCapabilities: loaded.capabilities, counters: { ...counters } });
    const profile = certificateProfile(root, config.name);
    const html = Buffer.from(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>KDL 双手机测试准备</title><style>body{font:17px/1.65 system-ui;max-width:42rem;margin:24px auto;padding:0 20px;color:#172b45}h1{color:#155eef;font-size:25px}a{color:#155eef}strong{color:#248641}code{overflow-wrap:anywhere;font-size:13px}li{margin:12px 0}</style><h1>KDL 双手机测试准备</h1><p><strong>独立虚构课堂 · 真实收费服务关闭</strong></p><p>安装测试证书后，使用聊天中对应手机的专用链接。此下载页不提供账号密钥。电脑须保持开机，两台手机连接同一路由器。</p><ul><li><b>安卓 / Chrome：</b><a href="/kdl-lan-test-root.cer">下载测试CA证书</a>，在手机设置搜索“安装证书”，选择“CA证书”。完成后用Chrome打开安卓专用链接。</li><li><b>iPhone / Safari：</b><a href="/kdl-lan-test.mobileconfig">下载测试证书描述文件</a>，到“设置 → 通用 → VPN与设备管理”安装，再到“通用 → 关于本机 → 证书信任设置”开启本证书的完全信任。完成后用Safari打开iPhone专用链接。</li></ul><p>名称：${escape(config.name)}<br>有效期至：${escape(new Date(leaf.validTo).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false }))}<br>SHA-256：<code>${root.fingerprint256}</code></p><p>首轮：进入绿色测试课堂 → 点学生卡片查看详情后返回 → GO → 按住录音约8秒并松开 → 等待原音保存 → 回听 → 刷新后再次回听。转写未开启，出现“待转写/服务未开启”属于本轮预期，不要反复点击重试。</p><p>只说虚构测试句，不输入真实学生资料。先完成短录音，不进行锁屏或清理缓存。测试完成后，安卓在用户凭据/受信任凭据中移除此CA；iPhone在VPN与设备管理中移除此描述文件。</p><p><a href="/status.json">查看当前测试服务状态</a></p></html>`);
    setup = createHttpServer((req, res) => {
      const send = (status: number, bytes: Buffer, type = 'text/plain; charset=utf-8') => {
        res.writeHead(status, { 'Content-Type': type, 'Content-Length': bytes.length, 'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'" });
        res.end(req.method === 'HEAD' ? undefined : bytes);
      };
      if (!allowedPeer(req.socket.remoteAddress, boundary) || req.headers.host !== `${boundary.address}:${setupPort}`) return send(403, Buffer.alloc(0));
      if (!['GET', 'HEAD'].includes(req.method ?? '')) return send(405, Buffer.alloc(0));
      if (req.headers['transfer-encoding'] || req.headers['content-length'] && req.headers['content-length'] !== '0') return send(400, Buffer.alloc(0));
      if (req.url === '/') return send(200, html, 'text/html; charset=utf-8');
      if (req.url === '/kdl-lan-test-root.cer') return send(200, root.raw, 'application/x-x509-ca-cert');
      if (req.url === '/kdl-lan-test.mobileconfig') return send(200, profile, 'application/x-apple-aspen-config');
      if (req.url === '/status.json') return send(200, Buffer.from(JSON.stringify(publicStatus())), 'application/json; charset=utf-8');
      return send(404, Buffer.alloc(0));
    });
    setup.requestTimeout = 10000; setup.headersTimeout = 10000; setup.maxConnections = 16;
    await listen(proxy, httpsPort, boundary.address); await listen(setup, setupPort, boundary.address);
    const receiptPath = join(privateRoot, 'phone-runtime.private.json');
    await ensureNoLinks(privateRoot, receiptPath, { allowMissing: true });
    const receipt = { ...publicStatus(), directory, configPath: resolve(configPath), privateStatePath,
      accounts: Object.fromEntries((['admin', 'android', 'iphone'] as const).map(role => [role, { id: accounts[role].id,
        displayName: accounts[role].displayName, pairedUrl: origin + '/m027-connect.html#member=' + accounts[role].token }])) };
    await writeFile(receiptPath, JSON.stringify(receipt, null, 2) + '\n', { mode: 0o600 });
    timer = setInterval(() => { if (Date.now() >= Date.parse(leaf.validTo)) void stop(); }, 30000); timer.unref();
    return { origin, setupUrl: receipt.setupUrl, receiptPath, publicStatus, accounts, classId: saved.classId, online, stop };
  } catch (error) { await stop(); throw error; }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const args = process.argv.slice(2);
  if (args.some(arg => !/^--(?:config|https-port|setup-port)=/.test(arg))) throw Error('PHONE_REHEARSAL_ARGUMENT_INVALID');
  const configPath = args.find(arg => arg.startsWith('--config='))?.slice(9);
  if (!configPath) throw Error('PHONE_REHEARSAL_CERTIFICATE_CONFIG_REQUIRED');
  // Do not propagate shell credentials to any module that defaults to process.env.
  for (const name of Object.keys(process.env)) if (/^KDL_/i.test(name)) delete process.env[name];
  const runtime = await startPhoneRehearsal({ configPath,
    httpsPort: Number(args.find(arg => arg.startsWith('--https-port='))?.slice(13) ?? 4297),
    setupPort: Number(args.find(arg => arg.startsWith('--setup-port='))?.slice(13) ?? 4298) });
  for (const signal of ['SIGINT', 'SIGTERM'] as const) process.once(signal, () => { void runtime.stop(); });
  console.log(JSON.stringify({ ...runtime.publicStatus(), receiptPath: runtime.receiptPath }));
}
