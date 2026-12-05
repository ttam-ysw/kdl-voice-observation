import { resolve, parse, isAbsolute } from 'node:path';
import { fileURLToPath } from 'node:url';
import { openMembers } from '../backend/m025-members.mjs';
import { ensureNoLinks } from './files.mjs';

/** Explicit offline initialization. Normal server startup never grants a role. */
export async function initializeOnlineAdmin({ directory, memberId }) {
  if (!isAbsolute(directory ?? '') || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(memberId ?? ''))
    throw Error('ONLINE_ADMIN_ARGUMENT_INVALID');
  if (Number(process.versions.node.split('.')[0]) < 24) throw Error('ONLINE_NODE_24_REQUIRED');
  const location = resolve(directory);
  await ensureNoLinks(parse(location).root, location);
  const members = openMembers(location); members.check(); members.active(memberId);
  const { openOnlineClassroomStore } = await import('../backend/m028-online-store.mjs');
  const store = openOnlineClassroomStore({ directory: location, members });
  try { return store.initializeAdmin(memberId); }
  finally { store.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 4 || args[0] !== '--state-dir' || args[2] !== '--member') throw Error('ONLINE_ADMIN_ARGUMENT_INVALID');
    await initializeOnlineAdmin({ directory: args[1], memberId: args[3] });
    console.log(JSON.stringify({ status: 'ONLINE_INITIAL_ADMIN_READY' }));
  } catch (error) {
    console.error(JSON.stringify({ status: 'ONLINE_ADMIN_NOT_CHANGED', code:
      /^ONLINE_[A-Z_]+$/.test(error.code || error.message) ? error.code || error.message : 'ONLINE_ADMIN_INITIALIZATION_FAILED' }));
    process.exitCode = 1;
  }
}
