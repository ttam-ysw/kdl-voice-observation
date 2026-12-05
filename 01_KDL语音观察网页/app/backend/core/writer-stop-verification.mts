import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { assertCurrentWriterInventoryReview, readWriterInventoryStatus, withWriterInventoryReview,
    withReadOnlyControlDatabase } from './writer-inventory.mjs';
import type { WriterInventoryParticipant, WriterInventoryReview } from './writer-inventory.mjs';
import { withFrozenRead } from './writer-maintenance.mjs';
import type { MaintenanceInventory, FrozenReadLease } from './writer-maintenance.mjs';
import { withSqliteStorageFenceRead, assertSqliteStorageFenceCurrent } from './sqlite-storage-fence.mjs';
import { assessExternalWriterStop } from './external-writer-verification.mjs';
import { assertFileStorageFenceCurrent, withFileStorageFenceRead } from './file-storage-fence.mjs';
import { assertManagedExternalProgramProofCurrent, withManagedExternalProgramProofRead } from './managed-external-program.mjs';
import { assertBrowserStopProofCurrent, withBrowserStopProofRead } from './browser-stop-verification.mjs';
export interface StopParticipantAssessment {
    participantId: string;
    kind: string;
    protocol: string;
    state: 'blocked' | 'managed-instance-settled' | 'sql-writes-blocked' | 'file-writes-blocked' | 'managed-program-tree-stopped' | 'browser-held';
    takeoverSafe: boolean;
    codes: string[];
    nextActions: string[];
    resources?: {
        path: string;
        resourceIndex: number;
        sqlWritesBlocked: boolean;
        codes: readonly string[];
    }[];
}
export interface StopBackendStatus {
    phase: string;
    epoch: number;
    operationId: string;
    participants: {
        id: string;
        kind: string;
        status: string;
    }[];
}
export interface CollectionStopAssessment {
    schema: 'kdl.collection.stop-verification.v1';
    status: 'STOP_VERIFICATION_BLOCKED' | 'ENUMERATED_STOP_VERIFIED';
    scope: 'enumerated-inventory-only';
    operationId?: string;
    epoch?: number;
    revision: number;
    rosterSha256?: string;
    backend: StopBackendStatus;
    participants: StopParticipantAssessment[];
    codes: string[];
    nextActions: string[];
    liveProofHeld: boolean;
    inspectionOnly: boolean;
    wholeSystemConsistency: false;
    remoteContinuingQuiescence: false;
    productionSelected: false;
    automaticRetry: false;
}
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
function fail(code: string, report?: CollectionStopAssessment): never {
    throw Object.assign(Error(code), { code, ...(report ? { report } : {}) });
}
function safePath(path: string): string {
    if (typeof path !== 'string' || !isAbsolute(path) || path.includes('\0'))
        fail('STOP_BINDING_INVALID');
    let current = resolve(path);
    for (;;) {
        try {
            const info = lstatSync(current);
            if (info.isSymbolicLink() || info.isFile() && info.nlink !== 1 || key(realpathSync(current)) !== key(current))
                fail('STOP_PATH_INVALID');
        }
        catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
                throw error;
        }
        const parent = dirname(current);
        if (parent === current)
            break;
        current = parent;
    }
    return resolve(path);
}
function checkBinding(inventory: MaintenanceInventory, dataNamespace: string, origin: string, review?: WriterInventoryReview): void {
    if (!inventory || Array.isArray(inventory) || Object.keys(inventory).some(k => !['stateDirectory', 'budgetPath', 'authorizationPath',
        'activationPath', 'ackDatabasePath'].includes(k)) || !dataNamespace || typeof origin !== 'string')
        fail('STOP_BINDING_INVALID');
    safePath(inventory.stateDirectory);
    for (const value of Object.values(inventory))
        if (value !== undefined)
            safePath(value);
    if (review && (key(review.stateDirectory) !== key(inventory.stateDirectory) || review.dataNamespace !== dataNamespace
        || review.origin !== origin))
        fail('STOP_REVIEW_BINDING_MISMATCH');
}
function inventoryBinding(value: MaintenanceInventory): string {
    return JSON.stringify(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, key(v as string)]).sort());
}
/** Never initialize the protocol while inspecting. Even an absent directory stays absent. */
export function readCollectionStopBackend(options: {
    inventory: MaintenanceInventory;
    dataNamespace: string;
    origin: string;
}): StopBackendStatus {
    if (!options || Array.isArray(options) || Object.keys(options).some(k => !['inventory', 'dataNamespace', 'origin'].includes(k)))
        fail('STOP_ARGUMENT_INVALID');
    checkBinding(options.inventory, options.dataNamespace, options.origin);
    const file = safePath(resolve(options.inventory.stateDirectory, '.collection-write-control.sqlite'));
    try {
        if (!lstatSync(file).isFile())
            fail('STOP_PATH_INVALID');
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'ENOENT')
            return { phase: 'uninitialized', epoch: 0, operationId: '', participants: [] };
        throw error;
    }
    return withReadOnlyControlDatabase(file, db => {
        const row = db.prepare('SELECT phase,epoch,operation,binding FROM maintenance WHERE singleton=1').get();
        if (!row || typeof row.binding !== 'string')
            fail('STOP_STATE_INVALID');
        const binding = JSON.parse(row.binding) as {
            inventory: MaintenanceInventory;
            dataNamespace: string;
            origin: string;
        };
        if (!binding || binding.dataNamespace !== options.dataNamespace || binding.origin !== options.origin
            || inventoryBinding(binding.inventory) !== inventoryBinding(options.inventory))
            fail('STOP_RUNTIME_BINDING_MISMATCH');
        const participants = db.prepare('SELECT id,kind,status FROM participants ORDER BY id').all().map(value => {
            if (typeof value.id !== 'string' || typeof value.kind !== 'string' || !['active', 'stopped'].includes(String(value.status)))
                fail('STOP_STATE_INVALID');
            return { id: value.id, kind: value.kind, status: String(value.status) };
        });
        if (!['running', 'draining', 'frozen', 'handoff'].includes(String(row.phase)) || !Number.isSafeInteger(row.epoch))
            fail('STOP_STATE_INVALID');
        return {
            phase: String(row.phase), epoch: Number(row.epoch), operationId: String(row.operation), participants
        };
    });
}
function blockedRow(participant: WriterInventoryParticipant): StopParticipantAssessment {
    const browser = ['legacy-client', 'offline-device', 'managed-browser'].includes(participant.kind);
    const codes = participant.protocol === 'unmanaged' ? ['UNMANAGED_WRITER_REQUIRES_ORIGINAL_OWNER']
        : browser ? [
            participant.kind === 'offline-device' ? 'OFFLINE_DEVICE_REQUIRES_RETURN_AND_LOCAL_CHECK' : 'BROWSER_LOCAL_LOCK_AND_AUTHENTICATED_BINDING_REQUIRED'
        ]
            : ['ORIGINAL_RUNTIME_INSTANCE_PROOF_REQUIRED'];
    return {
        participantId: participant.id, kind: participant.kind, protocol: participant.protocol, state: 'blocked', takeoverSafe: false, codes,
        nextActions: browser ? [
            'KEEP_DEVICE_AND_ORIGINAL_DATA', 'OPEN_ORIGINAL_ORIGIN_MAINTENANCE_VIEW', 'VERIFY_ORIGINAL_OPERATIONS_WITHOUT_RESUBMISSION',
                'DO_NOT_TREAT_IMPORTED_JSON_AS_LIVE_PROOF'
        ]
            : ['RECONCILE_ORIGINAL_INSTANCE_AND_OPERATIONS', 'DO_NOT_CLEAR_BY_PID_OR_TIMEOUT']
    };
}
function reportBase(participants: readonly WriterInventoryParticipant[], backend: StopBackendStatus, revision: number,
    review?: WriterInventoryReview): CollectionStopAssessment {
    return {
        schema: 'kdl.collection.stop-verification.v1', status: 'STOP_VERIFICATION_BLOCKED', scope: 'enumerated-inventory-only', revision,
        ...(review ? { operationId: review.operationId, epoch: review.epoch, rosterSha256: review.rosterSha256 } : {}),
        backend, participants: participants.map(blockedRow), codes: ['LIVE_STOP_PROOF_REQUIRED'],
            nextActions: ['VERIFY_EXISTING_OWNERS_WITH_ORIGINAL_OPERATION_ID'],
        liveProofHeld: false, inspectionOnly: true, wholeSystemConsistency: false, remoteContinuingQuiescence: false,
            productionSelected: false, automaticRetry: false
    };
}
export function inspectCollectionStop(options: {
    registry: Parameters<typeof readWriterInventoryStatus>[0];
    inventory: MaintenanceInventory;
    dataNamespace: string;
    origin: string;
    operationId?: string;
}): CollectionStopAssessment {
    if (!options || Array.isArray(options) || Object.keys(options).some(k => !['registry', 'inventory', 'dataNamespace', 'origin',
        'operationId'].includes(k)))
        fail('STOP_ARGUMENT_INVALID');
    if (key(options.registry.stateDirectory) !== key(options.inventory.stateDirectory) || options.registry.origin !== options.origin
        || options.registry.dataNamespace !== options.dataNamespace)
        fail('STOP_REVIEW_BINDING_MISMATCH');
    const saved = readWriterInventoryStatus(options.registry, options.operationId);
    const backend = readCollectionStopBackend({ inventory: options.inventory, dataNamespace: options.dataNamespace,
        origin: options.origin });
    const result = reportBase(saved.participants, backend, saved.revision, saved.currentReview);
    if (backend.phase === 'uninitialized')
        result.codes.push('MAINTENANCE_NOT_INITIALIZED');
    if (backend.participants.some(value => value.status !== 'stopped'))
        result.codes.push('ORIGINAL_RUNTIME_INSTANCES_UNRESOLVED');
    return result;
}
interface AssessmentOptions {
    review: unknown;
    inventory: MaintenanceInventory;
    backendProof?: unknown;
    sqliteProof?: unknown;
    fileProof?: unknown;
    programProof?: unknown;
    browserProof?: unknown;
}
/** Assess real capabilities, never flags read from a caller's JSON or saved report. */
export async function assessCollectionStop(options: AssessmentOptions): Promise<CollectionStopAssessment> {
    if (!options || Object.keys(options).some(k => !['review', 'inventory', 'backendProof', 'sqliteProof', 'fileProof', 'programProof',
        'browserProof'].includes(k)))
        fail('STOP_ARGUMENT_INVALID');
    const review = assertCurrentWriterInventoryReview(options.review);
    checkBinding(options.inventory, review.dataNamespace, review.origin, review);
    const backend = readCollectionStopBackend({ inventory: options.inventory, dataNamespace: review.dataNamespace, origin: review.origin });
    const result = reportBase(review.participants, backend, review.revision, review);
    const external = await assessExternalWriterStop({
        review, sqliteProof: options.sqliteProof, fileProof: options.fileProof, programProof: options.programProof
    });
    for (const entry of external.participants) {
        const row = result.participants.find(value => value.participantId === entry.participantId)!;
        row.codes = [...entry.codes];
        row.nextActions = [...entry.nextActions];
        row.resources = entry.resources.map((value, index) => ({
            path: value.path, resourceIndex: index, sqlWritesBlocked: value.sqlWritesBlocked, codes: value.codes
        }));
        row.takeoverSafe = entry.takeoverSafe;
        if (!entry.blocked)
            row.state = entry.takeoverSafe ? 'managed-program-tree-stopped' : entry.sqlWritesBlocked ? 'sql-writes-blocked' : 'file-writes-blocked';
    }
    if (options.browserProof !== undefined) {
        for (const participant of assertBrowserStopProofCurrent(options.browserProof, review)) {
            const row = result.participants.find(value => value.participantId === participant.participantId);
            if (!row || !['legacy-client', 'offline-device', 'managed-browser'].includes(row.kind))
                fail('STOP_REVIEW_BINDING_MISMATCH');
            row.state = 'browser-held';
            row.takeoverSafe = true;
            row.codes = [];
            row.nextActions = [];
        }
    }
    let lease: FrozenReadLease | undefined;
    if (options.backendProof !== undefined)
        await withFrozenRead(options.backendProof, async (value) => {
            if (value.operationId !== review.operationId || value.origin !== review.origin || value.dataNamespace !== review.dataNamespace
                || inventoryBinding(value.inventory) !== inventoryBinding(options.inventory))
                fail('STOP_REVIEW_BINDING_MISMATCH');
            lease = value;
        });
    if (lease) {
        for (const participant of review.participants.filter(value => value.kind === 'managed-runtime')) {
            const row = result.participants.find(value => value.participantId === participant.id)!;
            const original = backend.participants.find(value => value.id === participant.id);
            // Namespace coincidence is insufficient: the persistent row must identify
            // an actual participant that joined and settled through the original gate.
            if (!original || original.status !== 'stopped')
                continue;
            const outside = (participant.resourcePaths ?? []).some(path => {
                const part = relative(key(options.inventory.stateDirectory), key(path));
                return isAbsolute(part) || part === '..' || part.startsWith('..' + sep);
            });
            if (outside) {
                row.codes = ['RUNTIME_RESOURCE_OUTSIDE_MANAGED_NAMESPACE'];
                continue;
            }
            row.state = 'managed-instance-settled';
            row.takeoverSafe = true;
            row.codes = [];
            row.nextActions = [];
        }
        result.liveProofHeld = true;
        result.inspectionOnly = false;
    }
    result.codes = [];
    if (!lease)
        result.codes.push('BACKEND_LIVE_STOP_PROOF_REQUIRED');
    if (!result.participants.length)
        result.codes.push('WRITER_INVENTORY_EMPTY');
    if (result.participants.some(value => value.state === 'blocked'))
        result.codes.push('ENUMERATED_WRITERS_UNRESOLVED');
    if (backend.participants.some(value => value.status !== 'stopped'))
        result.codes.push('ORIGINAL_RUNTIME_INSTANCES_UNRESOLVED');
    if (!result.codes.length) {
        result.status = 'ENUMERATED_STOP_VERIFIED';
        result.nextActions = ['KEEP_ORIGINAL_LIVE_LOCKS_FOR_PROTECTED_ACTION'];
    }
    else
        result.nextActions = [
            'RECONCILE_EACH_LISTED_BLOCKER', 'KEEP_ORIGINAL_IDS_AND_UNKNOWN_RESULTS', 'DO_NOT_AUTOMATICALLY_RETRY_OR_REOPEN'
        ];
    assertCurrentWriterInventoryReview(review);
    // The enclosing protected action may already own a registered reader while
    // its SQL owner is closing. Validate that original lease without registering
    // a new reader, so existing work can finish under the still-held reservation.
    if (options.sqliteProof !== undefined)
        assertSqliteStorageFenceCurrent(options.sqliteProof);
    if (options.fileProof !== undefined)
        assertFileStorageFenceCurrent(options.fileProof);
    if (options.programProof !== undefined)
        assertManagedExternalProgramProofCurrent(options.programProof, review);
    if (options.browserProof !== undefined)
        assertBrowserStopProofCurrent(options.browserProof, review);
    if (options.backendProof !== undefined)
        await withFrozenRead(options.backendProof, async () => {
        });
    return result;
}
/** Only an explicit finite inventory can pass. A returned report is descriptive:
 * protected work must run here while all original capabilities remain held. */
