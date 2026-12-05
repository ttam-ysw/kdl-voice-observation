// Privileged local maintenance: imports reviewed supplier evidence, never calls a provider.
// node scripts/reconcile-interview-voiceprint.mjs --input private.json --check|--apply
import { readFileSync, statSync, existsSync, mkdirSync } from 'node:fs';
import { resolve, isAbsolute, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { reconcileInterviewVoiceprintRemoval } from '../backend/core/interview-speech.mjs';
import { withCollectionWrite } from '../backend/core/writer-maintenance.mjs';

function run() {
  const args = process.argv.slice(2);
  if (args.length !== 3 || args[0] !== '--input' || !['--check', '--apply'].includes(args[2])) throw Error('INVALID_ARGUMENTS');
  const bounded = path => { if (statSync(path).size > 1024 * 1024) throw Error('INPUT_TOO_LARGE'); return readFileSync(path, 'utf8'); };
  const input = JSON.parse(bounded(resolve(args[1]))), apply = args[2] === '--apply';
  for (const key of ['directory', 'evidencePath', 'backupPath']) if (typeof input[key] !== 'string' || !isAbsolute(input[key])) throw Error('ABSOLUTE_PATH_REQUIRED');
  const path = resolve(input.directory, 'online-interviews.sqlite');
  if (!existsSync(path)) throw Error('EXISTING_DATABASE_REQUIRED');
  const action = () => {
    const db = new DatabaseSync(path, { readOnly: !apply });
    try {
      db.exec('PRAGMA busy_timeout=5000');
      const evidenceJson = bounded(input.evidencePath);
      const request = { db, now: Date.now(), apply: false, actor: input.actor, profileId: input.profileId,
        originalOperationId: input.originalOperationId, expectedProfileHash: input.expectedProfileHash,
        expectedFeatureHash: input.expectedFeatureHash, evidenceJson, evidenceSha256: input.evidenceSha256 };
      const checked = reconcileInterviewVoiceprintRemoval(request);
      if (!apply || checked.replay) return checked;
      if (existsSync(input.backupPath)) throw Error('BACKUP_ALREADY_EXISTS');
      mkdirSync(dirname(input.backupPath), { recursive: true });
      db.prepare('VACUUM INTO ?').run(input.backupPath);
      // Revalidate all pinned rows in the committing transaction after backup.
      return reconcileInterviewVoiceprintRemoval({ ...request, now: Date.now(), apply: true });
    } finally { db.close(); }
  };
  return apply ? withCollectionWrite(input.directory, action) : action();
}
try { process.stdout.write(JSON.stringify(run()) + '\n'); }
catch (error) { process.stderr.write(JSON.stringify({ error: typeof error?.code === 'string' ? error.code : 'RECONCILIATION_FAILED' }) + '\n'); process.exitCode = 1; }
