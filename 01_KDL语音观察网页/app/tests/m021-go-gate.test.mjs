import test from 'node:test';
import assert from 'node:assert/strict';
import { createM021GoGate } from '../frontend/m021-go-gate.js';
const fields = { observer: '虚构甲', target: '蓝3' };
test('Go requests preparation synchronously, blocks duplicates, enters only after ready', async () => {
  let ready, requests = 0, enters = 0;
  const gate = createM021GoGate({ prepare: () => { requests++; return new Promise(r => { ready = r; }); }, enter: () => enters++ });
  const job = gate.run(fields); assert.equal(requests, 1); assert.equal(enters, 0);
  assert.equal(await gate.run(fields), false); ready(); assert.equal(await job, true); assert.equal(enters, 1); gate.destroy();
});
for (const name of ['NotAllowedError', 'NotReadableError']) test(`${name} stays home and allows successful retry`, async () => {
  let first = true, enters = 0, released = 0; const states = [];
  const gate = createM021GoGate({ prepare: async () => { if (first) { first = false; throw Object.assign(new Error(), { name }); } },
    enter: () => enters++, release: () => released++, onChange: state => states.push(state) });
  assert.equal(await gate.run(fields), false); assert.equal(enters, 0); assert.equal(released, 1);
  assert.equal(states.at(-1).busy, false); assert(states.at(-1).message.includes('Go'));
  assert.equal(await gate.run(fields), true); assert.equal(enters, 1); gate.destroy();
});
test('timeout and late permission never enter; a later Go can retry', async () => {
  let ready, enters = 0;
  const gate = createM021GoGate({ timeoutMs: 10, prepare: () => new Promise(r => { ready = r; }), enter: () => enters++ });
  assert.equal(await gate.run(fields), false); ready(); await Promise.resolve(); assert.equal(enters, 0); assert.equal(gate.busy, false); gate.destroy();
});
test('page interruption aborts pending preparation and ignores its eventual success', async () => {
  let ready, signal, enters = 0;
  const gate = createM021GoGate({ prepare: s => { signal = s; return new Promise(r => { ready = r; }); }, enter: () => enters++ });
  const job = gate.run(fields); gate.cancel(); ready(); assert.equal(await job, false); assert(signal.aborted); assert.equal(enters, 0); gate.destroy();
});
