import { lstatSync } from 'node:fs';
import { resolve } from 'node:path';
import { assertCurrentWriterInventoryReview, withWriterInventoryReview } from './writer-inventory.mjs';
import type { WriterInventoryReview } from './writer-inventory.mjs';
import { assertSqliteStorageFenceCurrent, withSqliteStorageFenceRead } from './sqlite-storage-fence.mjs';
import { assertFileStorageFenceCurrent, withFileStorageFenceRead } from './file-storage-fence.mjs';
import { assertManagedExternalProgramProofCurrent, withManagedExternalProgramProofRead } from './managed-external-program.mjs';
export interface ExternalWriterResourceAssessment {
    readonly path: string;
    readonly sqlWritesBlocked: boolean;
    readonly fileWritesBlocked: boolean;
    readonly codes: readonly string[];
    readonly nextActions: readonly string[];
}
export interface ExternalWriterParticipantAssessment {
    readonly participantId: string;
    readonly protocol: string;
    readonly blocked: boolean;
    readonly sqlWritesBlocked: boolean;
    readonly processStopped: boolean;
    readonly takeoverSafe: boolean;
    readonly captureOnly: boolean;
    readonly codes: readonly string[];
    readonly nextActions: readonly string[];
    readonly resources: readonly ExternalWriterResourceAssessment[];
}
/** A diagnostic for explicitly registered resources. The v1 scope label stays
 * compatible; per-resource flags distinguish SQL/file capture from a genuinely
 * stopped owned Job tree. It never discovers arbitrary external processes. */
export interface ExternalWriterStopAssessment {
    readonly schema: 'kdl.external-writer-stop-assessment.v1';
    readonly scope: 'enumerated-external-sqlite-files';
    readonly operationId: string;
    readonly epoch: number;
    readonly revision: number;
    readonly rosterSha256: string;
    readonly blocked: boolean;
    readonly sqlWritesBlocked: boolean;
    readonly processStopped: boolean;
    readonly takeoverSafe: boolean;
    readonly captureOnly: boolean;
    readonly arbitraryFileWritesBlocked: false;
    readonly wholeSystemConsistency: false;
    readonly participants: readonly ExternalWriterParticipantAssessment[];
}
const key = (path: string): string => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const unique = (values: readonly string[]): readonly string[] => Object.freeze([...new Set(values)]);
function fail(code: string, assessment?: ExternalWriterStopAssessment): never {
    throw Object.assign(Error(code), { code, ...(assessment ? { assessment } : {}) });
}
function resourceAssessment(path: string, covered: ReadonlySet<string>, files: ReadonlySet<string>,
    managed: ReadonlySet<string>): ExternalWriterResourceAssessment {
    // Only the real lease can establish SQL exclusion, including a database whose
    // filename does not end in .sqlite. File hashes / suffixes do not grant it.
    if (covered.has(key(path)) || files.has(key(path)) || managed.has(key(path)))
        return Object.freeze({
            path, sqlWritesBlocked: covered.has(key(path)), fileWritesBlocked: files.has(key(path)), codes: Object.freeze([]),
                nextActions: Object.freeze([])
        });
    let code: string, next: string;
    try {
        const stat = lstatSync(path);
        if (stat.isDirectory()) {
            code = 'EXTERNAL_DIRECTORY_WRITES_UNPROVEN';
            next = '该目录可能继续新增文件；先纳管实际写入者，不能用数据库锁代替目录停写证明。';
        }
        else {
            code = 'EXTERNAL_FILE_WRITES_UNPROVEN';
            next = '若为原SQLite数据库，取得并持续持有该原文件的真实SQL栅栏；其他文件写入须另行核验。';
        }
    }
    catch (error) {
        code = (error as NodeJS.ErrnoException).code === 'ENOENT' ? 'EXTERNAL_RESOURCE_NOT_FOUND' : 'EXTERNAL_RESOURCE_UNREADABLE';
        next = '核对登记的原资源路径及可访问性，不能以缺失文件代替写入者已停止。';
    }
    return Object.freeze({
        path, sqlWritesBlocked: false, fileWritesBlocked: false, codes: Object.freeze([code]), nextActions: Object.freeze([next])
    });
}
/** Requires the live original review; provided SQL evidence must also be live.
 * Serialized reports, absent processes and expired heartbeats are not proofs. */
