import { chmod, lstat } from 'node:fs/promises';
import { isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { ensureNoLinks } from '../../scripts/files.mjs';

const fail = (code: string) => Object.assign(new Error(code), { code });
const within = (root: string, target: string) => {
  const suffix = relative(root, target);
  return !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep);
};

export interface BackgroundLease {
  readonly path: string;
  readonly held: boolean;
  release(): void;
}

/** A new private coordination file, never a migration of a business database. */
export async function validateBackgroundDirectory(directory: string, publicDirectory?: string): Promise<string> {
  if (typeof directory !== 'string' || !isAbsolute(directory) || /[\0\r\n]/.test(directory)) throw fail('DEPLOYMENT_TASK_STATE_INVALID');
  const path = resolve(directory);
  if (publicDirectory && (within(resolve(publicDirectory), path) || within(path, resolve(publicDirectory)))) throw fail('DEPLOYMENT_TASK_PATH_ISOLATION_REQUIRED');
  try {
    await ensureNoLinks(parse(path).root, path);
    if (!(await lstat(path)).isDirectory()) throw Error();
  } catch { throw fail('DEPLOYMENT_TASK_STATE_INVALID'); }
  return path;
}

/** BEGIN IMMEDIATE remains open for the executor lifetime; no PID/TTL takeover. */
export async function acquireBackgroundLease({ directory, publicDirectory }: { directory: string; publicDirectory?: string }): Promise<BackgroundLease> {
  const root = await validateBackgroundDirectory(directory, publicDirectory);
  const path = resolve(root, '.collection-task-owner.sqlite');
  try {
    for (const suffix of ['', '-journal', '-wal', '-shm']) {
      await ensureNoLinks(parse(path).root, path + suffix, { allowMissing: true });
      try { if (!(await lstat(path + suffix)).isFile()) throw Error(); }
      catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
    }
  } catch { throw fail('DEPLOYMENT_TASK_LEASE_INVALID'); }
  let database: DatabaseSync | undefined;
  try {
    database = new DatabaseSync(path);
    await chmod(path, 0o600);
    database.exec('PRAGMA busy_timeout=0; BEGIN IMMEDIATE');
  } catch (error) {
    database?.close();
    if (/locked|busy/i.test((error as Error).message)) throw fail('DEPLOYMENT_TASK_EXECUTOR_BUSY');
    throw fail('DEPLOYMENT_TASK_LEASE_INVALID');
  }
  let held = true;
  return { path, get held() { return held; }, release() {
    if (!held) return;
    held = false;
    try { database!.exec('ROLLBACK'); } finally { database!.close(); database = undefined; }
  } };
}
