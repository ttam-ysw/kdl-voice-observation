import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, writeFile, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { withFileStorageFence, withFileStorageFenceRead, assertFileStorageFenceCurrent } from '../backend/core/file-storage-fence.mjs';
async function fixture(t) {
    const root = await mkdtemp(join(tmpdir(), 'kdl-6f-files-fictional-')), path = join(root, '授权-fictional.json');
    await writeFile(path, 'fictional-original');
    const child = spawn(process.execPath, [fileURLToPath(new URL('./fixtures/unmanaged-file-writer.mjs', import.meta.url)), path],
        { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
    let next = 0, closed = false;
    const pending = new Map();
    const ready = new Promise((resolve, reject) => {
        child.on('error', reject);
        child.on('message', value => {
            if (value.ready)
                resolve();
            else {
                pending.get(value.id)?.(value);
                pending.delete(value.id);
            }
        });
        child.on('exit', () => {
            closed = true;
        });
    });
    child.stderr.resume();
    const request = action => new Promise(resolve => {
        const id = ++next;
        pending.set(id, resolve);
        child.send({ id, action });
    });
    await ready;
    t.after(async () => {
        if (!closed) {
            await request('close');
            if (!closed)
                await new Promise(resolve => child.once('close', resolve));
        }
    });
    return { root, path, request };
}
test('native file-share lease blocks an unmodified process write and rename but deliberately allows new directory children', async (t) => {
    const f = await fixture(t);
    let proof;
    await withFileStorageFence({
        paths: [f.path], async work(lease) {
            proof = lease;
            assert.equal(lease.captureOnly, true);
            assert.equal(lease.takeoverSafe, false);
            assert.equal(lease.directoryCreationBlocked, false);
            assert.deepEqual(assertFileStorageFenceCurrent(lease), [f.path]);
            assert.equal((await f.request('write')).ok, false);
            assert.equal((await f.request('rename')).ok, false);
            assert.equal((await f.request('read')).result, 'fictional-original');
            assert.equal((await f.request('new-file')).ok, true);
            assert.equal(await readFile(join(f.root, 'dispatch/new.json'), 'utf8'), 'fictional-new');
            assert.throws(() => assertFileStorageFenceCurrent(JSON.parse(JSON.stringify(lease))),
                { code: 'FILE_STORAGE_FENCE_PROOF_INVALID' });
        }
    });
    assert.throws(() => assertFileStorageFenceCurrent(proof), { code: 'FILE_STORAGE_FENCE_PROOF_LOST' });
    assert.equal((await f.request('write')).ok, true);
});
test('an already open external write handle prevents admission without invoking protected work', async (t) => {
    const f = await fixture(t);
    assert.equal((await f.request('hold-write')).ok, true);
    let called = false;
    await assert.rejects(withFileStorageFence({ paths: [f.path], async work() {
            called = true;
        } }), { code: 'FILE_STORAGE_FENCE_UNAVAILABLE' });
    assert.equal(called, false);
    assert.equal(await readFile(f.path, 'utf8'), 'fictional-original');
    assert.equal((await f.request('release-write')).ok, true);
    await withFileStorageFence({ paths: [f.path], async work(lease) {
            lease.assertCurrent();
        } });
});
test('registered async readers retain the native share denial after outer work has failed', async (t) => {
    const f = await fixture(t);
    let finish, enter, reading, ended = false;
    const tail = new Promise(resolve => finish = resolve), entered = new Promise(resolve => enter = resolve);
    const owner = withFileStorageFence({
        paths: [f.path], async work(lease) {
            reading = withFileStorageFenceRead(lease, async () => {
                enter();
                await tail;
                assert.equal((await f.request('write')).ok, false);
                return 'held';
            });
            throw Error('fictional-outer-failure');
        }
    }).catch(error => {
        ended = true;
        return error;
    });
    await entered;
    try {
        assert.equal(ended, false);
        assert.equal((await f.request('write')).ok, false);
    }
    finally {
        finish();
    }
    assert.equal(await reading, 'held');
    assert.match((await owner).message, /fictional-outer-failure/);
    assert.equal((await f.request('write')).ok, true);
});
test('file fences reject missing resources, directories, duplicate paths and caller-stopped flags', async (t) => {
    const f = await fixture(t);
    for (const paths of [[f.root], [join(f.root, 'missing')], [f.path, f.path]])
        await assert.rejects(withFileStorageFence({ paths, async work() {
                assert.fail('invalid resources ran');
            } }));
    await assert.rejects(withFileStorageFence({ paths: [f.path], stopped: true, async work() {
            assert.fail('flag admitted');
        } }), { code: 'FILE_STORAGE_FENCE_ARGUMENT_INVALID' });
});
