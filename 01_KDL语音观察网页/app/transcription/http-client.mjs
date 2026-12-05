export class TransportError extends Error {
  constructor(code, outcome = 'unknown') { super(code); this.code = code; this.outcome = outcome; }
}
export function createTranscriptionClient({ fetcher = globalThis.fetch, timeoutMs = 10000 } = {}) {
  let access = null;
  async function request(path, { method = 'GET', body, type } = {}) {
    const abort = new AbortController(), timer = setTimeout(() => abort.abort(), timeoutMs);
    try {
      const response = await fetcher(path, { method, credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal: abort.signal,
        headers: { 'x-kdl-request': '1', ...(access ? { 'x-kdl-page': access.pageNonce } : {}), ...(type ? { 'Content-Type': type } : {}) }, body });
      if (Number(response.headers.get('content-length')) > 270000) throw new TransportError('INVALID_RESPONSE');
      const reader = response.body.getReader(), chunks = []; let size = 0;
      while (true) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > 270000) { await reader.cancel(); throw new TransportError('INVALID_RESPONSE'); } chunks.push(value); }
      const bytes = new Uint8Array(size); let offset = 0; for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
      const value = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
      if (!response.ok || value.ok !== true) throw new TransportError(value.error?.code ?? 'INVALID_RESPONSE', value.error?.outcome);
      return value;
    } catch (error) { if (error instanceof TransportError) throw error; throw new TransportError('CONNECTION_UNKNOWN'); }
    finally { clearTimeout(timer); }
  }
  return {
    async connect(sessionId, createdAt) {
      const value = await request('/api/m014/connect', { method: 'POST', type: 'application/json', body: JSON.stringify({ sessionId, createdAt }) });
      access = value.ready ? value : null; return value;
    },
    reserve: metadata => request('/api/v1/asr/jobs', { method: 'POST', type: 'application/json', body: JSON.stringify(metadata) }).then(v => v.job),
    upload: (ticket, bytes, mimeType) => request(`/api/v1/asr/jobs/${ticket}/audio`, { method: 'PUT', body: bytes, type: mimeType }).then(v => v.job),
    query: ticket => request(`/api/v1/asr/jobs/${ticket}`).then(v => v.job),
    recover: (ticket, metadata) => request('/api/m014/recover', { method: 'POST', type: 'application/json', body: JSON.stringify({ ticket, metadata }) }).then(v => v.job),
    cancel: ticket => request(`/api/v1/asr/jobs/${ticket}`, { method: 'DELETE' }).then(v => v.job),
  };
}