export function assessExternalWriterStop(options: {
    review: unknown;
    sqliteProof?: unknown;
    fileProof?: unknown;
    programProof?: unknown;
}): ExternalWriterStopAssessment {
    if (!options || typeof options !== 'object' || Array.isArray(options) || !Object.hasOwn(options, 'review')
        || Object.keys(options).some(name => !['review', 'sqliteProof', 'fileProof', 'programProof'].includes(name)))
        fail('EXTERNAL_WRITER_ARGUMENT_INVALID');
    const { review, sqliteProof } = options;
    const plan: WriterInventoryReview = assertCurrentWriterInventoryReview(review);
    const covered = new Set((sqliteProof === undefined ? [] : assertSqliteStorageFenceCurrent(sqliteProof)).map(key));
    const files = new Set((options.fileProof === undefined ? [] : assertFileStorageFenceCurrent(options.fileProof)).map(key));
    const programs = options.programProof === undefined ? [] : assertManagedExternalProgramProofCurrent(options.programProof, review);
    const participants = plan.participants.filter(entry => entry.kind === 'external-process').map(entry => {
        const codes: string[] = [], nextActions: string[] = [];
        const program = programs.find(value => value.participantId === entry.id), managed = new Set(program?.resourcePaths.map(key) ?? []);
        const allFilesCovered = Boolean(entry.resourcePaths?.length && entry.resourcePaths.every(path => files.has(key(path))
            || covered.has(key(path))) && entry.resourcePaths.some(path => files.has(key(path))));
        if (entry.protocol !== 'sqlite-only' && !program && !allFilesCovered) {
            codes.push(entry.protocol === 'unmanaged' ? 'EXTERNAL_WRITER_UNMANAGED' : 'EXTERNAL_WRITER_OWNER_PROOF_REQUIRED');
            nextActions.push('核对实际程序及原写入负责人；登记协议名或进程已退出的描述不能授予停写权限。');
        }
        if (!entry.resourcePaths?.length) {
            codes.push('EXTERNAL_WRITER_RESOURCES_UNENUMERATED');
            nextActions.push('补齐该程序可能写入的原资源清单，保留原参与者身份，不能用空清单绕过核验。');
        }
        const resources = Object.freeze((entry.resourcePaths ?? []).map(path => resourceAssessment(path, covered, files, managed)));
        for (const resource of resources) {
            codes.push(...resource.codes);
            nextActions.push(...resource.nextActions);
        }
        return Object.freeze({
            participantId: entry.id, protocol: entry.protocol, blocked: codes.length > 0,
            sqlWritesBlocked: resources.length > 0 && resources.every(resource => resource.sqlWritesBlocked),
                processStopped: Boolean(program), takeoverSafe: Boolean(program) && codes.length === 0, captureOnly: !program,
            codes: unique(codes), nextActions: unique(nextActions), resources
        });
    });
    return Object.freeze({
        schema: 'kdl.external-writer-stop-assessment.v1', scope: 'enumerated-external-sqlite-files',
        operationId: plan.operationId, epoch: plan.epoch, revision: plan.revision, rosterSha256: plan.rosterSha256,
        blocked: participants.some(entry => entry.blocked), sqlWritesBlocked: participants.length > 0
            && participants.every(entry => entry.sqlWritesBlocked),
        processStopped: participants.length > 0 && participants.every(entry => entry.processStopped), takeoverSafe: participants.length > 0
            && participants.every(entry => entry.takeoverSafe), captureOnly: participants.some(entry => entry.captureOnly),
            arbitraryFileWritesBlocked: false, wholeSystemConsistency: false, participants: Object.freeze(participants)
    });
}
/** Execute while every enumerated resource has its actual SQL/file fence or
 * original managed-owner capability. All corresponding reads span async work.
 * Capture fences alone never authorize a production takeover. */
export async function withVerifiedExternalWriterStop<T>(options: {
    review: unknown;
    sqliteProof?: unknown;
    fileProof?: unknown;
    programProof?: unknown;
    work: (assessment: ExternalWriterStopAssessment) => Promise<T>;
}): Promise<T> {
    if (!options || typeof options !== 'object' || Array.isArray(options) || !Object.hasOwn(options, 'review')
        || Object.keys(options).some(name => !['review', 'sqliteProof', 'fileProof', 'programProof', 'work'].includes(name)))
        fail('EXTERNAL_WRITER_ARGUMENT_INVALID');
    const { review, sqliteProof, work } = options;
    if (typeof work !== 'function')
        fail('EXTERNAL_WRITER_WORK_INVALID');
    return withWriterInventoryReview(review, async () => {
        const run = async (): Promise<T> => {
            const initial = assessExternalWriterStop({ review, sqliteProof, fileProof: options.fileProof,
                programProof: options.programProof });
            if (initial.blocked)
                fail('EXTERNAL_WRITERS_UNRESOLVED', initial);
            const result = await work(initial);
            const final = assessExternalWriterStop({ review, sqliteProof, fileProof: options.fileProof,
                programProof: options.programProof });
            if (final.blocked)
                fail('EXTERNAL_WRITERS_UNRESOLVED', final);
            return result;
        };
        const sql = () => sqliteProof === undefined ? run() : withSqliteStorageFenceRead(sqliteProof, run);
        const file = () => options.fileProof === undefined ? sql() : withFileStorageFenceRead(options.fileProof, sql);
        return options.programProof === undefined ? file() : withManagedExternalProgramProofRead(options.programProof, review, file);
    });
}
