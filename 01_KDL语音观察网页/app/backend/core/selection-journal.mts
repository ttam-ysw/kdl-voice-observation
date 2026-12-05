import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { DatabaseSync } from 'node:sqlite';
import type { OnlineState, StoredClassroom, StateRead } from '../types/online-store.ts';
import type { SelectionView, SelectionPatch, SelectionSnapshot, SelectionChanges, SelectionDelta } from '../../contracts/selection-sync-contracts.ts';

const protocol = 'kdl.online.selection-sync.v1' as const;
const retention = 4096;
const canonical = (value: unknown): string => JSON.stringify(value, (_key, item: unknown) => item && typeof item === 'object' && !Array.isArray(item)
  ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
interface JournalRow { class_id: string; generation: string; cursor: number; revision: number; view: string }
function view(state: OnlineState, classroom: StoredClassroom): SelectionView {
  const { id, title, visibility, status, plannedStartAt, plannedEndAt, indicatorIds, createdBy, createdAt, closeRequestedAt } = classroom;
  return structuredClone({ classroom: { id, title, visibility, status, plannedStartAt, plannedEndAt, indicatorIds, createdBy, createdAt, closeRequestedAt },
    students: classroom.students, members: classroom.members, assignments: classroom.assignments, handoffs: classroom.handoffs,
    profiles: classroom.members.map(({ memberId }) => { const role = state.roles.find(row => row.memberId === memberId);
      return { id: memberId, displayName: role?.displayName ?? memberId, role: role?.role ?? 'observer' }; }) });
}
function delta<T>(before: T[], after: T[], key: (row: T) => string): SelectionDelta<T> | undefined {
  const previous = new Map(before.map(row => [key(row), canonical(row)])), current = new Set(after.map(key));
  const upsert = after.filter(row => previous.get(key(row)) !== canonical(row)), remove = [...previous.keys()].filter(id => !current.has(id));
  return upsert.length || remove.length ? { upsert, remove } : undefined;
}
function diff(before: SelectionView, after: SelectionView): SelectionPatch['changes'] {
  const changes: SelectionPatch['changes'] = {};
  if (canonical(before.classroom) !== canonical(after.classroom)) changes.classroom = after.classroom;
  const students = delta(before.students, after.students, row => row.id), members = delta(before.members, after.members, row => row.memberId);
  const assignments = delta(before.assignments, after.assignments, row => row.studentId), handoffs = delta(before.handoffs, after.handoffs, row => row.id);
  const profiles = delta(before.profiles, after.profiles, row => row.id);
  if (students) changes.students = students; if (members) changes.members = members; if (assignments) changes.assignments = assignments;
  if (handoffs) changes.handoffs = handoffs; if (profiles) changes.profiles = profiles;
  return changes;
}

/** Auxiliary tables in the original classroom database. All mutations are called
 * inside its existing admitted BEGIN IMMEDIATE transaction, including pruning. */
export function createSelectionJournal(database: DatabaseSync) {
  // A cold restore is required to use a fresh directory. Bind the stream to
  // that database location so an old client's cursor cannot describe a later
  // divergent branch after restore. Expose only a digest, never the path.
  const location = String(database.location());
  let recoveryIdentity = '';
  const receiptPath = resolve(dirname(location), '..', 'restore-receipt.json');
  try {
    const info = lstatSync(receiptPath);
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1 || info.size > 16384) throw Error('SELECTION_RESTORE_IDENTITY_INVALID');
    const receipt: unknown = JSON.parse(readFileSync(receiptPath, 'utf8'));
    if (!receipt || typeof receipt !== 'object' || !('schema' in receipt) || receipt.schema !== 'kdl.collection.consistent-restore.v1') throw Error('SELECTION_RESTORE_IDENTITY_INVALID');
    if ('selectionStreamGeneration' in receipt) {
      if (typeof receipt.selectionStreamGeneration !== 'string' || !/^[a-f0-9-]{36}$/.test(receipt.selectionStreamGeneration)) throw Error('SELECTION_RESTORE_IDENTITY_INVALID');
      recoveryIdentity = receipt.selectionStreamGeneration;
    } else recoveryIdentity = createHash('sha256').update(JSON.stringify(receipt)).digest('hex'); // Explicit compatibility with a pre-sync cold restore.
  } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error; }
  const namespace = createHash('sha256').update((process.platform === 'win32' ? location.toLowerCase() : location) + '\n' + recoveryIdentity).digest('hex').slice(0, 16);
  const listeners = new Set<() => void>();
  function row(classId: string) {
    // A pure open, read or receipt replay of an older database is read-only.
    // Recheck the schema so another admitted process can initialize the journal
    // and a rolled-back first write never leaves a cached "created" flag.
    const tables = database.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name IN ('online_selection_heads','online_selection_events')").all();
    if (!tables.length) return undefined;
    if (tables.length !== 2) throw Error('SELECTION_JOURNAL_SCHEMA_INCOMPLETE');
    return database.prepare('SELECT class_id,generation,cursor,revision,view FROM online_selection_heads WHERE class_id=?').get(classId) as unknown as JournalRow | undefined;
  }
  function record(before: OnlineState, after: OnlineState, workspaceRevision: number) {
    // This method runs only inside the original admitted business transaction.
    // First-write DDL therefore commits or rolls back with the original state,
    // receipt and events; workers and readonly clients never migrate on open.
    database.exec(`CREATE TABLE IF NOT EXISTS online_selection_heads (
      class_id TEXT PRIMARY KEY, generation TEXT NOT NULL, cursor INTEGER NOT NULL, revision INTEGER NOT NULL, view TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS online_selection_events (
      class_id TEXT NOT NULL, cursor INTEGER NOT NULL, generation TEXT NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY(class_id,cursor));`);
    const save = database.prepare('INSERT INTO online_selection_heads(class_id,generation,cursor,revision,view) VALUES (?,?,?,?,?) ON CONFLICT(class_id) DO UPDATE SET generation=excluded.generation,cursor=excluded.cursor,revision=excluded.revision,view=excluded.view');
    const append = database.prepare('INSERT INTO online_selection_events(class_id,cursor,generation,data) VALUES (?,?,?,?)');
    const prune = database.prepare('DELETE FROM online_selection_events WHERE class_id=? AND cursor<=?');
    for (const classroom of after.classes) {
      const next = view(after, classroom), encoded = canonical(next), previousClass = before.classes.find(item => item.id === classroom.id), stored = row(classroom.id);
      // Uninstrumented writers invalidate the generation instead of fabricating
      // a history across the gap. The new generation starts from committed state.
      if (!stored || !stored.generation.startsWith(namespace + '-') || !previousClass || stored.view !== canonical(view(before, previousClass))) {
        prune.run(classroom.id, Number.MAX_SAFE_INTEGER);
        save.run(classroom.id, namespace + '-' + randomUUID(), 0, 0, encoded); continue;
      }
      if (stored.view === encoded) continue;
      const patch: SelectionPatch = { protocol, classId: classroom.id, streamGeneration: stored.generation,
        cursor: stored.cursor + 1, baseSelectionRevision: stored.revision, selectionRevision: stored.revision + 1, workspaceRevision,
        changes: diff(JSON.parse(stored.view) as SelectionView, next) };
      append.run(classroom.id, patch.cursor, stored.generation, JSON.stringify(patch));
      save.run(classroom.id, stored.generation, patch.cursor, patch.selectionRevision, encoded);
      prune.run(classroom.id, patch.cursor - retention);
    }
  }
  function snapshot(value: StateRead, classroom: StoredClassroom): SelectionSnapshot {
    const current = view(value.state, classroom), stored = row(classroom.id), encoded = canonical(current);
    const tracked = stored !== undefined && stored.generation.startsWith(namespace + '-') && stored.view === encoded;
    return { protocol, classId: classroom.id, streamGeneration: tracked ? stored.generation : 'legacy-' + namespace + '-' + createHash('sha256').update(encoded).digest('hex'),
      cursor: tracked ? stored.cursor : 0, selectionRevision: tracked ? stored.revision : 0, workspaceRevision: value.revision,
      view: current, calibration: tracked ? 'journal' : 'legacy' };
  }
  function changes(value: StateRead, classroom: StoredClassroom, generation: string, cursor: number): SelectionChanges {
    const snap = snapshot(value, classroom), { view: _view, calibration, ...clock } = snap;
    const reason = generation !== snap.streamGeneration ? 'generation' : cursor > snap.cursor ? 'cursor'
      : cursor < Math.max(0, snap.cursor - retention) ? 'retention' : undefined;
    if (reason) return { ...clock, reset: true, reason, patches: [], more: false };
    if (calibration === 'legacy') return { ...clock, reset: false, patches: [], more: false };
    const rows = database.prepare('SELECT data FROM online_selection_events WHERE class_id=? AND generation=? AND cursor>? ORDER BY cursor LIMIT 32').all(classroom.id, generation, cursor);
    const patches = rows.map(item => JSON.parse(String(item.data)) as SelectionPatch);
    if (cursor < snap.cursor && (!patches.length || patches[0]!.cursor !== cursor + 1)) return { ...clock, reset: true, reason: 'retention', patches: [], more: false };
    return { ...clock, reset: false, patches, more: (patches.at(-1)?.cursor ?? cursor) < snap.cursor };
  }
  return { record, snapshot, changes, notify() { for (const listener of listeners) { try { listener(); } catch {} } },
    subscribe(listener: () => void) { listeners.add(listener); return () => { listeners.delete(listener); }; },
    close() { listeners.clear(); } };
}
