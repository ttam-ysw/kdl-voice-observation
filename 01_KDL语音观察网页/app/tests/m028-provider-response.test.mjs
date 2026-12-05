import test from 'node:test';
import assert from 'node:assert/strict';
import { boundedProviderText } from '../backend/m028-provider-response.mjs';
test('stream limit cancels upstream immediately and split UTF-8 stays exact', async () => {
  let cancelled = false, pulls = 0;
  const stream = new ReadableStream({ pull(controller) { pulls++; controller.enqueue(new Uint8Array(1024)); }, cancel() { cancelled = true; } });
  await assert.rejects(boundedProviderText(new Response(stream), 2048), /PROVIDER_RESPONSE_LIMIT/);
  assert.equal(cancelled, true); assert.ok(pulls <= 4);
  const bytes = new TextEncoder().encode('虚构🙂');
  const split = new ReadableStream({ start(c) { for (const byte of bytes) c.enqueue(new Uint8Array([byte])); c.close(); } });
  assert.equal(await boundedProviderText(new Response(split), bytes.length), '虚构🙂');
  await assert.rejects(boundedProviderText(new Response(new Uint8Array([0xff])), 2));
});
