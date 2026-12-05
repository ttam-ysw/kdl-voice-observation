// Storage-only types. Public/browser wire types stay in collection-contracts.ts.
import type { Material } from '../../contracts/collection-contracts.ts';
import type { SharedStorePort } from './collection-api.ts';
import type { MaterialContext } from './online-store.ts';

export interface SharedClassroomPort {
  materialContext(actor: string, classId: string): MaterialContext;
}
export interface SharedStoreOptions {
  directory?: string; onlineClassrooms?: SharedClassroomPort; now?: () => number;
}
export interface SharedMaterialRow {
  capture_id: string; class_id: string; author_id: string; source_key: string;
  metadata: string; audio: Uint8Array | null; source_signature: string;
}
export interface SharedMetadataRow { metadata: string }
export interface SharedRevisionReceiptRow { signature: string }
// The stored metadata and public clone currently use the same format. This
// alias describes that format; it does not validate a JSON/database boundary.
export type StoredMaterial = Material;
export type SharedFields<Allowed extends string, Required extends Allowed> =
  Partial<Record<Allowed, unknown>> & Record<Required, unknown>;
export interface SharedMaterialStore extends SharedStorePort { close(): void }
