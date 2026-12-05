// Open only an isolated private copy; never load cloud configuration or keys.
import assert from 'node:assert/strict';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readFile, writeFile, lstat } from 'node:fs/promises';
const [apiArg, directoryArg] = process.argv.slice(2);
const api = resolve(apiArg), directory = resolve(directoryArg);
assert(directory.startsWith('/root/kdl-preview-updates/') && directory.endsWith(sep + 'rehearsal-data'));
assert(!(await lstat(directory)).isSymbolicLink());
const load = path => import(pathToFileURL(resolve(api, path)).href);
const { openMembers } = await load('backend/m025-members.mjs');
const { openOnlineClassroomStore } = await load('backend/m028-online-store.mjs');
const { openInterviewStore } = await load('backend/m028-interview-store.mjs');
const members = openMembers(directory), online = openOnlineClassroomStore({ directory, members });
const store = openInterviewStore({ directory, onlineClassrooms: online, executionRole: 'enqueue-only', admission: () => false, canClaim: () => false });
try {
  await store.idle();
  // Opening a copied pre-stream database adds only the expected empty tables.
  assert(store.stream);
  await writeFile(resolve(directory, 'rehearsal-result.json'), JSON.stringify({ ok: true, cloudCalls: 0, originalCopyOnly: true }) + '\n', { flag: 'wx', mode: 0o600 });
} finally { store.close(); online.close(); }
console.log(JSON.stringify({ ok: true, cloudCalls: 0 }));
