// Bound upstream bytes while reading, before JSON parsing or persistent storage.
/** @param {Pick<import('./types/classification-providers.ts').ProviderResponse, 'body' | 'text'>} response @param {number} maxBytes @returns {Promise<string>} */
export async function boundedProviderText(response, maxBytes) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw Error('PROVIDER_RESPONSE_LIMIT');
  if (!response.body?.getReader) {
    const text = await response.text();
    if (Buffer.byteLength(text) > maxBytes) throw Error('PROVIDER_RESPONSE_LIMIT');
    return text;
  }
  const reader = response.body.getReader(), chunks = /** @type {Uint8Array[]} */ ([]); let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      size += value.byteLength;
      if (size > maxBytes) throw Error('PROVIDER_RESPONSE_LIMIT');
      chunks.push(value);
    }
    return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks, size));
  } catch (error) { await reader.cancel().catch(() => {}); throw error; }
  finally { reader.releaseLock(); }
}
