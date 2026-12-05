import { createWriteStream, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

// This file receives only the manager's allowlisted statistics, never raw results.
/** @param {string} path @returns {import('../types/asr-jobs.ts').ProgressLog} */
export function createProgressLog(path) {
  mkdirSync(dirname(path), { recursive: true });
  const stream = createWriteStream(path, { flags: 'a', encoding: 'utf8' });
  const run = randomUUID().slice(0, 8);
  let failed = false, dropped = 0;
  stream.on('error', () => { failed = true; console.error('M021_MONITOR_WRITE_FAILED'); });
  /** @param {import('../types/asr-jobs.ts').ProgressLogEvent} event */
  function write(event) {
    if (failed) return;
    if (stream.writableLength > 1024 * 1024) { dropped++; return; }
    stream.write(JSON.stringify({ kind: 'asr-progress', at: new Date().toISOString(), run, ...event, dropped }) + '\n');
    dropped = 0;
  }
  write({ stage: 'monitor-started' });
  return { observer: entry => metric => write({ entry, ...metric }), close: () => new Promise(done => stream.end(done)) };
}
