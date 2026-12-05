import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openOnlineClassroomStore } from '../backend/core/online-classroom-store.mjs';
import { openSharedMaterialStore } from '../backend/m028-shared-store.mjs';

const factories = [
  { name: 'TypeScript classroom store', code: 'ONLINE_INVALID', open(directory, calls) {
    return openOnlineClassroomStore({ directory, members: {
      active() { calls.push('member-active'); }, list() { calls.push('member-list'); return []; },
    } });
  } },
  { name: 'existing shared material store', code: 'ONLINE_MATERIAL_INVALID', open(directory, calls) {
    return openSharedMaterialStore({ directory, onlineClassrooms: {
      materialContext() { calls.push('material-context'); throw Error('Unexpected access through linked state path.'); },
    } });
  } },
];

for (const factory of factories) for (const nested of [false, true]) {
  test(`${factory.name} rejects a real ${nested ? 'ancestor' : 'state-directory'} junction before writes`, t => {
    const temporary = mkdtempSync(join(tmpdir(), 'kdl-4a-linked-path-fictional-'));
    const target = join(temporary, 'fictional-private-target'), link = join(temporary, 'fictional-linked-state');
    mkdirSync(target);
    const sentinel = join(target, 'fictional-unchanged.txt'), contents = 'Fictional path-guard fixture. No real classroom data.';
    writeFileSync(sentinel, contents, { flag: 'wx' });
    try {
      // Windows junctions are actual reparse points and normally need no symbolic
      // link privilege. Unix uses the equivalent genuine directory symlink.
      symlinkSync(target, link, process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) {
      if (['EPERM', 'EACCES', 'ENOTSUP'].includes(error.code)) {
        t.skip(`Operating system refused a genuine directory link: ${error.code}. No mock was substituted.`);
        return;
      }
      throw error;
    }
    assert.equal(lstatSync(link).isSymbolicLink(), true, 'The fixture must be a genuine junction/symlink.');
    const directory = nested ? join(link, 'fictional-nested-state') : link, calls = [];
    let unexpectedStore;
    try {
      assert.throws(() => { unexpectedStore = factory.open(directory, calls); }, error => error.code === factory.code);
    } finally { unexpectedStore?.close(); }
    assert.deepEqual(calls, [], 'Reject the linked path before member or material access.');
    assert.deepEqual(readdirSync(target), ['fictional-unchanged.txt']);
    assert.equal(readFileSync(sentinel, 'utf8'), contents);
    assert.equal(existsSync(join(target, 'fictional-nested-state')), false);
  });
}
