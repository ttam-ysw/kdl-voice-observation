// Existing PCM must remain exportable after either candidate or compatible rollback.
// Only private database copies are opened; no provider configuration is loaded.
import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { lstat, writeFile } from 'node:fs/promises';
import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
const [apiArg, directoryArg] = process.argv.slice(2), api = resolve(apiArg), directory = resolve(directoryArg);
assert(directory.startsWith('/root/kdl-preview-updates/') && directory.endsWith(sep + 'rehearsal-data'));
assert(!(await lstat(directory)).isSymbolicLink());
const load = path => import(pathToFileURL(resolve(api, path)).href);
const { openMembers } = await load('backend/m025-members.mjs');
const { openOnlineClassroomStore } = await load('backend/m028-online-store.mjs');
const { openInterviewStore } = await load('backend/m028-interview-store.mjs');
const online = openOnlineClassroomStore({ directory, members: openMembers(directory) });
const store = openInterviewStore({ directory, onlineClassrooms: online, executionRole: 'enqueue-only', admission: () => false, canClaim: () => false });
const db = new DatabaseSync(resolve(directory, 'online-interviews.sqlite'), { readOnly: true });
let segments = 0, samples = 0;
try {
  await store.idle();
  const ranges = db.prepare('SELECT interview_id,segment_id,MIN(start_sample) AS first,MAX(start_sample+sample_count) AS last FROM interview_stream_blocks GROUP BY interview_id,segment_id').all();
  assert(ranges.length > 0);
  for (const range of ranges) {
    const interview = db.prepare('SELECT author_id,class_id FROM interviews WHERE id=?').get(range.interview_id);
    const binding = { actor: interview.author_id, classId: interview.class_id, interviewId: range.interview_id };
    const expected = createHash('sha256');
    for (const block of db.prepare('SELECT pcm FROM interview_stream_blocks WHERE interview_id=? AND segment_id=? ORDER BY start_sample').iterate(range.interview_id, range.segment_id)) expected.update(block.pcm);
    const exported = store.stream.exportAudio(binding, range.segment_id, range.first, range.last), actual = createHash('sha256');
    let header = true, bytes = 0;
    for await (const chunk of exported.bytes) {
      if (header) { assert.equal(chunk.byteLength, 44); assert.equal(Buffer.from(chunk).subarray(0,4).toString(), 'RIFF'); header = false; }
      else { actual.update(chunk); bytes += chunk.byteLength; }
    }
    assert.equal(actual.digest('hex'), expected.digest('hex'));
    assert.equal(bytes, (range.last-range.first)*2); assert.equal(exported.byteLength, bytes+44);
    segments++; samples += bytes/2;
  }
  await writeFile(resolve(directory, 'rehearsal-result.json'), JSON.stringify({ ok: true, cloudCalls: 0, originalCopyOnly: true, segments, samples })+'\n', { flag:'wx', mode:0o600 });
} finally { db.close(); store.close(); online.close(); }
console.log(JSON.stringify({ ok:true, cloudCalls:0, segments, samples }));
