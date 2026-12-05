import { createServer } from 'node:net';
import type { Socket } from 'node:net';
import { DatabaseSync } from 'node:sqlite';
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, realpathSync, readFileSync } from 'node:fs';
import { mkdir, writeFile, lstat } from 'node:fs/promises';
import { dirname, isAbsolute, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertCurrentWriterInventoryReview, withWriterInventoryReview } from './writer-inventory.mjs';
import type { WriterInventoryReview } from './writer-inventory.mjs';
import { joinCollectionWriters, assertCollectionAdmission } from './writer-maintenance.mjs';
import { startNativeControlHelper } from './native-control-helper.mjs';
import type { NativeControlHelper } from './native-control-helper.mjs';
export interface ManagedExternalProgramDefinition {
    participantId: string;
    entryPath: string;
    expectedEntrySha256: string;
    payload?: unknown;
}
export interface ManagedProgramResourceIdentity {
    readonly path: string;
    readonly dev: number;
    readonly ino: number;
    readonly kind: 'file' | 'directory';
}
export interface ManagedProgramStoppedParticipant {
    readonly participantId: string;
    readonly resourcePaths: readonly string[];
    readonly resourceIdentities: readonly ManagedProgramResourceIdentity[];
    readonly takeoverSafe: true;
    readonly processStopped: true;
    readonly launcherAdmissionClosed: true;
    readonly scope: 'original-windows-job-members';
}
export interface ManagedExternalProgramManager {
    launch(participantId: string): Promise<{
        participantId: string;
        processId: number;
    }>;
    inspect(): Promise<{
        phase: string;
        programs: {
            participantId: string;
            activeProcesses: number;
            exitCode: number;
        }[];
        liveAuthority: false;
    }>;
    freeze(options?: {
        timeoutMs?: number;
    }): Promise<object>;
    close(): Promise<void>;
    /** Explicit fail-closed cancellation of this manager's own jobs only. Never
     * emits a stop proof or marks unresolved original work as safely settled. */
    abandon(): Promise<void>;
}
interface Program {
    definition: ManagedExternalProgramDefinition;
    identities: ManagedProgramResourceIdentity[];
    nonce: string;
    socket?: Socket;
    ready: Promise<void>;
    resolveReady(): void;
    rejectReady(error: Error): void;
    helper?: NativeControlHelper;
    launch?: Promise<{
        participantId: string;
        processId: number;
    }>;
    stopped: boolean;
}
interface ProofOwner {
    review: WriterInventoryReview;
    phase: string;
    readers: number;
    programs: Program[];
    assert(): readonly ManagedProgramStoppedParticipant[];
}
const proofs = new WeakMap<object, ProofOwner>();
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const inside = (root: string, path: string) => {
    const part = relative(key(root), key(path));
    return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
};
function fail(code: string): never {
    throw Object.assign(Error(code), { code });
}
function identity(path: string): ManagedProgramResourceIdentity {
    if (typeof path !== 'string' || !isAbsolute(path))
        fail('MANAGED_PROGRAM_RESOURCE_INVALID');
    let at = resolve(path);
    for (;;) {
        const value = lstatSync(at);
        if (value.isSymbolicLink() || value.isFile() && value.nlink !== 1 || key(realpathSync(at)) !== key(at))
            fail('MANAGED_PROGRAM_RESOURCE_INVALID');
        const parent = dirname(at);
        if (parent === at)
            break;
        at = parent;
    }
    const value = lstatSync(path);
    if (!value.isFile() && !value.isDirectory())
        fail('MANAGED_PROGRAM_RESOURCE_INVALID');
    return Object.freeze({
        path: resolve(path), dev: value.dev, ino: value.ino, kind: value.isDirectory() ? 'directory' : 'file'
    });
}
function sameIdentity(before: ManagedProgramResourceIdentity): void {
    const now = identity(before.path);
    if (before.dev !== now.dev || before.ino !== now.ino || before.kind !== now.kind)
        fail('MANAGED_PROGRAM_RESOURCE_CHANGED');
}
function owner(proof: unknown, review: unknown): ProofOwner {
    const saved = proof && typeof proof === 'object' ? proofs.get(proof) : undefined;
    if (!saved)
        fail('MANAGED_PROGRAM_PROOF_INVALID');
    const current = assertCurrentWriterInventoryReview(review);
    if (current.operationId !== saved.review.operationId || current.epoch !== saved.review.epoch
        || current.revision !== saved.review.revision || current.rosterSha256 !== saved.review.rosterSha256)
        fail('MANAGED_PROGRAM_REVIEW_MISMATCH');
    saved.assert();
    return saved;
}
export function assertManagedExternalProgramProofCurrent(proof: unknown, review: unknown): readonly ManagedProgramStoppedParticipant[] {
    return owner(proof, review).assert();
}
export const assertExternalHandoffProofCurrent = assertManagedExternalProgramProofCurrent;
export async function withManagedExternalProgramProofRead<T>(proof: unknown, review: unknown,
    work: (participants: readonly ManagedProgramStoppedParticipant[]) => Promise<T>): Promise<T> {
    return withWriterInventoryReview(review, async () => {
        const saved = owner(proof, review);
        saved.readers++;
        try {
            for (const program of saved.programs) {
                const status = await program.helper!.inspect();
                if (status.event !== 'status' || status.activeProcesses !== 0 || status.exitCode !== 0)
                    fail('MANAGED_PROGRAM_PROOF_LOST');
            }
            const value = await work(saved.assert());
            saved.assert();
            for (const program of saved.programs) {
                const status = await program.helper!.inspect();
                if (status.event !== 'status' || status.activeProcesses !== 0 || status.exitCode !== 0)
                    fail('MANAGED_PROGRAM_PROOF_LOST');
            }
            return value;
        }
        finally {
            saved.readers--;
        }
    });
}
export const withExternalHandoffProofRead = withManagedExternalProgramProofRead;
/** Only programs actually started by this supervisor can obtain its capability.
 * Kernel jobs include ordinary CreateProcess descendants. This is a trusted
 * adapter boundary, not containment of arbitrary hostile code/services/WMI. */
