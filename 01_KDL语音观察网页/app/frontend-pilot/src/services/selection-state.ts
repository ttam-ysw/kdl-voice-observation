import { ApiError, classroom, object } from '../contracts.ts';
import type { SelectionSnapshot, SelectionView, SelectionPatch, SelectionClock } from '../../../contracts/selection-sync-contracts.ts';

const protocol = 'kdl.online.selection-sync.v1';
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_-]{0,159}$/.test(value);
const counter = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const reject = (): never => { throw new ApiError('学生分工来源或版本无法核对，正在重新读取。', 0, 'SELECTION_SYNC_INVALID'); };
function keys(value: Record<string, unknown>, allowed: string[]) { if (Object.keys(value).some(key => !allowed.includes(key))) reject(); }
export function selectionClock(value: unknown, classId: string): SelectionClock {
  if (!object(value) || value.protocol !== protocol || value.classId !== classId || !id(value.classId)
    || typeof value.streamGeneration !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(value.streamGeneration)
    || !counter(value.cursor) || !counter(value.selectionRevision) || !counter(value.workspaceRevision)) return reject();
  return value as unknown as SelectionClock;
}
function validateView(value: unknown, classId: string): SelectionView {
  if (!object(value)) return reject();
  keys(value, ['classroom','students','members','assignments','handoffs','profiles']);
  if (!object(value.classroom)) return reject();
  keys(value.classroom, ['id','title','visibility','status','plannedStartAt','plannedEndAt','indicatorIds','createdBy','createdAt','closeRequestedAt']);
  for (const key of ['students','members','assignments','handoffs','profiles']) if (!Array.isArray(value[key]) || !value[key].every(object)) reject();
  classroom({ ...value.classroom, students: value.students, members: value.members, assignments: value.assignments,
    handoffs: value.handoffs, captureLeases: [] }, classId);
  const profiles = value.profiles as Record<string, unknown>[];
  if (profiles.some(row => !id(row.id) || typeof row.displayName !== 'string' || !['admin','observer'].includes(String(row.role)))
    || new Set(profiles.map(row => row.id)).size !== profiles.length) reject();
  return value as unknown as SelectionView;
}
export function validateSelectionSnapshot(value: unknown, classId: string): SelectionSnapshot {
  selectionClock(value, classId);
  if (!object(value) || !['journal','legacy'].includes(String(value.calibration))) return reject();
  validateView(value.view, classId);
  return value as unknown as SelectionSnapshot;
}
export function applySelectionPatch(previous: SelectionSnapshot, value: unknown): SelectionSnapshot {
  const clock = selectionClock(value, previous.classId);
  if (clock.streamGeneration !== previous.streamGeneration || !object(value) || value.baseSelectionRevision !== previous.selectionRevision
    || clock.selectionRevision !== previous.selectionRevision + 1 || clock.cursor !== previous.cursor + 1
    || clock.workspaceRevision < previous.workspaceRevision || !object(value.changes)) return reject();
  const view = JSON.parse(JSON.stringify(previous.view)) as SelectionView, changes = value.changes;
  keys(changes, ['classroom','students','members','assignments','handoffs','profiles']);
  if (changes.classroom !== undefined) view.classroom = changes.classroom as SelectionView['classroom'];
  for (const [collection, key] of [['students','id'], ['members','memberId'], ['assignments','studentId'], ['handoffs','id'], ['profiles','id']] as const) {
    const change = changes[collection]; if (change === undefined) continue;
    if (!object(change)) return reject(); keys(change, ['upsert','remove']);
    if (!Array.isArray(change.upsert) || !change.upsert.every(item => object(item) && id(item[key]))
      || !Array.isArray(change.remove) || !change.remove.every(id)) return reject();
    const upsert = change.upsert as Record<string, unknown>[], removed = change.remove as string[];
    if (new Set(upsert.map(row => row[key])).size !== upsert.length || new Set(removed).size !== removed.length
      || upsert.some(row => removed.includes(String(row[key])))) reject();
    const records = view[collection] as unknown as Record<string, unknown>[];
    const updates = new Map(upsert.map(row => [String(row[key]), row]));
    const next = records.filter(row => !removed.includes(String(row[key]))).map(row => {
      const updated = updates.get(String(row[key])); updates.delete(String(row[key])); return updated ?? row;
    });
    next.push(...updates.values());
    (view as unknown as Record<string, unknown>)[collection] = next;
  }
  validateView(view, previous.classId);
  return { protocol: clock.protocol, classId: clock.classId, streamGeneration: clock.streamGeneration, cursor: clock.cursor,
    selectionRevision: clock.selectionRevision, workspaceRevision: clock.workspaceRevision, view, calibration: 'journal' };
}
export type { SelectionSnapshot, SelectionPatch };
