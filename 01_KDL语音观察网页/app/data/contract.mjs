import validate from './generated/schema.mjs';
import { validateLocalInvariants, validateSnapshotTransition } from './generated/invariants.mjs';
import validate14 from './generated/v14/observation-local.mjs';
import { validateLocalInvariants as invariants14 } from './generated/v14/invariants.mjs';
import { DataError, same } from './value.mjs';
export function checkSnapshot(snapshot, previous = null, { allowExport = false } = {}) {
  const extended = snapshot?.schemaVersion === '1.4';
  const schema = extended ? validate14 : validate;
  if (!schema(snapshot)) {
    const error = new DataError('SCHEMA_INVALID'); error.details = structuredClone(schema.errors ?? []); throw error;
  }
  const invariantErrors = (extended ? invariants14 : validateLocalInvariants)(snapshot);
  if (invariantErrors.length) {
    const error = new DataError('INVARIANT_INVALID'); error.details = structuredClone(invariantErrors); throw error;
  }
  if (previous && previous.schemaVersion !== snapshot.schemaVersion) throw new DataError('EXISTING_SCHEMA_VERSION_CHANGED');
  if (previous && validateSnapshotTransition(previous, snapshot).length) throw new DataError('IMMUTABLE_EVIDENCE_CHANGED');
  if (previous) {
    // Observation commands still cannot mutate export/cleanup state. M016's
    // dedicated ledger service opts into the already accepted export schema,
    // while retention remains outside the current goal.
    const protectedKeys = allowExport ? ['retentionRuntime'] : ['exportManifest', 'exportRuntime', 'retentionRuntime'];
    for (const key of protectedKeys) {
      if (!same(previous[key], snapshot[key])) throw new DataError('OUT_OF_SCOPE_TRANSITION');
    }
  }
  return snapshot;
}
