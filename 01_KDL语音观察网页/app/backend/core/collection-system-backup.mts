import { createHash } from 'node:crypto';
import { lstat, mkdir, open, readFile, readdir } from 'node:fs/promises';
import { dirname, isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { withVerifiedCollectionCohortCapture, verifyCollectionCohortBackup } from './collection-cohort-backup.mjs';
import type { CollectionCohortCaptureOptions, CollectionCohortCaptureVerification } from './collection-cohort-backup.mjs';
import type { WriterInventoryReview } from './writer-inventory.mjs';
import { collectionRecoveryHoldName, createCollectionRecoveryHold, verifyCollectionRecoveryHold } from './recovery-isolation.mjs';
import { rehearseCollectionCohortRecovery, verifyCollectionCohortRecovery } from './collection-recovery-rehearsal.mjs';
const MANIFEST = 'collection-system-backup.json', SCHEMA = 'kdl.collection.system-backup.v2', RECEIPT = 'system-restore-receipt.json';
const REPOSITORY = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');
interface Pin {
    sha256: string;
    size: number;
}
interface Tree {
    files: Record<string, Pin>;
    directories: string[];
}
interface Resource {
    sourcePath: string;
    kind: 'file' | 'directory';
    directory: string;
    files: Record<string, Pin>;
    directories: string[];
    participantIds: string[];
}
export interface CollectionSystemBackupManifest {
    schema: typeof SCHEMA;
    scope: 'verified-enumerated-inventory';
    createdAt: string;
    wholeSystemConsistency: false;
    productionSelected: false;
    automaticRetry: false;
    authorityRestored: false;
    review: WriterInventoryReview;
    captureVerification: CollectionCohortCaptureVerification;
    cohort: {
        directory: 'cohort';
        manifestSha256: string;
    };
    resources: Resource[];
    tree: Tree;
    limitations: readonly string[];
}
const LIMITATIONS = [
    'enumerated-inventory-not-worldwide-discovery', 'managed-program-proof-covers-original-windows-job-members',
        'restored-resources-are-cold-exports-not-runtime-authority'
];
const hash = (value: Uint8Array | string) => createHash('sha256').update(value).digest('hex');
const object = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const canonical = (value: unknown): string => JSON.stringify(value, (_key,
    item: unknown) => object(item) ? Object.fromEntries(Object.keys(item).sort().map(name => [name, item[name]])) : item);
const same = (a: unknown, b: unknown) => canonical(a) === canonical(b);
const key = (path: string) => process.platform === 'win32' ? resolve(path).toLowerCase() : resolve(path);
const inside = (root: string, path: string) => {
    const part = relative(key(root), key(path));
    return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep);
};
function need(value: unknown, code = 'SYSTEM_BACKUP_INVALID'): asserts value {
    if (!value)
        throw Object.assign(Error(code), { code });
}
function exact(value: unknown, fields: readonly string[]): asserts value is Record<string, unknown> {
    need(object(value) && same(Object.keys(value).sort(), [...fields].sort()));
}
function safe(name: string): boolean {
    return name.length > 0 && !name.includes('\\') && !name.startsWith('/') && name.split('/').every(part => part && part !== '.'
        && part !== '..' && !/[\x00-\x1f<>:"|?*]/.test(part) && !/[. ]$/.test(part) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));
}
async function noLinks(path: string, missing = false): Promise<void> {
    need(isAbsolute(path));
    let at = parse(path).root;
    for (const part of relative(at, path).split(/[\\/]/).filter(Boolean)) {
        at = resolve(at, part);
        try {
            need(!(await lstat(at)).isSymbolicLink(), 'SYSTEM_BACKUP_PATH_INVALID');
        }
        catch (error) {
            if (missing && (error as NodeJS.ErrnoException).code === 'ENOENT')
                return;
            throw error;
        }
    }
}
async function bytes(path: string): Promise<Buffer> {
    await noLinks(path);
    const before = await lstat(path);
    need(before.isFile() && before.nlink === 1, 'SYSTEM_BACKUP_PATH_INVALID');
    const data = await readFile(path), after = await lstat(path);
    need(before.dev === after.dev && before.ino === after.ino && before.mtimeMs === after.mtimeMs && before.size === after.size
        && after.nlink === 1 && !after.isSymbolicLink(), 'SYSTEM_BACKUP_SOURCE_CHANGED');
    return data;
}
async function writeNew(path: string, data: Uint8Array): Promise<void> {
    await noLinks(path, true);
    await mkdir(dirname(path), { recursive: true, mode: 0o700 });
    const fd = await open(path, 'wx', 0o600);
    try {
        await fd.writeFile(data);
        await fd.sync();
    }
    finally {
        await fd.close();
    }
}
async function inspectTarget(path: string, forbidden: readonly string[]): Promise<string> {
    need(isAbsolute(path));
    const target = resolve(path);
    need([...forbidden, REPOSITORY].every(source => !inside(source, target) && !inside(target, source)), 'SYSTEM_BACKUP_PATH_OVERLAP');
    await noLinks(target, true);
    await noLinks(dirname(target));
    need((await lstat(dirname(target))).isDirectory());
    try {
        await lstat(target);
        need(false, 'SYSTEM_BACKUP_TARGET_EXISTS');
    }
    catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT')
            throw error;
    }
    return target;
}
async function tree(directory: string): Promise<Tree> {
    await noLinks(directory);
    need((await lstat(directory)).isDirectory());
    const files = Object.create(null) as Record<string, Pin>, directories: string[] = [], names = new Set<string>();
    async function walk(at: string): Promise<void> {
        for (const entry of await readdir(resolve(directory, at), { withFileTypes: true })) {
            const name = at ? at + '/' + entry.name : entry.name;
            need(safe(name) && !names.has(name.toLowerCase()), 'SYSTEM_BACKUP_PATH_INVALID');
            names.add(name.toLowerCase());
            await noLinks(resolve(directory, name));
            if (entry.isDirectory()) {
                directories.push(name);
                await walk(name);
            }
            else {
                need(entry.isFile(), 'SYSTEM_BACKUP_PATH_INVALID');
                const data = await bytes(resolve(directory, name));
                files[name] = { sha256: hash(data), size: data.length };
            }
        }
    }
    await walk('');
    return {
        files: Object.fromEntries(Object.entries(files).sort(([a], [b]) => a.localeCompare(b))), directories: directories.sort()
    };
}
function validateTree(input: unknown): asserts input is Tree {
    exact(input, ['files', 'directories']);
    need(object(input.files) && Array.isArray(input.directories));
    const names = new Set<string>();
    for (const [name, pin] of Object.entries(input.files)) {
        need(safe(name) && !names.has(name.toLowerCase()));
        names.add(name.toLowerCase());
        exact(pin, ['sha256', 'size']);
        need(digest(pin.sha256) && Number.isSafeInteger(pin.size) && Number(pin.size) >= 0);
    }
    need(input.directories.every(name => typeof name === 'string' && safe(name) && !names.has(name.toLowerCase())
        && (names.add(name.toLowerCase()), true)));
    need(same(input.directories, [...input.directories].sort()));
    for (const name of [...Object.keys(input.files), ...input.directories as string[]]) {
        let parent = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '';
        while (parent) {
            need((input.directories as string[]).includes(parent));
            parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : '';
        }
    }
}
function parents(names: Iterable<string>): Set<string> {
    const dirs = new Set<string>();
    for (const name of names) {
        let parent = name.includes('/') ? name.slice(0, name.lastIndexOf('/')) : '';
        while (parent) {
            dirs.add(parent);
            parent = parent.includes('/') ? parent.slice(0, parent.lastIndexOf('/')) : '';
        }
    }
    return dirs;
}
async function copyTree(source: string, target: string, pins: Tree): Promise<void> {
    await mkdir(target, { mode: 0o700 });
    for (const name of pins.directories)
        await mkdir(resolve(target, name), { recursive: true, mode: 0o700 });
    for (const [name, pin] of Object.entries(pins.files)) {
        const data = await bytes(resolve(source, name));
        need(hash(data) === pin.sha256 && data.length === pin.size, 'SYSTEM_BACKUP_SOURCE_CHANGED');
        await writeNew(resolve(target, name), data);
    }
    need(same(await tree(source), pins) && same(await tree(target), pins), 'SYSTEM_BACKUP_SOURCE_CHANGED');
}
async function resources(review: WriterInventoryReview, sqlPaths: readonly string[]): Promise<{
    entry: Resource;
    data?: Buffer;
}[]> {
    const sql = new Set(sqlPaths.map(key)), out: {
        entry: Resource;
        data?: Buffer;
    }[] = [];
    for (const participant of review.participants.filter(value => value.kind === 'external-process'))
        for (const path of participant.resourcePaths ?? []) {
            if (sql.has(key(path)))
                continue;
            const prior = out.find(value => key(value.entry.sourcePath) === key(path));
            if (prior) {
                prior.entry.participantIds.push(participant.id);
                continue;
            }
            await noLinks(path);
            const info = await lstat(path), directory = 'extra-files/' + String(out.length + 1).padStart(4, '0');
            need(info.isFile() || info.isDirectory(), 'SYSTEM_BACKUP_PATH_INVALID');
            if (info.isFile()) {
                const data = await bytes(path);
                need(data.subarray(0, 16).toString() !== 'SQLite format 3\0', 'SYSTEM_BACKUP_SQLITE_RESOURCE_NOT_ENUMERATED');
                out.push({
                    entry: {
                        sourcePath: resolve(path), kind: 'file', directory, files: { content: { sha256: hash(data), size: data.length } },
                            directories: [], participantIds: [participant.id]
                    }, data
                });
            }
            else {
                const saved = await tree(path);
                for (const name of Object.keys(saved.files)) {
                    const data = await bytes(resolve(path, name));
                    need(data.subarray(0, 16).toString() !== 'SQLite format 3\0', 'SYSTEM_BACKUP_SQLITE_RESOURCE_NOT_ENUMERATED');
                }
                out.push({
                    entry: {
                        sourcePath: resolve(path), kind: 'directory', directory, ...saved, participantIds: [participant.id]
                    }
                });
            }
        }
    return out;
}
/** Captures outside files/whole registered directories only under their real
 * managed-owner stop or enumerated original-file share denial. No process is
 * discovered, resumed, reauthorized or charged by this operation. */
export async function createVerifiedCollectionSystemBackup(options: CollectionCohortCaptureOptions): Promise<{
    directory: string;
    manifestSha256: string;
    manifest: CollectionSystemBackupManifest;
}> {
    return withVerifiedCollectionCohortCapture(options, async (context) => {
        const extra = await resources(context.review, context.sqlitePaths), sources = extra.map(value => value.entry.sourcePath);
        const target = await inspectTarget(options.targetDirectory, [context.review.stateDirectory, ...context.sqlitePaths, ...sources]);
        await mkdir(target, { mode: 0o700 });
        const cohort = await context.capture(resolve(target, 'cohort'));
        for (const item of extra) {
            const destination = resolve(target, item.entry.directory);
            if (item.entry.kind === 'file') {
                need(item.data && hash(await bytes(item.entry.sourcePath)) === hash(item.data), 'SYSTEM_BACKUP_SOURCE_CHANGED');
                await mkdir(destination, { recursive: true, mode: 0o700 });
                await writeNew(resolve(destination, 'content'), item.data);
            }
            else {
                await mkdir(dirname(destination), { recursive: true, mode: 0o700 });
                await copyTree(item.entry.sourcePath, destination, { files: item.entry.files, directories: item.entry.directories });
            }
        }
        for (const item of extra)
            need(item.entry.kind === 'file' ? hash(await bytes(item.entry.sourcePath)) === item.entry.files.content?.sha256 : same(await tree(item.entry.sourcePath),
                { files: item.entry.files, directories: item.entry.directories }), 'SYSTEM_BACKUP_SOURCE_CHANGED');
        const manifest: CollectionSystemBackupManifest = {
            schema: SCHEMA, scope: 'verified-enumerated-inventory', createdAt: new Date().toISOString(), wholeSystemConsistency: false,
                productionSelected: false, automaticRetry: false, authorityRestored: false, review: structuredClone(context.review),
                captureVerification: context.captureVerification, cohort: { directory: 'cohort', manifestSha256: cohort.manifestSha256 },
                resources: extra.map(value => value.entry), tree: await tree(target), limitations: [...LIMITATIONS]
        };
        const encoded = Buffer.from(JSON.stringify(manifest, null, 2) + '\n');
        await writeNew(resolve(target, MANIFEST), encoded);
        await verifyCollectionSystemBackup({ directory: target, expectedManifestSha256: hash(encoded) });
        return { directory: target, manifestSha256: hash(encoded), manifest };
    });
}
export async function verifyCollectionSystemBackup({ directory, expectedManifestSha256 }: {
    directory: string;
    expectedManifestSha256: string;
}): Promise<{
    directory: string;
    manifestSha256: string;
    manifest: CollectionSystemBackupManifest;
}> {
    need(isAbsolute(directory) && digest(expectedManifestSha256));
    const root = resolve(directory), encoded = await bytes(resolve(root, MANIFEST));
    need(hash(encoded) === expectedManifestSha256, 'SYSTEM_BACKUP_PIN_MISMATCH');
    const raw: unknown = JSON.parse(encoded.toString('utf8'));
    exact(raw, [
        'schema', 'scope', 'createdAt', 'wholeSystemConsistency', 'productionSelected', 'automaticRetry', 'authorityRestored', 'review',
            'captureVerification', 'cohort', 'resources', 'tree', 'limitations'
    ]);
    need(raw.schema === SCHEMA && raw.scope === 'verified-enumerated-inventory' && Number.isFinite(Date.parse(String(raw.createdAt)))
        && ['wholeSystemConsistency', 'productionSelected', 'automaticRetry', 'authorityRestored'].every(name => raw[name] === false)
        && Array.isArray(raw.resources) && same(raw.limitations, LIMITATIONS));
    validateTree(raw.tree);
    exact(raw.cohort, ['directory', 'manifestSha256']);
    need(raw.cohort.directory === 'cohort' && digest(raw.cohort.manifestSha256));
    const cohort = await verifyCollectionCohortBackup({ directory: resolve(root, 'cohort'),
        expectedManifestSha256: raw.cohort.manifestSha256 });
    need(same(raw.review, cohort.manifest.review), 'SYSTEM_BACKUP_REVIEW_MISMATCH');
    const review = cohort.manifest.review, expected = new Set<string>(), sourcePaths = new Set<string>(),
        resourceDirectories = new Set<string>();
    for (const [index, resource] of raw.resources.entries()) {
        exact(resource, ['sourcePath', 'kind', 'directory', 'files', 'directories', 'participantIds']);
        need(typeof resource.sourcePath === 'string' && isAbsolute(resource.sourcePath) && !sourcePaths.has(key(resource.sourcePath))
            && ['file', 'directory'].includes(String(resource.kind)) && resource.directory === 'extra-files/' + String(index + 1).padStart(4, '0')
            && Array.isArray(resource.participantIds) && resource.participantIds.length > 0
            && new Set(resource.participantIds).size === resource.participantIds.length);
        sourcePaths.add(key(resource.sourcePath));
        validateTree({ files: resource.files, directories: resource.directories });
        for (const id of resource.participantIds)
            need(typeof id === 'string' && review.participants.some(participant => participant.id === id
                && participant.kind === 'external-process' && participant.resourcePaths?.some(path => key(path) === key(String(resource.sourcePath)))),
                'SYSTEM_BACKUP_RESOURCE_BINDING_MISMATCH');
        if (resource.kind === 'file')
            need(same(Object.keys(resource.files as object), ['content']) && same(resource.directories, []));
        const saved = await tree(resolve(root, String(resource.directory)));
        need(same(saved, { files: resource.files, directories: resource.directories }), 'SYSTEM_BACKUP_FILES_CHANGED');
        for (const name of Object.keys(saved.files))
            expected.add(resource.directory + '/' + name);
        resourceDirectories.add(String(resource.directory));
        for (const name of saved.directories)
            resourceDirectories.add(resource.directory + '/' + name);
    }
    for (const participant of review.participants.filter(value => value.kind === 'external-process'))
        for (const path of participant.resourcePaths ?? [])
            need(cohort.manifest.storageFence.canonicalPaths.some(value => key(value) === key(path))
                || raw.resources.some(resource => object(resource) && resource.sourcePath && key(String(resource.sourcePath)) === key(path)
                && Array.isArray(resource.participantIds) && resource.participantIds.includes(participant.id)), 'SYSTEM_BACKUP_RESOURCE_MISSING');
    exact(raw.captureVerification, [
        'schema', 'status', 'scope', 'operationId', 'epoch', 'revision', 'rosterSha256', 'verifiedWhileLocked', 'proofLifetime',
            'liveProofHeld', 'liveAuthority', 'inspectionOnly', 'wholeSystemConsistency', 'remoteContinuingQuiescence', 'productionSelected',
            'automaticRetry'
    ]);
    need(raw.captureVerification.schema === 'kdl.collection.verified-capture.v1'
        && raw.captureVerification.status === 'ENUMERATED_CAPTURE_VERIFIED' && raw.captureVerification.scope === 'enumerated-inventory-only'
        && raw.captureVerification.operationId === review.operationId && raw.captureVerification.epoch === review.epoch
        && raw.captureVerification.revision === review.revision && raw.captureVerification.rosterSha256 === review.rosterSha256
        && raw.captureVerification.verifiedWhileLocked === true && raw.captureVerification.proofLifetime === 'capture-callback-only'
        && raw.captureVerification.inspectionOnly === true && [
        'liveProofHeld', 'liveAuthority', 'wholeSystemConsistency', 'remoteContinuingQuiescence', 'productionSelected', 'automaticRetry'
    ].every(name => (raw.captureVerification as Record<string, unknown>)[name] === false));
    for (const [name, pin] of Object.entries(cohort.manifest.files)) {
        expected.add('cohort/' + name);
        need(same(raw.tree.files['cohort/' + name], pin), 'SYSTEM_BACKUP_FILES_CHANGED');
    }
    const cohortBytes = await bytes(resolve(root, 'cohort/collection-cohort-backup.json'));
    expected.add('cohort/collection-cohort-backup.json');
    need(same(raw.tree.files['cohort/collection-cohort-backup.json'], { sha256: hash(cohortBytes), size: cohortBytes.length }));
    need(expected.size === Object.keys(raw.tree.files).length && Object.keys(raw.tree.files).every(name => expected.has(name)),
        'SYSTEM_BACKUP_EXTRA_FILE');
    const allowedDirectories = parents(expected);
    for (const name of resourceDirectories) {
        allowedDirectories.add(name);
        for (const parent of parents([name]))
            allowedDirectories.add(parent);
    }
    need(same(raw.tree.directories, [...allowedDirectories].sort()), 'SYSTEM_BACKUP_EXTRA_DIRECTORY');
    const actual = await tree(root);
    delete actual.files[MANIFEST];
    need(same(actual, raw.tree), 'SYSTEM_BACKUP_FILES_CHANGED');
    await verifyCollectionCohortBackup({ directory: resolve(root, 'cohort'), expectedManifestSha256: raw.cohort.manifestSha256 });
    const final = await tree(root);
    delete final.files[MANIFEST];
    need(same(final, raw.tree) && hash(await bytes(resolve(root, MANIFEST))) === expectedManifestSha256, 'SYSTEM_BACKUP_SOURCE_CHANGED');
    return {
        directory: root, manifestSha256: expectedManifestSha256, manifest: raw as unknown as CollectionSystemBackupManifest
    };
}
interface RestoreReceipt {
    schema: 'kdl.collection.system-restore.v2';
    sourceManifestSha256: string;
    cohortReceiptSha256: string;
    files: Record<string, Pin>;
    directories: string[];
    automaticallyStarted: false;
    automaticRetry: false;
    authorityRestored: false;
    originalBindingsUnchanged: true;
}
export async function restoreCollectionSystemBackup({ directory, targetDirectory, expectedManifestSha256 }: {
    directory: string;
    targetDirectory: string;
    expectedManifestSha256: string;
}): Promise<{
    directory: string;
    backendStateDirectory: string;
    resourcesDirectory: string;
    receiptSha256: string;
    automaticallyStarted: false;
    authorityRestored: false;
}> {
    const source = await verifyCollectionSystemBackup({ directory, expectedManifestSha256 });
    const target = await inspectTarget(targetDirectory, [
        source.directory, source.manifest.review.stateDirectory, ...source.manifest.resources.map(value => value.sourcePath)
    ]);
    await mkdir(target, { mode: 0o700 });
    await createCollectionRecoveryHold({ directory: target, sourceManifestSha256: expectedManifestSha256, kind: 'cohort' });
    const sourceTree = await tree(source.directory);
    await copyTree(source.directory, resolve(target, 'recovery-source'), sourceTree);
    const cohort = await rehearseCollectionCohortRecovery({
        directory: resolve(target, 'recovery-source/cohort'), targetDirectory: resolve(target, 'cohort-restore'),
            expectedManifestSha256: source.manifest.cohort.manifestSha256
    });
    const extra = resolve(target, 'collected-resources');
    await mkdir(extra, { mode: 0o700 });
    for (const item of source.manifest.resources) {
        await copyTree(resolve(source.directory, item.directory), resolve(extra, item.directory.split('/').at(-1)!), { files: item.files,
            directories: item.directories });
    }
    await verifyCollectionSystemBackup({ directory: source.directory, expectedManifestSha256 });
    const captured = await tree(target);
    const receipt: RestoreReceipt = {
        schema: 'kdl.collection.system-restore.v2', sourceManifestSha256: expectedManifestSha256, cohortReceiptSha256: cohort.receiptSha256,
            ...captured, automaticallyStarted: false, automaticRetry: false, authorityRestored: false, originalBindingsUnchanged: true
    };
    const encoded = Buffer.from(JSON.stringify(receipt, null, 2) + '\n');
    await writeNew(resolve(target, RECEIPT), encoded);
    await verifyRestoredCollectionSystemBackup({ directory: target, expectedReceiptSha256: hash(encoded) });
    return {
        directory: target, backendStateDirectory: resolve(target, 'cohort-restore/backend-restore/state'), resourcesDirectory: extra,
            receiptSha256: hash(encoded), automaticallyStarted: false, authorityRestored: false
    };
}
/** Rechecks the copied source, original pins, cold payload and all three holds;
 * an original live path, PID or source directory is never needed or started. */
export async function verifyRestoredCollectionSystemBackup({ directory, expectedReceiptSha256 }: {
    directory: string;
    expectedReceiptSha256: string;
}): Promise<{
    status: 'ISOLATED_RECOVERY_VERIFIED';
    receiptSha256: string;
    productionSelected: false;
    automaticRetry: false;
    authorityRestored: false;
}> {
    need(isAbsolute(directory) && digest(expectedReceiptSha256));
    const root = resolve(directory), encoded = await bytes(resolve(root, RECEIPT));
    need(hash(encoded) === expectedReceiptSha256, 'SYSTEM_RECOVERY_RECEIPT_PIN_MISMATCH');
    const raw: unknown = JSON.parse(encoded.toString('utf8'));
    exact(raw, [
        'schema', 'sourceManifestSha256', 'cohortReceiptSha256', 'files', 'directories', 'automaticallyStarted', 'automaticRetry',
            'authorityRestored', 'originalBindingsUnchanged'
    ]);
    need(raw.schema === 'kdl.collection.system-restore.v2' && digest(raw.sourceManifestSha256) && digest(raw.cohortReceiptSha256)
        && raw.automaticallyStarted === false && raw.automaticRetry === false && raw.authorityRestored === false
        && raw.originalBindingsUnchanged === true);
    validateTree({ files: raw.files, directories: raw.directories });
    const source = await verifyCollectionSystemBackup({ directory: resolve(root, 'recovery-source'),
        expectedManifestSha256: raw.sourceManifestSha256 });
    await verifyCollectionRecoveryHold({ directory: root, sourceManifestSha256: raw.sourceManifestSha256, kind: 'cohort' });
    await verifyCollectionCohortRecovery({ directory: resolve(root, 'cohort-restore'), expectedReceiptSha256: raw.cohortReceiptSha256 });
    const expected = new Set([collectionRecoveryHoldName]), sourceTree = await tree(resolve(root, 'recovery-source')),
        explicitDirectories = new Set<string>(['collected-resources']);
    for (const name of Object.keys(sourceTree.files))
        expected.add('recovery-source/' + name);
    for (const name of sourceTree.directories)
        explicitDirectories.add('recovery-source/' + name);
    for (const name of Object.keys((await tree(resolve(root, 'cohort-restore'))).files))
        expected.add('cohort-restore/' + name);
    for (const item of source.manifest.resources) {
        const prefix = 'collected-resources/' + item.directory.split('/').at(-1)!;
        need(same(await tree(resolve(root, prefix)), { files: item.files, directories: item.directories }),
            'SYSTEM_RECOVERY_PAYLOAD_CHANGED');
        for (const name of Object.keys(item.files))
            expected.add(prefix + '/' + name);
        explicitDirectories.add(prefix);
        for (const name of item.directories)
            explicitDirectories.add(prefix + '/' + name);
    }
    need(object(raw.files) && Object.keys(raw.files).length === expected.size && Object.keys(raw.files).every(name => expected.has(name)),
        'SYSTEM_RECOVERY_EXTRA_FILE');
    const expectedDirectories = parents(expected);
    for (const name of explicitDirectories) {
        expectedDirectories.add(name);
        for (const parent of parents([name]))
            expectedDirectories.add(parent);
    }
    need(same(raw.directories, [...expectedDirectories].sort()), 'SYSTEM_RECOVERY_EXTRA_DIRECTORY');
    const actual = await tree(root);
    delete actual.files[RECEIPT];
    need(same(actual, { files: raw.files, directories: raw.directories }), 'SYSTEM_RECOVERY_PAYLOAD_CHANGED');
    const final = await tree(root);
    delete final.files[RECEIPT];
    need(same(final, actual) && hash(await bytes(resolve(root, RECEIPT))) === expectedReceiptSha256, 'SYSTEM_RECOVERY_CHANGED');
    return {
        status: 'ISOLATED_RECOVERY_VERIFIED', receiptSha256: expectedReceiptSha256, productionSelected: false, automaticRetry: false,
            authorityRestored: false
    };
}
