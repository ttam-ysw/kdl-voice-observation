import { requireState as need, identifier } from '../../../data/value.mjs';
import type { NavigationValue } from './storage-repository-types.ts';

/** Original navigation checks, separate from either version-one store owner.
 * Other stored extensions remain intact; validation never invents an intent. */
export function checkNavigation(value: unknown): NavigationValue {
  const row = value as NavigationValue | null | undefined;
  need(row && Number.isSafeInteger(row.revision) && row.revision >= 0, 'LOCATION_INVALID');
  if (row.currentId === null) { need(row.intent === null && row.revision === 0, 'LOCATION_INVALID'); return row; }
  identifier(row.currentId);
  const intent = row.intent;
  need(intent && intent.id === row.currentId && typeof intent.resumed === 'boolean' && (intent.created === undefined || typeof intent.created === 'boolean'), 'LOCATION_INVALID');
  for (const key of ['id', 'createOperation', 'startOperation']) identifier(intent[key]);
  need(intent.fields && ['observer', 'target'].every(key => typeof intent.fields[key] === 'string' && intent.fields[key]!.trim().length > 0), 'LOCATION_INVALID');
  return row;
}
