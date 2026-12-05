import { createServer, type Server } from 'node:http';
import { readFile, writeFile, rename, mkdir, lstat, readdir } from 'node:fs/promises';
import { resolve, relative, isAbsolute, dirname, sep, parse } from 'node:path';
import { tmpdir } from 'node:os';
import { randomBytes, randomUUID, X509Certificate, createPrivateKey } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { TeamRuntime } from '../../../app/backend/types/team-gateway.ts';
import type { OnlineClassroomStore } from '../../../app/backend/types/online-store.ts';
import type { Roster, Classroom, OnlineCommandName, CommandPayloads, CommandResults } from '../../../app/contracts/collection-contracts.ts';

const schema = 'kdl.shanghai-preview.config.v1';
const accountNames = ['admin', 'android', 'iphone'] as const;
type AccountName = typeof accountNames[number];
interface Config {
  schema: typeof schema; apiRoot: string; frontendStage: string; stateDirectory: string;
  certificatePath: string; keyPath: string; seedPath: string; origin: string; port: number; localTest?: boolean;
  iflytekConfigPath?: string;
}
interface Seed { schema: 'kdl.shanghai-preview.seed.v1'; passwords: Record<AccountName, string> }
interface Journal {
  schema: 'kdl.shanghai-preview.initialization.v1'; origin: string; startedAt: string;
  operations: Record<string, string>; completed: boolean; classId?: string;
  accounts: Partial<Record<AccountName, string>>;
}
const usernames: Record<AccountName, string> = { admin: 'preview-admin', android: 'preview-android', iphone: 'preview-iphone' };
const displayNames: Record<AccountName, string> = { admin: '测试管理员', android: '安卓测试老师', iphone: 'iPhone测试老师' };
const adminId = 'shanghai-preview-admin';
function need(value: unknown, code: string): asserts value { if (!value) throw Error(code); }
const record = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const inside = (base: string, child: string) => { const name = relative(resolve(base), resolve(child)); return !!name && name !== '..' && !name.startsWith('..' + sep) && !isAbsolute(name); };
async function noLinks(path: string, missingLast = false): Promise<void> {
  const target = resolve(path), root = parse(target).root;
  let current = root;
  for (const part of relative(root, target).split(sep)) {
    if (!part) continue; current = resolve(current, part);
    try { need(!(await lstat(current)).isSymbolicLink(), 'PREVIEW_PATH_LINK_REJECTED'); }
    catch (error) { if (missingLast && current === target && (error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  }
}
async function json(path: string, secret = false): Promise<unknown> {
  await noLinks(path); const info = await lstat(path);
  need(info.isFile() && info.nlink === 1 && info.size <= 65536, 'PREVIEW_CONFIG_FILE_INVALID');
  if (secret && process.platform !== 'win32') need((info.mode & 0o077) === 0, 'PREVIEW_SECRET_PERMISSIONS_INVALID');
  return JSON.parse(await readFile(path, 'utf8')) as unknown;
}
function validateConfig(value: unknown): Config {
  const fields = ['schema','apiRoot','frontendStage','stateDirectory','certificatePath','keyPath','seedPath','origin','port'];
  need(record(value) && fields.every(name => Object.hasOwn(value, name)) && Object.keys(value).every(name => fields.includes(name) || name === 'localTest' || name === 'iflytekConfigPath'), 'PREVIEW_CONFIG_INVALID');
  need(value.schema === schema && (value.localTest === undefined || typeof value.localTest === 'boolean'), 'PREVIEW_CONFIG_INVALID');
  for (const name of ['apiRoot','frontendStage','stateDirectory','certificatePath','keyPath','seedPath']) need(typeof value[name] === 'string' && isAbsolute(value[name]) && !/[\0\r\n]/.test(value[name]), 'PREVIEW_CONFIG_PATH_INVALID');
  need(typeof value.origin === 'string' && typeof value.port === 'number' && Number.isInteger(value.port) && value.port >= 1024 && value.port <= 65535, 'PREVIEW_CONFIG_ORIGIN_INVALID');
  const origin = new URL(value.origin);
  need(origin.origin === value.origin && origin.protocol === 'https:' && !origin.username && !origin.password, 'PREVIEW_CONFIG_ORIGIN_INVALID');
  const state = resolve(value.stateDirectory as string), local = value.localTest === true;
  if (value.iflytekConfigPath !== undefined) need(typeof value.iflytekConfigPath === 'string' && isAbsolute(value.iflytekConfigPath)
    && !/[\0\r\n]/.test(value.iflytekConfigPath) && !inside(state, value.iflytekConfigPath) && resolve(value.iflytekConfigPath) !== state
    && (local || value.iflytekConfigPath === '/etc/kdl-preview/iflytek.private.json'), 'PREVIEW_IFLYTEK_CONFIG_INVALID');
  if (local) need(inside(tmpdir(), state) && /^kdl-shanghai-preview-[a-zA-Z0-9_-]+$/.test(state.split(/[\\/]/).at(-1) ?? '') && ['127.0.0.1','localhost'].includes(origin.hostname), 'PREVIEW_LOCAL_TEST_ROOT_REQUIRED');
  else need(process.platform === 'linux' && ['/var/lib/kdl-preview', '/var/lib/kdl-preview/data'].includes(state) && !['kdl-observe.cn','www.kdl-observe.cn','localhost','127.0.0.1'].includes(origin.hostname), 'PREVIEW_ISOLATED_ORIGIN_REQUIRED');
  for (const name of ['apiRoot','frontendStage','certificatePath','keyPath','seedPath']) need(resolve(value[name] as string) !== state && !inside(state, value[name] as string), 'PREVIEW_STATE_INPUT_OVERLAP');
  need(!inside(value.apiRoot as string, state) && !inside(value.frontendStage as string, state), 'PREVIEW_STATE_INPUT_OVERLAP');
  return value as unknown as Config;
}
async function atomicJson(path: string, value: unknown): Promise<void> {
  await noLinks(path, true); const temporary = path + '.' + randomBytes(8).toString('hex') + '.tmp';
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  await rename(temporary, path);
}
function seed(value: unknown): Seed {
  need(record(value) && value.schema === 'kdl.shanghai-preview.seed.v1' && Object.keys(value).sort().join(',') === 'passwords,schema' && record(value.passwords) && Object.keys(value.passwords).sort().join(',') === 'admin,android,iphone', 'PREVIEW_SEED_INVALID');
  for (const key of accountNames) need(typeof value.passwords[key] === 'string' && value.passwords[key].length >= 12 && value.passwords[key].length <= 128 && !/[\x00-\x1f\x7f]/.test(value.passwords[key]), 'PREVIEW_SEED_INVALID');
  need(new Set(Object.values(value.passwords)).size === 3, 'PREVIEW_SEED_PASSWORDS_DISTINCT_REQUIRED');
  return value as unknown as Seed;
}
async function initialize(config: Config, online: OnlineClassroomStore, journal: Journal, journalPath: string): Promise<void> {
  if (journal.completed) return;
  const secrets = seed(await json(config.seedPath, true));
  if (online.profile(adminId).role !== 'admin') online.initializeAdmin(adminId);
  const operation = (name: string) => {
    const value = journal.operations[name]; need(typeof value === 'string', 'PREVIEW_INITIALIZATION_OPERATION_MISSING'); return value;
  };
  await online.accounts.execute(adminId, { operationId: operation('admin-password'), command: 'setCredentials', payload: { memberId: adminId, username: usernames.admin, password: secrets.passwords.admin } });
  journal.accounts.admin = adminId;
  for (const role of ['android', 'iphone'] as const) {
    const saved = await online.accounts.execute(adminId, { operationId: operation(role + '-password'), command: 'createTeacher', payload: { displayName: displayNames[role], username: usernames[role], password: secrets.passwords[role] } });
    journal.accounts[role] = saved.account.id;
  }
  const execute = <K extends OnlineCommandName>(name: string, command: K, payload: CommandPayloads[K], actor = adminId): CommandResults[K] => online.execute(actor, {
    operationId: operation(name), expectedRevision: online.workspace(actor).revision, command, payload,
  }).result as CommandResults[K];
  execute('admin-display', 'setRole', { memberId: adminId, role: 'admin', displayName: displayNames.admin });
  const roster = execute('roster', 'saveRoster', { schoolName: '虚构测试学校', className: '上海双手机测试班',
    students: Array.from({length: 10}, (_, index) => ({ name: '测试学生' + String(index + 1).padStart(2, '0'), number: index + 1 })) }) as Roster;
  const startedAt = Date.parse(journal.startedAt);
  const classroom = execute('classroom', 'createClass', { title: '双手机观察测试（无收费）', rosterId: roster.id,
    studentIds: roster.students.map(student => student.id), plannedStartAt: new Date(startedAt - 60000).toISOString(),
    plannedEndAt: new Date(startedAt + 7 * 86400000).toISOString(), indicatorIds: ['U001'], visibility: 'public' }) as Classroom;
  for (const role of accountNames) {
    const id = journal.accounts[role]; need(typeof id === 'string', 'PREVIEW_INITIALIZATION_ACCOUNT_MISSING');
    execute(role + '-join', 'joinClass', { classId: classroom.id }, id);
  }
  for (const [role, start] of [['android',0],['iphone',5]] as const) execute(role + '-claim', 'claimStudents', {
    classId: classroom.id, memberId: journal.accounts[role], studentIds: classroom.students.slice(start,start + 5).map(student => student.id),
  });
  journal.classId = classroom.id; journal.completed = true;
  await atomicJson(journalPath, journal);
  for (const role of accountNames) secrets.passwords[role] = '';
}

export async function startPreview(configPath: string) {
  // Modules receive explicit empty/disabled settings. No existing site's env or keys are loaded.
  for (const name of Object.keys(process.env)) if (/^(?:KDL_|ALIYUN_|DOUBAO_|DEEPSEEK_|OPENAI_|DASHSCOPE_)/i.test(name)) delete process.env[name];
  const config = validateConfig(await json(resolve(configPath), true));
  for (const path of [config.apiRoot, config.frontendStage, config.certificatePath, config.keyPath]) await noLinks(path);
  await noLinks(config.stateDirectory, true); await mkdir(config.stateDirectory, { recursive: false, mode: 0o700 }).catch(error => { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; });
  const stateInfo = await lstat(config.stateDirectory);
  need(stateInfo.isDirectory() && (process.platform === 'win32' || (stateInfo.mode & 0o077) === 0), 'PREVIEW_STATE_PERMISSIONS_INVALID');
  const journalPath = resolve(config.stateDirectory, 'initialization.private.json');
  let journal: Journal;
  try {
    const saved = await json(journalPath, true);
    need(record(saved) && saved.schema === 'kdl.shanghai-preview.initialization.v1' && saved.origin === config.origin && typeof saved.completed === 'boolean' && typeof saved.startedAt === 'string' && record(saved.operations) && record(saved.accounts), 'PREVIEW_STATE_ORIGIN_MISMATCH');
    journal = saved as unknown as Journal;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    need((await readdir(config.stateDirectory)).length === 0, 'PREVIEW_FRESH_STATE_REQUIRED');
    journal = { schema: 'kdl.shanghai-preview.initialization.v1', origin: config.origin, startedAt: new Date().toISOString(), completed: false, accounts: {},
      operations: Object.fromEntries(['admin-password','android-password','iphone-password','admin-display','roster','classroom','admin-join','android-join','iphone-join','android-claim','iphone-claim'].map(name => [name,randomUUID()])) };
    await atomicJson(journalPath, journal);
  }
  const load = <T,>(path: string): Promise<T> => import(pathToFileURL(resolve(config.apiRoot, path)).href) as Promise<T>;
  const { changeMember, openMembers } = await load<typeof import('../../../app/backend/m025-members.mjs')>('backend/m025-members.mjs');
  try { const existing = openMembers(config.stateDirectory); need(existing.legacyList().some(member => member.id === adminId), 'PREVIEW_BOOTSTRAP_ADMIN_MISSING'); }
  catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT' || journal.completed) throw error; changeMember(config.stateDirectory, 'create', adminId); }
  const members = openMembers(config.stateDirectory);
  const { openOnlineClassroomStore } = await load<typeof import('../../../app/backend/m028-online-store.mjs')>('backend/m028-online-store.mjs');
  const online = openOnlineClassroomStore({ directory: config.stateDirectory, members });
  let team: TeamRuntime | undefined, fusion: Server | undefined;
  const closeStores: (() => void)[] = [() => online.close()];
  let statusTimer: ReturnType<typeof setInterval> | undefined, stopping: Promise<void> | undefined, providerGuardInvocations = 0;
  let writingStatus = false;
  const counters = { requests: 0, nitroRequests: 0, deniedAnalysisRequests: 0, asrRequests: 0, rejectedAsrRequests: 0 };
  const statusPath = resolve(config.stateDirectory, 'runtime-status.private.json');
  let running = false;
  const startedAt = new Date().toISOString();
  let frontendVersion = '', nitroVersion = '';
  let speechStatus = { enabled: false, available: false, voiceprintAvailable: false, modelRoute: 'disabled', keyConfigured: false };
  let speechExpiresAt = Infinity;
  const speechEnabled = () => speechStatus.enabled && Date.now() < speechExpiresAt;
  const status = () => ({ schema: 'kdl.shanghai-preview.status.v1', at: new Date().toISOString(), startedAt, pid: process.pid,
    running, origin: config.origin, localTest: config.localTest === true, fictionalOnly: true, paidServicesEnabled: speechEnabled(),
    configuredRealProviders: speechEnabled() ? 1 : 0, providerGuardInvocations, worker: { started: false, executionRole: 'enqueue-only' },
    asr: { enabled: false, ready: false, authorizationEnabled: false, remaining: 0 }, analysis: { enabled: false }, voiceprintCloud: { enabled: speechEnabled() && speechStatus.voiceprintAvailable },
    iflytek: { ...speechStatus, enabled: speechEnabled(), available: speechEnabled(), voiceprintAvailable: speechEnabled() && speechStatus.voiceprintAvailable, authorizationExpired: Date.now() >= speechExpiresAt },
    frontendStageId: frontendVersion, nitroSha256: nitroVersion, counters: { ...counters },
    memory: { rssBytes: process.memoryUsage().rss, heapUsedBytes: process.memoryUsage().heapUsed }, cpuUsageMicroseconds: process.cpuUsage() });
  const stop = () => stopping ??= (async () => {
    running = false; if (statusTimer) clearInterval(statusTimer);
    // Stop accepting requests, then close the original stores in reverse creation order.
    await team?.stop();
    if (fusion) await new Promise<void>(done => { fusion!.close(() => done()); fusion!.closeAllConnections(); });
    for (const close of closeStores.reverse()) close();
    await atomicJson(statusPath, status());
  })();
  try {
    await initialize(config, online, journal, journalPath);
    const { openSharedMaterialStore } = await load<typeof import('../../../app/backend/m028-shared-store.mjs')>('backend/m028-shared-store.mjs');
    const { openInterviewStore } = await load<typeof import('../../../app/backend/m028-interview-store.mjs')>('backend/m028-interview-store.mjs');
    const { openEvidenceStore } = await load<typeof import('../../../app/backend/m028-evidence-store.mjs')>('backend/m028-evidence-store.mjs');
    const { openClassroomGuidanceStore } = await load<typeof import('../../../app/backend/m028-guidance-store.mjs')>('backend/m028-guidance-store.mjs');
    const { openIflytekRuntime } = await load<typeof import('../../../app/backend/core/iflytek-runtime.mjs')>('backend/core/iflytek-runtime.mjs');
    if (config.iflytekConfigPath) {
      const privateSpeech = await json(config.iflytekConfigPath, true);
      need(record(privateSpeech) && privateSpeech.schema === 'kdl.iflytek.configuration.v1' && record(privateSpeech.authorization)
        && typeof privateSpeech.authorization.expiresAt === 'string', 'PREVIEW_IFLYTEK_CONFIG_INVALID');
      speechExpiresAt = Date.parse(privateSpeech.authorization.expiresAt);
      need(Number.isFinite(speechExpiresAt), 'PREVIEW_IFLYTEK_CONFIG_INVALID');
    }
    const speech = await openIflytekRuntime(config.iflytekConfigPath && Date.now() < speechExpiresAt ? { KDL_IFLYTEK: '1', KDL_IFLYTEK_CONFIG: config.iflytekConfigPath } : {},
      { directory: config.stateDirectory, publicDirectory: config.frontendStage });
    speechStatus = speech.status;
    const material = openSharedMaterialStore({ directory: config.stateDirectory, onlineClassrooms: online }); closeStores.push(() => material.close());
    const execution = { executionRole: 'enqueue-only' as const, admission: () => false, canClaim: () => false };
    const interview = openInterviewStore({ directory: config.stateDirectory, onlineClassrooms: online, speechProvider: speech.provider, ...execution }); closeStores.push(() => interview.close());
    const evidence = openEvidenceStore({ directory: config.stateDirectory, onlineClassrooms: online, onlineMaterials: material, ...execution }); closeStores.push(() => evidence.close());
    const guidance = openClassroomGuidanceStore({ directory: config.stateDirectory, onlineClassrooms: online, onlineMaterials: material, onlineInterviews: interview, onlineEvidence: evidence, ...execution }); closeStores.push(() => guidance.close());
    const { guidanceCatalog } = await load<typeof import('../../../app/fusion/guidance-catalog.mjs')>('fusion/guidance-catalog.mjs');
    fusion = createServer((request, response) => {
      const isConfig = request.method === 'GET' && request.url === '/api/fusion/config';
      if (!isConfig) counters.deniedAnalysisRequests++;
      const bytes = Buffer.from(JSON.stringify(isConfig ? { protocol: 'kdl.fusion.v1', ruleHash: 'f'.repeat(64), dataClass: 'fictional',
        supportedIndicators: guidanceCatalog.indicators.map(item => item.id), modelRoute: 'disabled', features: { recordSplit: false, autoPreparation: false } } : {
        ok: false, error: { code: 'PREVIEW_CLOUD_DISABLED', message: '独立测试未开启转写或分析；可以保存原音并手动输入文字。', automaticRetry: false },
      }));
      response.writeHead(isConfig ? 200 : 503, { 'Content-Type':'application/json; charset=utf-8', 'Content-Length':bytes.length, 'Cache-Control':'no-store' }); response.end(bytes); request.resume();
    });
    fusion.maxConnections = 32; fusion.requestTimeout = 10000; fusion.headersTimeout = 5000;
    await new Promise<void>((done, reject) => { fusion!.once('error', reject); fusion!.listen(0, '127.0.0.1', done); });
    const { loadFrontendStage } = await load<typeof import('../../../app/backend/nuxt-frontend.mjs')>('backend/nuxt-frontend.mjs');
    const { loadClassroomNitro } = await load<typeof import('../../../app/backend/nitro/load-classroom-nitro.mjs')>('backend/nitro/load-classroom-nitro.mjs');
    const { asrConfiguration } = await load<typeof import('../../../app/config/asr.mjs')>('config/asr.mjs');
    const { createTeamServer } = await load<typeof import('../../../app/backend/m025-server.mjs')>('backend/m025-server.mjs');
    const stage = await loadFrontendStage({ directory: config.frontendStage }), loaded = await loadClassroomNitro();
    frontendVersion = stage.id; nitroVersion = loaded.manifest.sha256;
    const configuration = asrConfiguration({});
    need(!configuration.enabled && !configuration.ready && !configuration.apiKey && !configuration.clientToken, 'PREVIEW_ASR_MUST_BE_DISABLED');
    const keyInfo = await lstat(config.keyPath);
    const privateKeyMode = (keyInfo.mode & 0o077) === 0 || keyInfo.uid === 0 && keyInfo.gid === process.getgid?.() && (keyInfo.mode & 0o037) === 0;
    need(keyInfo.isFile() && keyInfo.nlink === 1 && (process.platform === 'win32' || privateKeyMode), 'PREVIEW_KEY_PERMISSIONS_INVALID');
    const key = await readFile(config.keyPath), cert = await readFile(config.certificatePath), certificate = new X509Certificate(cert);
    const hostname = new URL(config.origin).hostname;
    need(!certificate.ca && certificate.checkPrivateKey(createPrivateKey(key)) && !!(hostname === '127.0.0.1' ? certificate.checkIP(hostname) : certificate.checkHost(hostname))
      && Date.now() >= Date.parse(certificate.validFrom) && Date.now() < Date.parse(certificate.validTo), 'PREVIEW_CERTIFICATE_INVALID');
    const forbidden = (): never => { providerGuardInvocations++; throw Error('PREVIEW_PROVIDER_FORBIDDEN'); };
    team = await createTeamServer({ assets: stage.assets, manifest: { sha256: stage.manifest.buildSha256 }, frontendStage: stage,
      certificate: { key, cert }, members, port: config.port, origin: config.origin, configuration, decodeConcurrency: 2,
      authorization: { enabled:false, expiresAt:new Date(Date.now()-60000).toISOString(), sessionCreatedAfter:Date.now(), remaining:()=>0, allow:forbidden },
      dependencies: { transcribe:forbidden }, onlineClassrooms:online, onlineMaterials:material, onlineInterviews:interview,
      onlineEvidence:evidence, onlineGuidance:guidance, entryPath:'/fusion-live.html',
      fusionBackend:{host:'127.0.0.1',port:(fusion.address() as {port:number}).port,key:randomBytes(32)},
      classroomNitro:{...loaded,async invokeClassroomNitro(...args){ counters.nitroRequests++; return loaded.invokeClassroomNitro(...args); }},
    });
    team.server.maxConnections = 64;
    team.server.on('request', (request, response) => { counters.requests++;
      if (/^\/api\/(?:m014|v1\/asr)\//.test(request.url ?? '')) { counters.asrRequests++; response.once('finish',()=>{if(response.statusCode>=400)counters.rejectedAsrRequests++;}); }
    });
    running = true; await atomicJson(statusPath, status());
    statusTimer = setInterval(() => { if (writingStatus || !running) return; writingStatus = true;
      void atomicJson(statusPath,status()).catch(()=>{ console.error('PREVIEW_STATUS_WRITE_FAILED'); }).finally(()=>{writingStatus=false;});
    },15000); statusTimer.unref();
    return { origin:config.origin, status, stop, online };
  } catch (error) { await stop(); throw error; }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    need(args.length === 1 && args[0]!.startsWith('--config=') && args[0]!.length > 9, 'PREVIEW_ARGUMENT_INVALID');
    const runtime = await startPreview(args[0]!.slice(9));
    console.log(JSON.stringify({ status:'SHANGHAI_PREVIEW_RUNNING', origin:runtime.origin, pid:process.pid, paidServicesEnabled:runtime.status().paidServicesEnabled }));
    for (const signal of ['SIGINT','SIGTERM'] as const) process.once(signal,()=>{
      void runtime.stop().then(()=>{process.exitCode=0;}).catch(()=>{console.error('PREVIEW_STOP_FAILED');process.exitCode=1;});
    });
  } catch (error) {
    const message = error instanceof Error && /^PREVIEW_[A-Z0-9_]+$/.test(error.message) ? error.message : 'PREVIEW_START_FAILED';
    console.error(JSON.stringify({ status:'SHANGHAI_PREVIEW_NOT_STARTED', code:message })); process.exitCode=1;
  }
}
