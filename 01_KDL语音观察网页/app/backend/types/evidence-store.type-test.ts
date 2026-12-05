import type { openEvidenceStore } from '../m028-evidence-store.mjs';
import type { dispatchEvidenceRequest } from '../m028-evidence-api.mjs';
import type { EvidenceStore, StoredBundle, EvidenceJob, EvidencePayloadRow } from './evidence-store.ts';
import type { EvidenceBundle as VueEvidenceBundle } from '../../frontend-pilot/src/contracts.ts';
type Assert<T extends true> = T;
type IsAny<T> = 0 extends (1 & T) ? true : false;
type IsUnknown<T> = IsAny<T> extends true ? false : unknown extends T ? true : false;
type StoreMatchesPort = Assert<ReturnType<typeof openEvidenceStore> extends EvidenceStore ? true : false>;
type InputRemainsUnknown = Assert<IsUnknown<Parameters<ReturnType<typeof openEvidenceStore>['revise']>[2]>>;
type ClassificationInputRemainsUnknown = Assert<IsUnknown<Parameters<ReturnType<typeof openEvidenceStore>['classify']>[2]>>;
type SourceIsTyped = Assert<IsAny<EvidenceJob['source']> extends false ? true : false>;
type UnitsAreTyped = Assert<IsAny<NonNullable<StoredBundle['current']>['units'][number]> extends false ? true : false>;
type DispatchIsTyped = Assert<IsAny<ReturnType<typeof dispatchEvidenceRequest>> extends false ? true : false>;
declare const bundle: StoredBundle;
// Vue reads these fields after its own runtime checks. Preserve their wire shape.
const vueProjection: Pick<VueEvidenceBundle, 'materialId' | 'status'> = bundle;
// @ts-expect-error An absent current batch cannot be treated as saved evidence.
const missingCurrent: string = bundle.current.id;
// @ts-expect-error Database JSON is text; decoding is an explicit persistence boundary.
const payloadAsBundle: StoredBundle = (null as unknown as EvidencePayloadRow).payload;
// @ts-expect-error A public job's source version is numeric, not the source hash.
const wrongVersion: string = bundle.jobs[0].sourceVersion;
// @ts-expect-error The full source cannot be replaced by a material version number.
const wrongSource: EvidenceJob['source'] = 2;
void [vueProjection, missingCurrent, payloadAsBundle, wrongVersion, wrongSource];
export type { StoreMatchesPort, InputRemainsUnknown, ClassificationInputRemainsUnknown, SourceIsTyped, UnitsAreTyped, DispatchIsTyped };
