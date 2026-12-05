import { lstatSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startNativeControlHelper } from './native-control-helper.mjs';
import type { NativeControlHelper } from './native-control-helper.mjs';
export interface FileStorageFenceLease {
    readonly schema: 'kdl.collection.file-storage-fence.v1';
    readonly scope: 'enumerated-existing-files';
    readonly canonicalPaths: readonly string[];
    readonly captureOnly: true;
    readonly takeoverSafe: false;
    readonly directoryCreationBlocked: false;
    readonly wholeSystemConsistency: false;
    assertCurrent(): void;
}
interface Identity {
    path: string;
    dev: number;
    ino: number;
}
interface Owner {
    held: boolean;
    closing: boolean;
    readers: number;
    drained?: () => void;
    helper: NativeControlHelper;
    identities: Identity[];
    lease: FileStorageFenceLease;
}
const owners = new WeakMap<object, Owner>();
function fail(code: string): never {
    throw Object.assign(Error(code), { code });
}
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
function identity(input: unknown): Identity {
    if (typeof input !== 'string' || !isAbsolute(input))
        fail('FILE_STORAGE_FENCE_PATH_INVALID');
    const path = resolve(input);
    let at = path;
    try {
        for (;;) {
            const stat = lstatSync(at);
            if (stat.isSymbolicLink() || (at === path ? !stat.isFile() || stat.nlink !== 1 : !stat.isDirectory())
                || key(realpathSync(at)) !== key(at))
                fail('FILE_STORAGE_FENCE_PATH_INVALID');
            const parent = dirname(at);
            if (parent === at)
                break;
            at = parent;
        }
        const stat = lstatSync(path);
        return { path, dev: stat.dev, ino: stat.ino };
    }
    catch {
        fail('FILE_STORAGE_FENCE_PATH_INVALID');
    }
}
function current(proof: unknown): Owner {
    const owner = proof && typeof proof === 'object' ? owners.get(proof) : undefined;
    if (!owner)
        fail('FILE_STORAGE_FENCE_PROOF_INVALID');
    if (!owner.held)
        fail('FILE_STORAGE_FENCE_PROOF_LOST');
    owner.helper.assertLive();
    for (const before of owner.identities) {
        const after = identity(before.path);
        if (before.dev !== after.dev || before.ino !== after.ino)
            fail('FILE_STORAGE_FENCE_PROOF_LOST');
    }
    return owner;
}
export function assertFileStorageFenceCurrent(proof: unknown): readonly string[] {
    return current(proof).lease.canonicalPaths;
}
export async function withFileStorageFenceRead<T>(proof: unknown, work: (lease: FileStorageFenceLease) => Promise<T>): Promise<T> {
    const owner = current(proof);
    if (owner.closing)
        fail('FILE_STORAGE_FENCE_CLOSING');
    owner.readers++;
    try {
        if ((await owner.helper.inspect()).event !== 'held')
            fail('FILE_STORAGE_FENCE_PROOF_LOST');
        const value = await work(owner.lease);
        current(proof);
        if ((await owner.helper.inspect()).event !== 'held')
            fail('FILE_STORAGE_FENCE_PROOF_LOST');
        return value;
    }
    finally {
        owner.readers--;
        if (!owner.readers)
            owner.drained?.();
    }
}
/** Windows mandatory share denial applies to these existing original files.
 * It does not protect directories/new names or prove an external program exits. */
export async function withFileStorageFence<T>(options: {
    paths: readonly string[];
    work: (lease: FileStorageFenceLease) => Promise<T>;
}): Promise<T> {
    if (!options || Object.keys(options).some(name => !['paths', 'work'].includes(name)) || !Array.isArray(options.paths)
        || !options.paths.length || options.paths.length > 128 || typeof options.work !== 'function')
        fail('FILE_STORAGE_FENCE_ARGUMENT_INVALID');
    if (process.platform !== 'win32')
        fail('FILE_STORAGE_FENCE_PLATFORM_UNSUPPORTED');
    const identities = options.paths.map(identity).sort((a, b) => key(a.path).localeCompare(key(b.path)));
    if (new Set(identities.map(value => key(value.path))).size !== identities.length
        || new Set(identities.map(value => `${value.dev}:${value.ino}`)).size !== identities.length)
        fail('FILE_STORAGE_FENCE_DUPLICATE_PATH');
    let helper: NativeControlHelper;
    try {
        helper = await startNativeControlHelper(fileURLToPath(new URL('../../scripts/helpers/hold-collection-files.ps1', import.meta.url)), { paths: identities.map(value => value.path) });
    }
    catch {
        fail('FILE_STORAGE_FENCE_UNAVAILABLE');
    }
    if (helper.initial.event !== 'held') {
        await helper.abandon();
        fail('FILE_STORAGE_FENCE_UNAVAILABLE');
    }
    const lease: FileStorageFenceLease = Object.freeze({
        schema: 'kdl.collection.file-storage-fence.v1', scope: 'enumerated-existing-files', canonicalPaths: Object.freeze(identities.map(value => value.path)), captureOnly: true, takeoverSafe: false, directoryCreationBlocked: false, wholeSystemConsistency: false, assertCurrent() {
            current(lease);
        }
    });
    const owner: Owner = { held: true, closing: false, readers: 0, helper, identities, lease };
    owners.set(lease, owner);
    try {
        return await withFileStorageFenceRead(lease, options.work);
    }
    finally {
        owner.closing = true;
        if (owner.readers)
            await new Promise<void>(done => {
                owner.drained = done;
            });
        owner.held = false;
        await helper.close();
    }
}
