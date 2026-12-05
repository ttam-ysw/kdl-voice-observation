import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, copyFile, rename } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { acquireCollectionSupervisorLease, recoverCollectionSupervisorLease, assertCollectionSupervisorLeaseCurrent,
    assertCollectionSupervisorRecoveryCurrent, withCollectionSupervisorLeaseRead } from '../backend/core/supervisor-lease.mjs';
const sha = value => createHash('sha256').update(value).digest('hex');
async function base() {
    const root = await mkdtemp(join(tmpdir(), 'kdl-6f-supervisor-fictional-')), directory = join(root, 'control'),
        stateDirectory = join(root, 'state'), budgetPath = join(root, 'original-budget.sqlite');
    await mkdir(directory);
    await mkdir(stateDirectory);
    const db = new DatabaseSync(budgetPath);
    db.exec("CREATE TABLE fixture_budget(id INTEGER PRIMARY KEY,status TEXT,reserved_usd REAL);INSERT INTO fixture_budget VALUES(1,'unknown',0.125)");
    db.close();
    return {
        root, directory, binding: { origin: 'https://fictional.invalid', stateDirectory, budgetPath }, operationId: 'original-handoff',
            generation: 1
    };
}
async function ownedChild(t, f, recover) {
    const definition = join(f.root, 'child-' + Math.random() + '.json');
    await writeFile(definition, JSON.stringify(recover ? { recover } : {
        acquire: { directory: f.directory, operationId: f.operationId, generation: f.generation, binding: f.binding }
    }));
    const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/supervisor-lease-owner.mjs', import.meta.url)), definition],
        { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let exited = false, stderr = '';
    child.stderr.on('data', data => stderr += data);
    child.once('exit', () => {
        exited = true;
    });
    const result = await new Promise((resolve, reject) => {
        child.once('message', resolve);
        child.once('error', reject);
        child.once('exit', code => {
            if (code !== 0)
                reject(Error('fixture failed: ' + stderr));
        });
    });
    t.after(async () => {
        if (!exited && child.connected) {
            const closed = new Promise(resolve => child.once('close', resolve));
            child.send('exit-owned-process');
            await closed;
        }
    });
    return {
        ...result, child, async exit() {
            if (exited)
                return;
            const closed = new Promise(resolve => child.once('close', resolve));
            child.send('exit-owned-process');
            await closed;
        }
    };
}
async function committed(f, identity, pointerBinding = f.binding) {
    const pointer = {
        schema: 'kdl.managed-release.active.v1', operationId: f.operationId, generation: f.generation, binding: pointerBinding,
            api: { fixture: 'sealed-api-ref' }, worker: { fixture: 'sealed-worker-ref' }
    }, data = Buffer.from(JSON.stringify(pointer) + '\n');
    await writeFile(join(f.directory, 'active.json'), data);
    const pointerSha256 = sha(data), payload = {
        scope: 'same-process-owned-api-worker', supervisor: identity, generation: f.generation, binding: f.binding,
            sourceBinding: f.binding, roles: [
            { role: 'api', instanceId: 'original-api-instance', participantId: 'original-api-owner' }, { role: 'worker',
                instanceId: 'original-worker-instance', participantId: 'original-worker-owner' }
        ], selection: {
            phase: 'SELECTED', generation: f.generation, pointerPath: join(f.directory, 'active.json'), pointerSha256, selection: pointer
        }
    };
    const journal = new DatabaseSync(join(f.directory, '.collection-runtime-handoff.sqlite'));
    journal.exec('CREATE TABLE handoffs(operation_id TEXT PRIMARY KEY,request_hash TEXT NOT NULL,phase TEXT NOT NULL,payload TEXT NOT NULL)');
    journal.prepare('INSERT INTO handoffs VALUES(?,?,?,?)').run(f.operationId, sha('original-request'), 'COMMITTED',
        JSON.stringify(payload));
    journal.close();
    return {
        request: { directory: f.directory, operationId: f.operationId, generation: f.generation, pointerSha256 }, payload
    };
}
test('the real original main-process OS lease blocks recovery until that child exits, then returns only its exact committed owners',
    async (t) => {
    const f = await base(), child = await ownedChild(t, f), record = await committed(f, child.identity);
    assert.equal(child.ready, true);
    assert.throws(() => assertCollectionSupervisorLeaseCurrent(child.identity), { code: 'SUPERVISOR_LEASE_PROOF_INVALID' });
    assert.throws(() => recoverCollectionSupervisorLease(record.request), { code: 'SUPERVISOR_LEASE_BUSY' });
    await child.exit();
    const recovered = recoverCollectionSupervisorLease(record.request);
    try {
        assert.equal(recovered.identity.path, child.identity.path);
        assert.equal(recovered.identity.ino, child.identity.ino);
        assert.equal(typeof recovered.identity.ino, 'string');
        const details = assertCollectionSupervisorRecoveryCurrent(recovered.proof);
        assert.deepEqual(details.roles.map(row => row.participantId), ['original-api-owner', 'original-worker-owner']);
        assert.equal(details.binding.budgetPath.toLowerCase(), f.binding.budgetPath.toLowerCase());
        assert.equal(details.rawPayloadSha256, sha(JSON.stringify(record.payload)));
        assert.throws(() => assertCollectionSupervisorRecoveryCurrent(JSON.parse(JSON.stringify(recovered.proof))),
            { code: 'SUPERVISOR_LEASE_PROOF_INVALID' });
        const second = await ownedChild(t, f, record.request);
        assert.equal(second.failed, true);
        assert.equal(second.code, 'SUPERVISOR_LEASE_BUSY');
        const budget = new DatabaseSync(f.binding.budgetPath, { readOnly: true });
        try {
            assert.deepEqual({ ...budget.prepare('SELECT status,reserved_usd FROM fixture_budget').get() }, { status: 'unknown',
                reserved_usd: 0.125 });
        }
        finally {
            budget.close();
        }
    }
    finally {
        recovered.release();
    }
    assert.throws(() => assertCollectionSupervisorLeaseCurrent(recovered.proof), { code: 'SUPERVISOR_LEASE_PROOF_LOST' });
});
test('runtime readers prevent explicit release across await without relying on heartbeat timeouts', async (t) => {
    const f = await base(), lease = acquireCollectionSupervisorLease({ directory: f.directory, operationId: f.operationId,
        generation: f.generation, binding: f.binding }), record = await committed(f, lease.identity);
    let enter, finish;
    const entered = new Promise(resolve => enter = resolve), tail = new Promise(resolve => finish = resolve);
    const read = withCollectionSupervisorLeaseRead(lease.proof, async () => {
        enter();
        await tail;
        return 'held';
    });
    await entered;
    try {
        assert.throws(() => lease.release(), { code: 'SUPERVISOR_LEASE_READ_IN_PROGRESS' });
        const child = await ownedChild(t, f, record.request);
        assert.equal(child.code, 'SUPERVISOR_LEASE_BUSY');
    }
    finally {
        finish();
    }
    assert.equal(await read, 'held');
    lease.release();
    const recovered = recoverCollectionSupervisorLease(record.request);
    recovered.release();
});
test('a declared PID, JSON proof, wrong generation, uncommitted phase and changed pointer never produce recovery authority', async () => {
    const f = await base(), lease = acquireCollectionSupervisorLease({ directory: f.directory, operationId: f.operationId,
        generation: f.generation, binding: f.binding }), record = await committed(f, lease.identity);
    assert.throws(() => assertCollectionSupervisorRecoveryCurrent(lease.proof), { code: 'SUPERVISOR_RECOVERY_PROOF_REQUIRED' });
    lease.release();
    assert.throws(() => recoverCollectionSupervisorLease({ ...record.request, pid: 0 }), { code: 'SUPERVISOR_LEASE_ARGUMENT_INVALID' });
    assert.throws(() => recoverCollectionSupervisorLease({ ...record.request, generation: 2 }),
        { code: 'SUPERVISOR_RECOVERY_BINDING_MISMATCH' });
    assert.throws(() => recoverCollectionSupervisorLease({ ...record.request, pointerSha256: sha('different') }),
        { code: 'SUPERVISOR_RECOVERY_BINDING_MISMATCH' });
    const journal = new DatabaseSync(join(f.directory, '.collection-runtime-handoff.sqlite'));
    journal.prepare("UPDATE handoffs SET phase='NEEDS_RECONCILE'").run();
    assert.throws(() => recoverCollectionSupervisorLease(record.request), { code: 'SUPERVISOR_RECOVERY_NOT_COMMITTED' });
    journal.prepare("UPDATE handoffs SET phase='COMMITTED'").run();
    journal.close();
    await writeFile(join(f.directory, 'active.json'), '{}');
    assert.throws(() => recoverCollectionSupervisorLease(record.request), { code: 'SUPERVISOR_RECOVERY_POINTER_CHANGED' });
});
test('replacing the original ledger or copying the lease into a new inode cannot substitute a recovery proof', async () => {
    const f = await base(), lease = acquireCollectionSupervisorLease({ directory: f.directory, operationId: f.operationId,
        generation: f.generation, binding: f.binding }), record = await committed(f, lease.identity);
    lease.release();
    const original = await readFile(f.binding.budgetPath);
    await rename(f.binding.budgetPath, join(f.root, 'retained-ledger.sqlite'));
    await writeFile(f.binding.budgetPath, original);
    assert.throws(() => recoverCollectionSupervisorLease(record.request), { code: 'SUPERVISOR_LEASE_RESOURCE_CHANGED' });
    const g = await base(), other = acquireCollectionSupervisorLease({ directory: g.directory, operationId: g.operationId,
        generation: g.generation, binding: g.binding }), committedOther = await committed(g, other.identity);
    other.release();
    await rename(other.identity.path, join(g.directory, 'retained-original-lease.sqlite'));
    await copyFile(join(g.directory, 'retained-original-lease.sqlite'), other.identity.path);
    assert.throws(() => recoverCollectionSupervisorLease(committedOther.request), { code: 'SUPERVISOR_RECOVERY_BINDING_MISMATCH' });
});
test('an original recovery proof rechecks its exact committed payload and pointer while held', async () => {
    const f = await base(), lease = acquireCollectionSupervisorLease({ directory: f.directory, operationId: f.operationId,
        generation: f.generation, binding: f.binding }), record = await committed(f, lease.identity);
    lease.release();
    const recovered = recoverCollectionSupervisorLease(record.request);
    try {
        const journal = new DatabaseSync(join(f.directory, '.collection-runtime-handoff.sqlite'));
        journal.prepare("UPDATE handoffs SET phase='NEEDS_RECONCILE'").run();
        journal.close();
        assert.throws(() => assertCollectionSupervisorRecoveryCurrent(recovered.proof), { code: 'SUPERVISOR_RECOVERY_NOT_COMMITTED' });
        assertCollectionSupervisorLeaseCurrent(recovered.proof);
    }
    finally {
        recovered.release();
    }
});
test('unexpected lease sidecars are blocked instead of treated as authority or automatically replayed data', async () => {
    const f = await base();
    await writeFile(join(f.directory, '.collection-runtime-supervisor.sqlite-wal'), 'fictional-untrusted-sidecar');
    assert.throws(() => acquireCollectionSupervisorLease({ directory: f.directory, operationId: f.operationId, generation: f.generation,
        binding: f.binding }), { code: 'SUPERVISOR_LEASE_UNEXPECTED_SIDECAR' });
});
test('a mixed-case Windows original binding accepts its lowercase release pointer while retaining the actual original inode',
    { skip: process.platform !== 'win32' }, async () => {
    const f = await base();
    const lease = acquireCollectionSupervisorLease({ directory: f.directory, operationId: f.operationId,
        generation: f.generation, binding: f.binding });
    const lower = { ...f.binding, stateDirectory: f.binding.stateDirectory.toLowerCase(),
        budgetPath: f.binding.budgetPath.toLowerCase() };
    const record = await committed(f, lease.identity, lower);
    lease.release();
    const recovered = recoverCollectionSupervisorLease(record.request);
    try {
        assert.equal(recovered.identity.ino, lease.identity.ino);
        const details = assertCollectionSupervisorRecoveryCurrent(recovered.proof);
        assert.equal(details.binding.stateDirectory, lower.stateDirectory);
        assert.equal(details.binding.budgetPath, lower.budgetPath);
    } finally { recovered.release(); }
});