export async function withVerifiedCollectionStop<T>(options: AssessmentOptions & {
    work: (report: CollectionStopAssessment) => Promise<T>;
}): Promise<T> {
    if (!options || Object.keys(options).some(k => ![
        'review', 'inventory', 'backendProof', 'sqliteProof', 'fileProof', 'programProof', 'browserProof', 'work'
    ].includes(k)) || typeof options.work !== 'function')
        fail('STOP_ARGUMENT_INVALID');
    const { work, ...assessment } = options;
    return withWriterInventoryReview(options.review, async (review) => {
        if (options.backendProof === undefined)
            fail('STOP_VERIFICATION_BLOCKED', await assessCollectionStop(assessment));
        return withFrozenRead(options.backendProof, async () => {
            const run = async () => {
                const before = await assessCollectionStop(assessment);
                if (before.status !== 'ENUMERATED_STOP_VERIFIED')
                    fail('STOP_VERIFICATION_BLOCKED', before);
                const value = await work(before);
                const after = await assessCollectionStop(assessment);
                if (after.status !== 'ENUMERATED_STOP_VERIFIED')
                    fail('STOP_VERIFICATION_BLOCKED', after);
                return value;
            };
            const sql = () => options.sqliteProof === undefined ? run() : withSqliteStorageFenceRead(options.sqliteProof, run);
            const file = () => options.fileProof === undefined ? sql() : withFileStorageFenceRead(options.fileProof, sql);
            const program = () => options.programProof === undefined ? file() : withManagedExternalProgramProofRead(options.programProof,
                options.review, file);
            return options.browserProof === undefined ? program() : withBrowserStopProofRead(options.browserProof, review, program);
        });
    });
}