export async function createManagedExternalProgramManager(options: {
    review: unknown;
    controlDirectory: string;
    programs: readonly ManagedExternalProgramDefinition[];
}): Promise<ManagedExternalProgramManager> {
    if (!options || Object.keys(options).some(name => !['review', 'controlDirectory', 'programs'].includes(name))
        || !Array.isArray(options.programs) || !options.programs.length || options.programs.length > 32 || !isAbsolute(options.controlDirectory))
        fail('MANAGED_PROGRAM_ARGUMENT_INVALID');
    if (process.platform !== 'win32')
        fail('MANAGED_PROGRAM_PLATFORM_UNSUPPORTED');
    const review = assertCurrentWriterInventoryReview(options.review), directory = resolve(options.controlDirectory);
    if (inside(directory, review.stateDirectory) || inside(review.stateDirectory, directory))
        fail('MANAGED_PROGRAM_CONTROL_OVERLAP');
    const ids = new Set<string>(), programs: Program[] = [];
    for (const input of options.programs) {
        if (!input || Object.keys(input).some(name => !['participantId', 'entryPath', 'expectedEntrySha256', 'payload'].includes(name))
            || ids.has(input.participantId) || !isAbsolute(input.entryPath) || !/^[a-f0-9]{64}$/.test(input.expectedEntrySha256))
            fail('MANAGED_PROGRAM_DEFINITION_INVALID');
        const participant = review.participants.find(value => value.id === input.participantId);
        if (!participant || participant.kind !== 'external-process' || participant.protocol !== 'collection-writer-v1'
            || !participant.resourcePaths?.length)
            fail('MANAGED_PROGRAM_PARTICIPANT_INVALID');
        const entry = identity(input.entryPath);
        if (entry.kind !== 'file' || createHash('sha256').update(readFileSync(entry.path)).digest('hex') !== input.expectedEntrySha256)
            fail('MANAGED_PROGRAM_ENTRY_CHANGED');
        let resolveReady!: () => void, rejectReady!: (error: Error) => void;
        const ready = new Promise<void>((resolve, reject) => {
            resolveReady = resolve;
            rejectReady = reject;
        });
        void ready.catch(() => {
        });
        const identities = participant.resourcePaths.map(identity);
        if (identities.some(value => inside(directory, value.path) || inside(value.path, directory)))
            fail('MANAGED_PROGRAM_CONTROL_OVERLAP');
        programs.push({
            definition: Object.freeze({ ...input, entryPath: entry.path }), identities, nonce: randomUUID(), ready, resolveReady,
                rejectReady, stopped: false
        });
        ids.add(input.participantId);
    }
    assertCollectionAdmission(review.stateDirectory);
    await mkdir(directory, { mode: 0o700 });
    identity(directory);
    const journalPath = resolve(directory, 'managed-program-journal.sqlite'), journal = new DatabaseSync(journalPath);
    journal.exec("PRAGMA journal_mode=DELETE;PRAGMA synchronous=FULL;CREATE TABLE supervisor(singleton INTEGER PRIMARY KEY,phase TEXT NOT NULL,binding TEXT NOT NULL);CREATE TABLE programs(id TEXT PRIMARY KEY,state TEXT NOT NULL,entry_sha TEXT NOT NULL)");
    const binding = JSON.stringify({
        operationId: review.operationId, epoch: review.epoch, revision: review.revision, rosterSha256: review.rosterSha256,
            stateDirectory: review.stateDirectory, origin: review.origin, dataNamespace: review.dataNamespace
    });
    journal.prepare("INSERT INTO supervisor VALUES(1,'running',?)").run(binding);
    for (const program of programs)
        journal.prepare("INSERT INTO programs VALUES(?,'planned',?)").run(program.definition.participantId,
            program.definition.expectedEntrySha256);
    const journalIdentity = identity(journalPath), participant = joinCollectionWriters(review.stateDirectory,
        'external-program-supervisor');
    if (!participant) {
        journal.close();
        fail('MANAGED_PROGRAM_MAINTENANCE_REQUIRED');
    }
    const pipeName = '\\\\.\\pipe\\kdl-managed-program-' + randomUUID();
    const server = createServer(socket => {
        let pending = '';
        socket.setEncoding('utf8');
        socket.on('data', data => {
            pending += data;
            if (pending.length > 4096) {
                socket.destroy();
                return;
            }
            const split = pending.indexOf('\n');
            if (split < 0)
                return;
            let message: unknown;
            try {
                message = JSON.parse(pending.slice(0, split));
            }
            catch {
                socket.destroy();
                return;
            }
            const value = message as {
                nonce?: unknown;
                event?: unknown;
            };
            const program = programs.find(item => item.nonce === value.nonce);
            if (!program || value.event !== 'ready' || program.socket) {
                socket.destroy();
                return;
            }
            program.socket = socket;
            program.resolveReady();
        });
        socket.on('error', () => {
        });
    });
    await new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(pipeName, resolve);
    });
    server.unref();
    let phase = 'running', closed = false, freezePromise: Promise<object> | undefined, proof: object | undefined;
    const record: ProofOwner = {
        review, phase, readers: 0, programs, assert() {
            if (closed || phase !== 'frozen')
                fail('MANAGED_PROGRAM_PROOF_LOST');
            assertCurrentWriterInventoryReview(options.review);
            sameIdentity(journalIdentity);
            const row = journal.prepare('SELECT phase,binding FROM supervisor WHERE singleton=1').get();
            if (row?.phase !== 'frozen' || row.binding !== binding)
                fail('MANAGED_PROGRAM_PROOF_LOST');
            for (const program of programs) {
                if (!program.stopped || !program.helper)
                    fail('MANAGED_PROGRAM_PROOF_LOST');
                program.helper.assertLive();
                program.identities.forEach(sameIdentity);
            }
            return Object.freeze(programs.map(program => Object.freeze({
                participantId: program.definition.participantId, resourcePaths: Object.freeze(program.identities.map(value => value.path)),
                    resourceIdentities: Object.freeze([...program.identities]), takeoverSafe: true as const, processStopped: true as const,
                    launcherAdmissionClosed: true as const, scope: 'original-windows-job-members' as const
            })));
        }
    };
    const changePhase = (value: string) => {
        phase = value;
        record.phase = value;
        journal.prepare('UPDATE supervisor SET phase=? WHERE singleton=1').run(value);
    };
    const freeze = (freezeOptions: {
        timeoutMs?: number;
    } = {}): Promise<object> => {
        if (!freezeOptions || Array.isArray(freezeOptions) || Object.keys(freezeOptions).some(name => name !== 'timeoutMs'))
            return Promise.reject(Object.assign(Error('MANAGED_PROGRAM_ARGUMENT_INVALID'), { code: 'MANAGED_PROGRAM_ARGUMENT_INVALID' }));
        const { timeoutMs = 10000 } = freezeOptions;
        if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 0 || timeoutMs > 300000)
            return Promise.reject(Object.assign(Error('MANAGED_PROGRAM_TIMEOUT_INVALID'), { code: 'MANAGED_PROGRAM_TIMEOUT_INVALID' }));
        if (proof) {
            record.assert();
            return Promise.resolve(proof);
        }
        if (freezePromise)
            return freezePromise;
        if (closed || phase === 'failed')
            return Promise.reject(Object.assign(Error('MANAGED_PROGRAMS_UNRESOLVED'), { code: 'MANAGED_PROGRAMS_UNRESOLVED' }));
        changePhase('draining');
        freezePromise = (async () => {
            if (programs.some(program => !program.launch))
                fail('MANAGED_PROGRAM_NEVER_LAUNCHED');
            await Promise.all(programs.map(program => program.launch));
            for (const program of programs) {
                if (!program.socket || program.socket.destroyed)
                    fail('MANAGED_PROGRAM_CONTROL_LOST');
                program.socket.write('drain\n');
            }
            const deadline = Date.now() + timeoutMs;
            for (;;) {
                let stopped = true;
                for (const program of programs) {
                    const status = await program.helper!.inspect();
                    if (status.event !== 'status')
                        fail('MANAGED_PROGRAM_PROOF_LOST');
                    if (status.activeProcesses === 0) {
                        if (status.exitCode !== 0)
                            fail('MANAGED_PROGRAM_EXIT_UNRESOLVED');
                        program.stopped = true;
                        journal.prepare("UPDATE programs SET state='settled' WHERE id=?").run(program.definition.participantId);
                    }
                    else
                        stopped = false;
                }
                if (stopped)
                    break;
                if (Date.now() >= deadline)
                    fail('MANAGED_PROGRAMS_UNRESOLVED');
                await new Promise<void>(done => setTimeout(done, 20));
            }
            assertCurrentWriterInventoryReview(options.review);
            programs.forEach(program => program.identities.forEach(sameIdentity));
            changePhase('frozen');
            participant.stopped();
            proof = Object.freeze({
                schema: 'kdl.collection.managed-program-stop.v1', scope: 'original-windows-job-members', takeoverSafe: true,
                    wholeSystemConsistency: false
            });
            proofs.set(proof, record);
            record.assert();
            return proof;
        })().catch(error => {
            changePhase('failed');
            throw error;
        });
        return freezePromise;
    };
    participant.bind({
        freezeAdmission() {
            if (phase === 'running')
                changePhase('draining');
        }, async settle() {
            await freeze();
        }
    });
    return {
        async inspect() {
            if (closed)
                fail('MANAGED_PROGRAM_MANAGER_CLOSED');
            const rows = [];
            for (const program of programs) {
                if (!program.helper)
                    continue;
                const status = await program.helper.inspect();
                if (status.event !== 'status' || !Number.isInteger(status.activeProcesses) || !Number.isInteger(status.exitCode))
                    fail('MANAGED_PROGRAM_PROOF_LOST');
                rows.push({
                    participantId: program.definition.participantId, activeProcesses: Number(status.activeProcesses),
                        exitCode: Number(status.exitCode)
                });
            }
            return { phase, programs: rows, liveAuthority: false };
        },
        launch(participantId) {
            if (closed || phase !== 'running')
                return Promise.reject(Object.assign(Error('MANAGED_PROGRAM_ADMISSION_CLOSED'),
                    { code: 'MANAGED_PROGRAM_ADMISSION_CLOSED' }));
            assertCurrentWriterInventoryReview(options.review);
            assertCollectionAdmission(review.stateDirectory);
            const program = programs.find(value => value.definition.participantId === participantId);
            if (!program)
                return Promise.reject(Object.assign(Error('MANAGED_PROGRAM_PARTICIPANT_INVALID'),
                    { code: 'MANAGED_PROGRAM_PARTICIPANT_INVALID' }));
            if (program.launch)
                return program.launch;
            program.launch = (async () => {
                const definitionPath = resolve(directory, program.nonce + '.json');
                await writeFile(definitionPath, JSON.stringify({
                    ...program.definition, resourcePaths: program.identities.map(value => value.path), pipeName, nonce: program.nonce
                }) + '\n', { flag: 'wx', mode: 0o600 });
                journal.prepare("UPDATE programs SET state='launching' WHERE id=?").run(participantId);
                program.helper = await startNativeControlHelper(fileURLToPath(new URL('../../scripts/helpers/run-collection-job.ps1',
                    import.meta.url)), {
                    executable: process.execPath, bootstrap: fileURLToPath(new URL('../../scripts/helpers/managed-external-bootstrap.mjs',
                        import.meta.url)), definition: definitionPath
                });
                if (program.helper.initial.event !== 'started' || !Number.isInteger(program.helper.initial.processId))
                    fail('MANAGED_PROGRAM_JOB_UNAVAILABLE');
                let timer: ReturnType<typeof setTimeout> | undefined;
                try {
                    await Promise.race([
                        program.ready, new Promise<never>((_, reject) => {
                            timer = setTimeout(() => reject(Object.assign(Error('MANAGED_PROGRAM_START_UNRESOLVED'),
                                { code: 'MANAGED_PROGRAM_START_UNRESOLVED' })), 15000);
                        })
                    ]);
                }
                finally {
                    clearTimeout(timer);
                }
                journal.prepare("UPDATE programs SET state='running' WHERE id=?").run(participantId);
                return { participantId, processId: Number(program.helper.initial.processId) };
            })().catch(error => {
                changePhase('failed');
                journal.prepare("UPDATE programs SET state='unknown' WHERE id=?").run(participantId);
                throw error;
            });
            return program.launch;
        }, freeze,
        async close() {
            if (closed)
                return;
            if (record.readers)
                fail('MANAGED_PROGRAM_READ_IN_PROGRESS');
            if (phase !== 'frozen')
                fail('MANAGED_PROGRAMS_UNRESOLVED');
            record.assert();
            closed = true;
            for (const program of programs)
                await program.helper!.close();
            for (const program of programs)
                program.socket?.destroy();
            await new Promise<void>(done => server.close(() => done()));
            journal.close();
        },
        async abandon() {
            if (closed)
                return;
            if (record.readers)
                fail('MANAGED_PROGRAM_READ_IN_PROGRESS');
            changePhase('failed');
            for (const program of programs) {
                journal.prepare("UPDATE programs SET state='unknown' WHERE id=? AND state!='settled'").run(program.definition.participantId);
                program.socket?.destroy();
                await program.helper?.abandon();
            }
            closed = true;
            await new Promise<void>(done => server.close(() => done()));
            journal.close();
            // The original maintenance row deliberately stays unresolved on failure.
        },
    };
}
