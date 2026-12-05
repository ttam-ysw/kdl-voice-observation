import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { openWriterMaintenance } from '../backend/core/writer-maintenance.mjs';
import { openWriterInventory } from '../backend/core/writer-inventory.mjs';
import { createManagedExternalProgramManager, assertManagedExternalProgramProofCurrent,
    withManagedExternalProgramProofRead } from '../backend/core/managed-external-program.mjs';
import { assessCollectionStop } from '../backend/core/writer-stop-verification.mjs';
async function fixture(t, ignoreGrandchild = false, failStop = false) {
    const root = await mkdtemp(join(tmpdir(), 'kdl-6f-job-fictional-')), stateDirectory = join(root, 'state'), resources = join(root,
        'resources');
    await mkdir(stateDirectory);
    await mkdir(resources);
    const maintenance = openWriterMaintenance({ inventory: { stateDirectory }, origin: 'https://fictional.invalid',
        dataNamespace: 'fictional-job-6f' });
    const registry = openWriterInventory({
        directory: join(root, 'registry'), stateDirectory, origin: 'https://fictional.invalid', dataNamespace: 'fictional-job-6f'
    });
    registry.register({
        operationId: 'enroll-original-program', participant: {
            id: 'original-program', kind: 'external-process', protocol: 'collection-writer-v1', resourcePaths: [resources]
        }
    });
    const review = registry.beginReview({ operationId: 'original-job-operation' }),
        entryPath = fileURLToPath(new URL('./fixtures/managed-program-tree.mjs', import.meta.url));
    const options = {
        review, controlDirectory: join(root, 'program-control'), programs: [
            {
                participantId: 'original-program', entryPath,
                    expectedEntrySha256: createHash('sha256').update(await readFile(entryPath)).digest('hex'), payload: { ignoreGrandchild, failStop }
            }
        ]
    };
    const manager = await createManagedExternalProgramManager(options);
    let closed = false;
    t.after(async () => {
        if (!closed)
            await manager.abandon();
        maintenance.close();
        registry.close();
    });
    return { root, stateDirectory, resources, maintenance, registry, review, manager, options, closed() {
            closed = true;
        } };
}
test('native Job owns real child and grandchild lifetimes, refuses relaunch, and supplies only original instance proof', async (t) => {
    const f = await fixture(t), first = await f.manager.launch('original-program'), same = await f.manager.launch('original-program');
    assert.deepEqual(first, same);
    assert.ok((await f.manager.inspect()).programs[0].activeProcesses >= 3, 'original Job must contain bootstrap, child and grandchild');
    const proof = await f.manager.freeze({ timeoutMs: 5000 }), participants = assertManagedExternalProgramProofCurrent(proof, f.review);
    assert.equal(participants[0].participantId, 'original-program');
    assert.equal(participants[0].takeoverSafe, true);
    assert.equal(participants[0].processStopped, true);
    assert.equal(participants[0].scope, 'original-windows-job-members');
    assert.equal(participants[0].resourceIdentities[0].kind, 'directory');
    const events = await readFile(join(f.resources, 'events.log'), 'utf8');
    assert.equal(events.split('started\n').length - 1, 1);
    assert.match(events, /grandchild-stopped/);
    assert.match(events, /adapter-stopped/);
    await assert.rejects(f.manager.launch('original-program'), { code: 'MANAGED_PROGRAM_ADMISSION_CLOSED' });
    assert.throws(() => assertManagedExternalProgramProofCurrent(JSON.parse(JSON.stringify(proof)), f.review),
        { code: 'MANAGED_PROGRAM_PROOF_INVALID' });
    const backendProof = await f.maintenance.freeze({ operationId: f.review.operationId, timeoutMs: 2000 });
    const report = await assessCollectionStop({ review: f.review, inventory: { stateDirectory: f.stateDirectory }, backendProof,
        programProof: proof });
    assert.equal(report.status, 'ENUMERATED_STOP_VERIFIED');
    assert.equal(report.participants[0].takeoverSafe, true);
    await assert.rejects(createManagedExternalProgramManager({ ...f.options, controlDirectory: join(f.root, 'late-control') }),
        { code: 'COLLECTION_MAINTENANCE_BUSY' });
    let finish, enter;
    const tail = new Promise(resolve => finish = resolve), entered = new Promise(resolve => enter = resolve);
    const read = withManagedExternalProgramProofRead(proof, f.review, async () => {
        enter();
        await tail;
        return 'kept';
    });
    await entered;
    try {
        await assert.rejects(f.manager.close(), { code: 'MANAGED_PROGRAM_READ_IN_PROGRESS' });
    }
    finally {
        finish();
    }
    assert.equal(await read, 'kept');
    await f.manager.close();
    f.closed();
    assert.throws(() => assertManagedExternalProgramProofCurrent(proof, f.review), { code: 'MANAGED_PROGRAM_PROOF_LOST' });
});
test('an adapter returning from stop with still-running child and grandchild cannot mint a stop or takeover proof', async (t) => {
    const f = await fixture(t, true);
    await f.manager.launch('original-program');
    assert.ok((await f.manager.inspect()).programs[0].activeProcesses >= 3, 'original Job must include the still-running grandchild');
    await assert.rejects(f.manager.freeze({ timeoutMs: 300 }), { code: 'MANAGED_PROGRAMS_UNRESOLVED' });
    const after = await f.manager.inspect();
    assert.equal(after.programs[0].exitCode, 259, 'bootstrap must still wait for live descendant handles');
    assert.ok(after.programs[0].activeProcesses >= 3, 'the original Job is not empty even though stop returned');
    await assert.rejects(f.maintenance.freeze({ operationId: f.review.operationId, timeoutMs: 80 }),
        { code: 'MAINTENANCE_WRITERS_UNRESOLVED' });
    assert.equal(f.maintenance.status().participants[0].status, 'active');
    assert.ok((await readdir(f.resources)).some(name => name.startsWith('child-')));
    await f.manager.abandon();
    f.closed();
    assert.equal(f.maintenance.status().participants[0].status, 'active');
});
test('a declared but never actually launched program cannot be treated as stopped', async (t) => {
    const f = await fixture(t);
    await assert.rejects(f.manager.freeze({ stopped: true }), { code: 'MANAGED_PROGRAM_ARGUMENT_INVALID' });
    await assert.rejects(f.manager.freeze({ timeoutMs: 0 }), { code: 'MANAGED_PROGRAM_NEVER_LAUNCHED' });
    assert.equal(f.maintenance.status().participants[0].status, 'active');
    await f.manager.abandon();
    f.closed();
});
test('an empty Job with a failed original stop stays unresolved and cannot relaunch', async (t) => {
    const f = await fixture(t, false, true);
    await f.manager.launch('original-program');
    await assert.rejects(f.manager.freeze({ timeoutMs: 2000 }), { code: 'MANAGED_PROGRAM_EXIT_UNRESOLVED' });
    const status = await f.manager.inspect();
    assert.equal(status.programs[0].activeProcesses, 0);
    assert.equal(status.programs[0].exitCode, 1);
    assert.equal(f.maintenance.status().participants[0].status, 'active');
    await assert.rejects(f.manager.launch('original-program'), { code: 'MANAGED_PROGRAM_ADMISSION_CLOSED' });
    await f.manager.abandon();
    f.closed();
});
test('the supervisor journal cannot be placed inside a declared mutable resource tree', async (t) => {
    const f = await fixture(t);
    await assert.rejects(createManagedExternalProgramManager({ ...f.options, controlDirectory: join(f.resources,
        'false-independent-control') }), { code: 'MANAGED_PROGRAM_CONTROL_OVERLAP' });
});
