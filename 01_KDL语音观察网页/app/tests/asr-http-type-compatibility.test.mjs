import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { PassThrough } from 'node:stream';
import * as current from '../adapters/asr-http.mjs';

const expected = 'aad19277577c83b4acc7cfa558c3c5dda5215431fbe984db8b7fe188a10cdbd5';
const beforePath = process.env.KDL_ASR_HTTP_PRE_TYPES_SOURCE;
const requirements = { skip: beforePath ? false : 'KDL_ASR_HTTP_PRE_TYPES_SOURCE is required for pre-types comparison' };
async function original() {
  const bytes = readFileSync(beforePath);
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expected);
  const base = pathToFileURL(resolve('adapters/asr-http.mjs'));
  const source = bytes.toString('utf8').replace(/from '([.][^']+)'/g,
    (_all, relative) => `from '${new URL(relative, base).href}'`);
  return import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
}
function result(fn) {
  try { return { value: fn() }; }
  catch (error) { return { error: { code: error.code, status: error.status, outcome: error.outcome } }; }
}
const incoming = patch => ({ rawHeaders: ['Host', '127.0.0.1:4174'],
  headers: { host: '127.0.0.1:4174' }, url: '/api/v1/asr/jobs', ...patch });

test('ASR HTTP boundaries and unknown JSON parsing retain pre-types outcomes', requirements, async () => {
  const before = await original();
  for (const input of [incoming(), incoming({ url: '/api/v1/asr/jobs?token=x' }),
    incoming({ url: undefined }), incoming({ headers: { host: 'remote.example' } }),
    incoming({ headers: { host: '127.0.0.1:4174', origin: 'https://other.example' } }),
    incoming({ rawHeaders: ['Host','127.0.0.1:4174','host','127.0.0.1:4174'] }),
    incoming({ headers: { host: '127.0.0.1:4174', 'transfer-encoding': 'chunked' } })])
    assert.deepEqual(result(() => current.boundary(input,4174)), result(() => before.boundary(input,4174)));
  for (const length of [undefined, '0', '32', '01', '-1', '4.2', '999999999', ['32'], ['1','2']]) {
    const input = incoming({ headers: { 'content-length': length } });
    assert.deepEqual(result(() => current.bodyLength(input,1024)), result(() => before.bodyLength(input,1024)));
    assert.deepEqual(result(() => current.noBody(input)), result(() => before.noBody(input)));
  }
  for (const bytes of ['{"sessionId":"fictional"}', 'null', '32', '[1,2]', '{"x":1,"x":2}',
    '{"x":1,"\\u0078":2}', '{', Buffer.from([0xff,0xfe])].map(x=>Buffer.isBuffer(x)?x:Buffer.from(x)))
    assert.deepEqual(result(()=>current.metadataJson(bytes)),result(()=>before.metadataJson(bytes)));
});

test('ASR raw body readers preserve binary copies, length failures and deadlines', requirements, async () => {
  const before = await original();
  async function exercise(module, mode) {
    const request = new PassThrough(); request.aborted = false;
    const source = Buffer.from([1,2,3,4]);
    const promise = module.readBody(request,4, mode==='timeout'?10:1000);
    if (mode==='success') request.end(source);
    if (mode==='short') request.end(source.subarray(0,2));
    if (mode==='long') request.end(Buffer.alloc(5,8));
    if (mode==='abort') request.emit('aborted');
    try { const bytes = await promise; return { bytes: [...bytes], source: [...source] }; }
    catch (error) { return { code:error.code, outcome:error.outcome, source:[...source] }; }
    finally { request.destroy(); }
  }
  for (const mode of ['success','short','long','abort','timeout'])
    assert.deepEqual(await exercise(current,mode),await exercise(before,mode));
});
