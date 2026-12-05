import { resolve } from 'node:path';
import { assertCurrentWriterInventoryReview } from './writer-inventory.mjs';
import { withVerifiedCollectionStop } from './writer-stop-verification.mjs';
import { assertSqliteStorageFenceCurrent } from './sqlite-storage-fence.mjs';
import { assertFileStorageFenceCurrent } from './file-storage-fence.mjs';
import { assertManagedExternalProgramProofCurrent } from './managed-external-program.mjs';
import { withFrozenRead } from './writer-maintenance.mjs';
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
interface Scope {
    active: boolean;
    closing: boolean;
    readers: number;
    drained?: () => void;
    proof: unknown;
    stateDirectory: string;
    paths: readonly string[];
    sqlitePaths: readonly string[];
    assert(): void;
}
const scopes = new WeakMap<object, Scope>();
function fail(): never {
    throw Object.assign(Error('COLLECTION_BACKUP_SOURCE_SCOPE_INVALID'), { code: 'COLLECTION_BACKUP_SOURCE_SCOPE_INVALID' });
}
/** The only extension of the old backend source inventory is an ephemeral
 * capability held inside the same real full-stop capture, never JSON paths. */
export async function withCollectionBackupSourceScope<T>(options: {
    review: unknown;
    proof: unknown;
    sqliteProof: unknown;
    fileProof?: unknown;
    programProof?: unknown;
    browserProof?: unknown;
    work: (scope: object) => Promise<T>;
}): Promise<T> {
    if (!options || Object.keys(options).some(name => !['review', 'proof', 'sqliteProof', 'fileProof', 'programProof', 'browserProof',
        'work'].includes(name)) || typeof options.work !== 'function')
        fail();
    const plan = assertCurrentWriterInventoryReview(options.review);
    return withFrozenRead(options.proof, async (lease) => withVerifiedCollectionStop({
        review: options.review, inventory: lease.inventory, backendProof: options.proof, sqliteProof: options.sqliteProof,
            fileProof: options.fileProof, programProof: options.programProof, browserProof: options.browserProof, async work() {
            const sqlitePaths = assertSqliteStorageFenceCurrent(options.sqliteProof),
                files = options.fileProof === undefined ? [] : assertFileStorageFenceCurrent(options.fileProof);
            const programs = options.programProof === undefined ? [] : assertManagedExternalProgramProofCurrent(options.programProof,
                options.review);
            const fileKeys = new Set(files.map(key)), sqlKeys = new Set(sqlitePaths.map(key));
            const paths: string[] = [];
            for (const participant of plan.participants.filter(value => value.kind === 'external-process')) {
                const program = programs.find(value => value.participantId === participant.id);
                for (const path of participant.resourcePaths ?? []) {
                    if (sqlKeys.has(key(path)))
                        continue;
                    if (!fileKeys.has(key(path)) && !program?.resourcePaths.some(value => key(value) === key(path)))
                        fail();
                    if (!paths.some(value => key(value) === key(path)))
                        paths.push(resolve(path));
                }
            }
            const token = Object.freeze({ schema: 'kdl.collection.backup-source-scope.v1' });
            const owner: Scope = {
                active: true, closing: false, readers: 0, proof: options.proof, stateDirectory: plan.stateDirectory,
                    paths: Object.freeze(paths), sqlitePaths: Object.freeze([...sqlitePaths]), assert() {
                    if (!owner.active)
                        fail();
                    assertCurrentWriterInventoryReview(options.review);
                    assertSqliteStorageFenceCurrent(options.sqliteProof);
                    if (options.fileProof !== undefined)
                        assertFileStorageFenceCurrent(options.fileProof);
                    if (options.programProof !== undefined)
                        assertManagedExternalProgramProofCurrent(options.programProof, options.review);
                }
            };
            scopes.set(token, owner);
            try {
                const value = await options.work(token);
                owner.assert();
                return value;
            }
            finally {
                owner.closing = true;
                if (owner.readers)
                    await new Promise<void>(done => {
                        owner.drained = done;
                    });
                owner.active = false;
            }
        }
    }));
}
export async function withCollectionBackupSourceScopeRead<T>(token: unknown, proof: unknown, work: () => Promise<T>): Promise<T> {
    const owner = token && typeof token === 'object' ? scopes.get(token) : undefined;
    if (!owner || owner.proof !== proof || owner.closing || typeof work !== 'function')
        fail();
    owner.assert();
    owner.readers++;
    try {
        const value = await work();
        owner.assert();
        return value;
    }
    finally {
        owner.readers--;
        if (!owner.readers)
            owner.drained?.();
    }
}
export function assertCollectionBackupSourceScope(token: unknown, proof: unknown, stateDirectory: string): {
    paths: readonly string[];
    sqlitePaths: readonly string[];
} {
    const owner = token && typeof token === 'object' ? scopes.get(token) : undefined;
    if (!owner || owner.proof !== proof || key(owner.stateDirectory) !== key(stateDirectory))
        fail();
    owner.assert();
    return { paths: owner.paths, sqlitePaths: owner.sqlitePaths };
}
