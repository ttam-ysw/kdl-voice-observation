import test from 'node:test';
import assert from 'node:assert/strict';
import { createJobManager } from '../../backend/asr/jobs.mjs';
import { TEAM_LIMITS } from '../../backend/m025-server.mjs';
import { AsrError } from '../../backend/asr/contract.mjs';
import { config, metadata, until } from '../m013/helpers.mjs';

test('one member cannot monopolize both slots; queued revocation and expiry prevent provider dispatch', async () => {
  const held = [], started = []; let allowed = true;
  const manager = createJobManager({ configuration: config(), team: true, limits: { ...TEAM_LIMITS, concurrency: 2 },
    validateAudio: async bytes => ({ bytes: Buffer.from(bytes), evidence: {} }),
    beforeDispatch(owner) { if (!allowed || owner === 'revoked') throw new AsrError('ASR_DISABLED'); },
    transcribe: async audio => { started.push(audio.bytes[0]); return new Promise(resolve => held.push(resolve)); } });
  try {
    function add(owner, value) { const bytes = Buffer.alloc(32, value), job = manager.reserve(metadata(manager.instanceId, bytes), owner); manager.submit(job.ticket, bytes); return job; }
    add('A', 1); add('A', 2); add('A', 3);
    assert.throws(() => add('A', 4), { code: 'BUSY' });
    add('B', 5); const revoked = add('revoked', 6), expires = add('C', 7);
    await until(() => started.length === 2); assert.deepEqual(started, [1,5]);
    allowed = false; for (const resolve of held) resolve({ text: '虚构测试' });
    await until(() => manager.stats().active === 0 && manager.stats().queued === 0);
    assert.deepEqual(started, [1,5]);
    assert.equal(manager.query(revoked.ticket).error.code, 'ASR_DISABLED');
    assert.equal(manager.query(expires.ticket).error.code, 'ASR_DISABLED');
  } finally { manager.close(); }
});
