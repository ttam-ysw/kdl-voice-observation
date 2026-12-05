import https from 'node:https';
import { readFile, writeFile, rename, lstat } from 'node:fs/promises';
import { resolve, dirname, relative, isAbsolute, sep, parse } from 'node:path';
import { tmpdir } from 'node:os';
import { randomUUID, randomBytes, createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
export const studentNames30 = ['林沐辰', '陈若溪', '周知远', '王书禾', '赵星澄', '徐嘉言', '沈可昕', '何明轩', '顾思齐', '苏予安', '杨清越', '唐芷晴', '刘星宇', '许乐言', '程雨桐', '宋泽宁', '郑可遥', '吴一诺', '黄景行', '蒋书瑶', '高思源', '罗晨曦', '杜梓萱', '叶知夏', '梁昱辰', '蔡允禾', '邵嘉木', '秦语宁', '韩子墨', '方乐晗'];
const record = (value) => !!value && typeof value === 'object' && !Array.isArray(value);
function need(value, code) { if (!value)
    throw Error(code); }
const inside = (base, path) => { const name = relative(resolve(base), resolve(path)); return !!name && name !== '..' && !name.startsWith('..' + sep) && !isAbsolute(name); };
const canonical = (value) => JSON.stringify(value, (_key, item) => record(item) ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item);
const fingerprint = (value) => createHash('sha256').update(canonical(value)).digest('hex');
async function noLinks(path, missing = false) { const target = resolve(path), root = parse(target).root; let current = root; for (const part of relative(root, target).split(sep)) {
    if (!part)
        continue;
    current = resolve(current, part);
    try {
        need(!(await lstat(current)).isSymbolicLink(), 'DEMO30_PATH_LINK_REJECTED');
    }
    catch (error) {
        if (missing && current === target && error.code === 'ENOENT')
            return;
        throw error;
    }
} }
async function json(path) { await noLinks(path); const info = await lstat(path); need(info.isFile() && info.nlink === 1 && info.size <= 1024 * 1024 && (process.platform === 'win32' || (info.mode & 0o077) === 0), 'DEMO30_PRIVATE_FILE_REQUIRED'); return JSON.parse(await readFile(path, 'utf8')); }
async function save(path, value) { await noLinks(path, true); const temporary = path + '.' + randomBytes(8).toString('hex') + '.tmp'; await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 }); await rename(temporary, path); }
function configuration(value) {
    const required = ['schema', 'origin', 'expectedAdminId', 'credentialsPath', 'journalPath'];
    need(record(value) && required.every(key => Object.hasOwn(value, key)) && Object.keys(value).every(key => [...required, 'localTest', 'caPath'].includes(key)) && value.schema === 'kdl.tgmd.demo30.config.v1' && value.expectedAdminId === 'shanghai-preview-admin' && typeof value.origin === 'string', 'DEMO30_CONFIG_INVALID');
    const url = new URL(value.origin);
    need(url.protocol === 'https:' && url.origin === value.origin && !url.username && !url.password && (value.origin === 'https://preview.kdl-observe.cn' || value.localTest === true && ['127.0.0.1', 'localhost'].includes(url.hostname)), 'DEMO30_PREVIEW_ORIGIN_REQUIRED');
    need(value.localTest === undefined || value.localTest === true, 'DEMO30_CONFIG_INVALID');
    for (const key of ['credentialsPath', 'journalPath'])
        need(typeof value[key] === 'string' && isAbsolute(value[key]) && !/[\0\r\n]/.test(value[key]), 'DEMO30_PRIVATE_PATH_REQUIRED');
    need(value.caPath === undefined || value.localTest === true && typeof value.caPath === 'string' && isAbsolute(value.caPath), 'DEMO30_LOCAL_CA_ONLY');
    need(inside(tmpdir(), value.journalPath) || process.platform === 'linux' && inside('/var/lib/kdl-preview', value.journalPath), 'DEMO30_PRIVATE_JOURNAL_ROOT_REQUIRED');
    need(value.credentialsPath !== value.journalPath, 'DEMO30_PRIVATE_PATH_COLLISION');
    return value;
}
export async function createTgmdDemo30(configPath) {
    const config = configuration(await json(resolve(configPath))), secret = await json(config.credentialsPath);
    need(record(secret) && (!secret.origin || secret.origin === config.origin), 'DEMO30_CREDENTIALS_INVALID');
    const account = record(secret.accounts) && record(secret.accounts.admin) ? secret.accounts.admin : record(secret.passwords) ? { username: 'preview-admin', password: secret.passwords.admin } : null;
    need(record(account) && account.username === 'preview-admin' && typeof account.password === 'string' && account.password.length >= 8, 'DEMO30_CREDENTIALS_INVALID');
    if (config.caPath)
        await noLinks(config.caPath);
    const ca = config.caPath ? await readFile(config.caPath) : undefined;
    let cookie = '', csrf = '';
    const request = (path, body) => new Promise((done, reject) => {
        const bytes = body === undefined ? undefined : Buffer.from(JSON.stringify(body));
        const req = https.request(config.origin + path, { method: bytes ? 'POST' : 'GET', agent: false, ...(ca ? { ca } : {}), headers: { origin: config.origin, 'sec-fetch-site': 'same-origin', 'x-kdl-request': '1', ...(cookie ? { cookie } : {}), ...(csrf ? { 'x-csrf-token': csrf } : {}), ...(bytes ? { 'content-type': 'application/json', 'content-length': bytes.length } : {}) } }, res => {
            const chunks = [];
            let size = 0;
            res.on('data', (chunk) => { size += chunk.length; if (size > 8 * 1024 * 1024)
                res.destroy(Error('DEMO30_RESPONSE_LIMIT'));
            else
                chunks.push(chunk); });
            res.on('error', () => reject(Error('DEMO30_TRANSPORT_UNKNOWN')));
            res.on('end', () => { try {
                done({ status: res.statusCode ?? 0, body: JSON.parse(Buffer.concat(chunks).toString('utf8')), cookie: res.headers['set-cookie']?.[0]?.split(';')[0] });
            }
            catch {
                reject(Error('DEMO30_RESPONSE_INVALID'));
            } });
        });
        req.on('error', () => reject(Error('DEMO30_TRANSPORT_UNKNOWN')));
        req.setTimeout(15000, () => req.destroy());
        req.end(bytes);
    });
    const login = await request('/api/auth/login', { username: account.username, password: account.password });
    need(login.status === 200 && login.cookie, 'DEMO30_LOGIN_FAILED');
    cookie = login.cookie;
    const session = await request('/api/online/session');
    need(session.status === 200 && record(session.body) && record(session.body.member) && session.body.member.id === config.expectedAdminId && session.body.member.role === 'admin' && typeof session.body.csrfToken === 'string', 'DEMO30_ADMIN_IDENTITY_MISMATCH');
    csrf = session.body.csrfToken;
    const get = async (path) => { const result = await request(path); need(result.status === 200 && record(result.body), 'DEMO30_READ_FAILED'); return result.body; };
    await noLinks(dirname(config.journalPath));
    need(process.platform === 'win32' || ((await lstat(dirname(config.journalPath))).mode & 0o077) === 0, 'DEMO30_PRIVATE_JOURNAL_PERMISSIONS_INVALID');
    let journal;
    try {
        const value = await json(config.journalPath);
        need(record(value) && value.schema === 'kdl.tgmd.demo30.journal.v1' && value.origin === config.origin && value.adminId === config.expectedAdminId && record(value.commands) && record(value.commands.roster) && record(value.commands.assessment) && Array.isArray(value.studentIds) && value.studentIds.length === 30, 'DEMO30_JOURNAL_BINDING_MISMATCH');
        journal = value;
        for (const command of Object.values(journal.commands))
            need(command.signature === fingerprint(command.input), 'DEMO30_JOURNAL_PAYLOAD_MISMATCH');
    }
    catch (error) {
        if (error.code !== 'ENOENT')
            throw error;
        const workspace = await get('/api/tgmd/workspace');
        need(!workspace.rosters.some(roster => !roster.archived && roster.schoolName === '虚构测试学校' && roster.className === 'TGMD演示班（30人）'), 'DEMO30_ROSTER_ALREADY_EXISTS_KEEP_ORIGINAL_JOURNAL');
        const createdAt = new Date().toISOString(), rosterId = 'tgmd-roster-' + randomUUID(), assessmentId = 'tgmd-assessment-' + randomUUID(), studentIds = studentNames30.map(() => 'tgmd-student-' + randomUUID());
        const rosterInput = { operationId: 'demo30-roster-' + randomUUID(), expectedRevision: workspace.revision, command: 'saveRoster', payload: { roster: { id: rosterId, ownerId: config.expectedAdminId, version: 0, schoolName: '虚构测试学校', className: 'TGMD演示班（30人）', archived: false,
                    students: studentNames30.map((name, index) => ({ id: studentIds[index], name, number: String(index + 1).padStart(3, '0'), sex: 'unknown', birthDate: '' })) } } };
        const assessmentInput = { operationId: 'demo30-assessment-' + randomUUID(), command: 'createAssessment', payload: { assessmentId, rosterId, studentIds, name: '演示TGMD测评 · 30人', date: createdAt.slice(0, 10) } };
        journal = { schema: 'kdl.tgmd.demo30.journal.v1', origin: config.origin, adminId: config.expectedAdminId, createdAt, rosterId, assessmentId, studentIds,
            commands: { roster: { path: '/api/tgmd/commands', input: rosterInput, signature: fingerprint(rosterInput), dispatched: false, confirmed: false }, assessment: { path: '/api/tgmd/collaboration/commands', input: assessmentInput, signature: fingerprint(assessmentInput), dispatched: false, confirmed: false } }, completed: false };
        await save(config.journalPath, journal);
    }
    for (const [name, command] of Object.entries(journal.commands)) {
        need(command.path === (name === 'roster' ? '/api/tgmd/commands' : '/api/tgmd/collaboration/commands'), 'DEMO30_COMMAND_PATH_MISMATCH');
        if (command.confirmed)
            continue;
        if (command.dispatched) {
            const checked = await request(command.path + '/reconcile', command.input);
            need(checked.status === 200 && record(checked.body) && checked.body.status === 'confirmed', 'DEMO30_ORIGINAL_REQUEST_STILL_UNKNOWN');
            command.confirmed = true;
            await save(config.journalPath, journal);
            continue;
        }
        command.dispatched = true;
        await save(config.journalPath, journal);
        const result = await request(command.path, command.input);
        need(result.status === 200 && record(result.body) && result.body.ok === true, 'DEMO30_COMMAND_NOT_CONFIRMED');
        command.confirmed = true;
        await save(config.journalPath, journal);
    }
    const roster = (await get('/api/tgmd/workspace')).rosters.find(item => item.id === journal.rosterId);
    const assessment = (await get('/api/tgmd/collaboration')).assessments.find(item => item.id === journal.assessmentId);
    need(roster && roster.students.length === 30 && assessment && assessment.students.length === 30 && assessment.members.length === 1 && assessment.members[0].id === config.expectedAdminId && assessment.members[0].role === 'organizer'
        && journal.studentIds.every((id, index) => roster.students[index]?.id === id && assessment.students[index]?.id === id && assessment.students[index]?.name === studentNames30[index]), 'DEMO30_FINAL_IDENTITY_MISMATCH');
    journal.completed = true;
    await save(config.journalPath, journal);
    return { schema: 'kdl.tgmd.demo30.result.v1', origin: config.origin, rosterId: journal.rosterId, assessmentId: journal.assessmentId, studentCount: 30, onlyAdminOrganizer: true, invitesSent: 0, originalAccountsChanged: false, classroomObservationChanged: false, oldRostersAndAssessmentsChanged: false };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    try {
        const args = process.argv.slice(2);
        need(args.length === 1 && args[0].startsWith('--config=') && args[0].length > 9, 'DEMO30_ARGUMENT_INVALID');
        console.log(JSON.stringify({ status: 'TGMD_DEMO30_CREATED', result: await createTgmdDemo30(args[0].slice(9)) }));
    }
    catch (error) {
        console.error(JSON.stringify({ status: 'TGMD_DEMO30_NOT_COMPLETED', code: error instanceof Error && /^DEMO30_[A-Z0-9_]+$/.test(error.message) ? error.message : 'DEMO30_FAILED' }));
        process.exitCode = 1;
    }
}
