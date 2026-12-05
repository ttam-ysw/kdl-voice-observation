import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, realpathSync, mkdtempSync, readFileSync, writeFileSync, unlinkSync, rmdirSync } from 'node:fs';
import { isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { tmpdir } from 'node:os';

export type WriterKind = 'legacy-client' | 'offline-device' | 'external-process' | 'managed-browser' | 'managed-runtime';
export type WriterProtocol = 'unmanaged' | 'legacy-bridge-v1' | 'nuxt-fence-v1' | 'collection-writer-v1' | 'sqlite-only';
export interface WriterInventoryParticipant {
  id: string; kind: WriterKind; protocol: WriterProtocol; origin?: string; profileId?: string; resourcePaths?: string[];
}
export interface WriterInventoryReview {
  readonly schema: 'kdl.writer-inventory-review.v1'; readonly operationId: string; readonly epoch: number;
  readonly rosterSha256: string; readonly revision: number; readonly dataNamespace: string; readonly origin: string;
  readonly stateDirectory: string; readonly participants: readonly Readonly<WriterInventoryParticipant>[];
  readonly unresolved: readonly { readonly participantId: string; readonly code: string }[];
}
export interface WriterInventory {
  register(options: { operationId: string; participant: WriterInventoryParticipant }): { revision: number; participant: WriterInventoryParticipant };
  status(): { schema: 'kdl.writer-inventory.v1'; revision: number; participants: WriterInventoryParticipant[]; wholeSystemConsistency: false };
  beginReview(options: { operationId: string; expectedRevision?: number }): WriterInventoryReview;
  inspectReview(options: { operationId: string }): WriterInventoryReview;
  close(): void;
}
type ReviewOwner = { assert(): WriterInventoryReview; enter(): WriterInventoryReview; leave(): void };
const reviews = new WeakMap<object, ReviewOwner>();
const hash = (value: string) => createHash('sha256').update(value).digest('hex');
const canon = (value: unknown): string => JSON.stringify(value);
const kinds: readonly string[] = ['legacy-client', 'offline-device', 'external-process', 'managed-browser', 'managed-runtime'];
const protocols: readonly string[] = ['unmanaged', 'legacy-bridge-v1', 'nuxt-fence-v1', 'collection-writer-v1', 'sqlite-only'];
function fail(code: string): never { throw Object.assign(Error(code), { code }); }
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,159}$/.test(value);
const key = (value: string) => process.platform === 'win32' ? resolve(value).toLowerCase() : resolve(value);
const inside = (root: string, path: string) => { const part = relative(key(root), key(path)); return !isAbsolute(part) && part !== '..' && !part.startsWith('..' + sep); };
function path(value: unknown): string {
  if (typeof value !== 'string' || !isAbsolute(value) || value.includes('\0')) fail('WRITER_INVENTORY_PATH_INVALID');
  const target = resolve(value); let current = parse(target).root;
  for (const part of relative(current, target).split(/[\\/]/).filter(Boolean)) {
    current = resolve(current, part);
    let info: ReturnType<typeof lstatSync>;
    try { info = lstatSync(current); } catch(error) { if((error as NodeJS.ErrnoException).code==='ENOENT')continue; throw error; }
    if (info.isSymbolicLink() || info.isFile() && info.nlink !== 1) fail('WRITER_INVENTORY_PATH_INVALID');
    if (key(realpathSync(current)) !== key(current)) fail('WRITER_INVENTORY_PATH_INVALID');
  }
  return target;
}
function origin(value: unknown): string {
  if (typeof value !== 'string') fail('WRITER_INVENTORY_ORIGIN_INVALID');
  let parsed: URL; try { parsed = new URL(value); } catch { fail('WRITER_INVENTORY_ORIGIN_INVALID'); }
  if (!['https:', 'http:'].includes(parsed.protocol) || parsed.origin !== value || parsed.username || parsed.password) fail('WRITER_INVENTORY_ORIGIN_INVALID');
  return value;
}
function participant(input: WriterInventoryParticipant, expectedOrigin: string): WriterInventoryParticipant {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(k => !['id','kind','protocol','origin','profileId','resourcePaths'].includes(k))
    || !id(input.id) || !kinds.includes(input.kind) || !protocols.includes(input.protocol)) fail('WRITER_INVENTORY_PARTICIPANT_INVALID');
  const browser = ['legacy-client','offline-device','managed-browser'].includes(input.kind);
  if (browser && (origin(input.origin) !== expectedOrigin || !id(input.profileId))) fail('WRITER_INVENTORY_PARTICIPANT_INVALID');
  if (!browser && (input.origin !== undefined || input.profileId !== undefined)) fail('WRITER_INVENTORY_PARTICIPANT_INVALID');
  if (input.kind === 'managed-runtime' && input.protocol !== 'collection-writer-v1'
    || input.kind === 'managed-browser' && input.protocol !== 'nuxt-fence-v1'
    || input.kind === 'legacy-client' && !['unmanaged','legacy-bridge-v1'].includes(input.protocol)
    || input.kind === 'external-process' && !['unmanaged','sqlite-only','collection-writer-v1'].includes(input.protocol)) fail('WRITER_INVENTORY_PARTICIPANT_INVALID');
  const paths = input.resourcePaths === undefined ? [] : input.resourcePaths;
  if (!Array.isArray(paths) || paths.length > 100) fail('WRITER_INVENTORY_PARTICIPANT_INVALID');
  const normalized = paths.map(path).sort((a,b) => key(a).localeCompare(key(b)));
  if (new Set(normalized.map(key)).size !== normalized.length || browser && normalized.length) fail('WRITER_INVENTORY_PARTICIPANT_INVALID');
  return { id: input.id, kind: input.kind, protocol: input.protocol, ...(browser ? { origin: expectedOrigin, profileId: input.profileId } : {}), ...(normalized.length ? {resourcePaths: normalized} : {}) };
}
function immutable(plan: WriterInventoryReview): WriterInventoryReview {
  for (const entry of plan.participants) { if (entry.resourcePaths) Object.freeze(entry.resourcePaths); Object.freeze(entry); }
  plan.unresolved.forEach(Object.freeze); Object.freeze(plan.participants); Object.freeze(plan.unresolved); return Object.freeze(plan);
}

/** Inspection of WAL databases must not create original -wal/-shm files.
 * Read main/WAL bytes into a fresh private temporary directory, check their
 * identities and hashes again, and query only that disposable descriptive copy.
 * This helper grants no lock authority. Concurrent changes fail closed. */
export function withReadOnlyControlDatabase<T>(sourcePath: string, work: (database: DatabaseSync) => T): T {
  const source = path(sourcePath);
  const read = (file: string): { bytes: Buffer; identity: string } | undefined => {
    try {
      path(file); const before = lstatSync(file,{bigint:true});
      if (!before.isFile() || before.nlink!==1n) fail('CONTROL_INSPECTION_PATH_INVALID');
      const bytes=readFileSync(file),after=lstatSync(file,{bigint:true});
      const identity=(stat:typeof before)=>[stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join(':');
      if(identity(before)!==identity(after)||BigInt(bytes.length)!==after.size)fail('CONTROL_INSPECTION_SOURCE_CHANGED');
      return {bytes,identity:identity(after)};
    } catch(error) { if((error as NodeJS.ErrnoException).code==='ENOENT')return;throw error; }
  };
  const main=read(source);if(!main)fail('WRITER_INVENTORY_NOT_INITIALIZED');
  const wal=read(source+'-wal');
  // An active rollback journal cannot be reconstructed by this read-only path.
  if(read(source+'-journal'))fail('CONTROL_INSPECTION_ROLLBACK_IN_PROGRESS');
  const directory=mkdtempSync(resolve(tmpdir(),'kdl-control-inspection-'));chmodSync(directory,0o700);
  const copy=resolve(directory,'control.sqlite');let database:DatabaseSync|undefined;
  const unchanged=()=>{
    const now=read(source),nowWal=read(source+'-wal');
    if(!now||now.identity!==main.identity||!now.bytes.equals(main.bytes)||!!nowWal!==!!wal
      ||nowWal&&wal&&(nowWal.identity!==wal.identity||!nowWal.bytes.equals(wal.bytes))||read(source+'-journal'))fail('CONTROL_INSPECTION_SOURCE_CHANGED');
  };
  try {
    writeFileSync(copy,main.bytes,{flag:'wx',mode:0o600});if(wal)writeFileSync(copy+'-wal',wal.bytes,{flag:'wx',mode:0o600});
    unchanged();database=new DatabaseSync(copy,{readOnly:true});database.exec('BEGIN');
    const value=work(database);unchanged();return value;
  } finally {
    if(database){try{database.exec('ROLLBACK');}finally{database.close();}}
    // Only these files in our own freshly created directory are removed.
    // Never recursively delete a computed path or touch the original directory.
    for(const suffix of ['','-wal','-shm','-journal'])try{unlinkSync(copy+suffix);}catch(error){if((error as NodeJS.ErrnoException).code!=='ENOENT')throw error;}
    rmdirSync(directory);
  }
}

/** A persistent finite inventory, never a discovery oracle or a stopped=true port.
 * The separate private control directory does not alter any business database.
 * Offline, lost and unmanaged rows cannot expire or be deleted through this API. */
export function openWriterInventory(options: { directory: string; stateDirectory: string; dataNamespace: string; origin: string }): WriterInventory {
  if (Object.keys(options).some(k => !['directory','stateDirectory','dataNamespace','origin'].includes(k)) || !id(options.dataNamespace)) fail('WRITER_INVENTORY_BINDING_INVALID');
  const directory = path(options.directory), stateDirectory = path(options.stateDirectory), expectedOrigin = origin(options.origin);
  if (inside(directory, stateDirectory) || inside(stateDirectory, directory)) fail('WRITER_INVENTORY_DIRECTORY_OVERLAP');
  mkdirSync(directory, {recursive:true,mode:0o700}); path(directory);
  const file = path(resolve(directory,'writer-inventory.sqlite'));
  const db = new DatabaseSync(file); db.exec('PRAGMA busy_timeout=0');
  const binding = canon({stateDirectory,dataNamespace:options.dataNamespace,origin:expectedOrigin});
  try {
    db.exec("PRAGMA journal_mode=DELETE; PRAGMA synchronous=FULL; CREATE TABLE IF NOT EXISTS inventory(singleton INTEGER PRIMARY KEY CHECK(singleton=1),binding TEXT NOT NULL,revision INTEGER NOT NULL,epoch INTEGER NOT NULL); CREATE TABLE IF NOT EXISTS writers(id TEXT PRIMARY KEY,payload TEXT NOT NULL); CREATE TABLE IF NOT EXISTS commands(operation TEXT PRIMARY KEY,fingerprint TEXT NOT NULL,result TEXT NOT NULL); CREATE TABLE IF NOT EXISTS reviews(operation TEXT PRIMARY KEY,payload TEXT NOT NULL)");
    db.prepare('INSERT OR IGNORE INTO inventory VALUES(1,?,0,0)').run(binding);
    if (db.prepare('SELECT binding FROM inventory WHERE singleton=1').get()?.binding !== binding) fail('WRITER_INVENTORY_BINDING_MISMATCH');
    if (process.platform !== 'win32') chmodSync(file,0o600);
  } catch(error) { db.close(); throw error; }
  let closed = false, readers = 0;
  const originalFile = lstatSync(file);
  const live = () => { if(closed) fail('WRITER_INVENTORY_CLOSED'); path(file); path(stateDirectory);
    const actual = lstatSync(file); if(actual.dev !== originalFile.dev || actual.ino !== originalFile.ino) fail('WRITER_INVENTORY_FILE_REPLACED'); };
  const state = () => { live(); return db.prepare('SELECT revision,epoch,binding FROM inventory WHERE singleton=1').get() as {revision:number;epoch:number;binding:string}; };
  const entries = () => db.prepare('SELECT payload FROM writers ORDER BY id').all().map(row => participant(JSON.parse(String(row.payload)) as WriterInventoryParticipant,expectedOrigin));
  const roster = (revision: number, participants: WriterInventoryParticipant[]) => hash(canon({binding,revision,participants}));
  const current = (plan:WriterInventoryReview) => {
    const saved = state(), rows = entries();
    if (saved.binding !== binding || saved.epoch !== plan.epoch || saved.revision !== plan.revision || roster(saved.revision,rows) !== plan.rosterSha256) fail('WRITER_INVENTORY_REVIEW_STALE');
    const row = db.prepare('SELECT payload FROM reviews WHERE operation=?').get(plan.operationId);
    if(!row || row.payload !== canon(plan)) fail('WRITER_INVENTORY_REVIEW_STALE');
    return plan;
  };
  const transaction = <T,>(work:()=>T):T => {
    live(); if(readers) fail('WRITER_INVENTORY_REVIEW_IN_PROGRESS');
    try { db.exec('BEGIN IMMEDIATE'); const value=work(); db.exec('COMMIT'); return value; }
    catch(error) { try{db.exec('ROLLBACK');}catch{} if(/locked|busy/i.test((error as Error).message)) fail('WRITER_INVENTORY_BUSY'); throw error; }
  };
  return {
    register(request) {
      if(!request || Object.keys(request).some(k=>!['operationId','participant'].includes(k))) fail('WRITER_INVENTORY_PARTICIPANT_INVALID');
      const {operationId,participant: input}=request;
      if(!id(operationId)) fail('WRITER_INVENTORY_OPERATION_INVALID');
      const value=participant(input,expectedOrigin), fingerprint=hash(canon(value));
      return transaction(()=>{
        const prior=db.prepare('SELECT fingerprint,result FROM commands WHERE operation=?').get(operationId);
        if(prior) { if(prior.fingerprint!==fingerprint) fail('WRITER_INVENTORY_OPERATION_CONFLICT'); return JSON.parse(String(prior.result)) as {revision:number;participant:WriterInventoryParticipant}; }
        const existing=db.prepare('SELECT payload FROM writers WHERE id=?').get(value.id);
        if(existing && existing.payload!==canon(value)) fail('WRITER_INVENTORY_PARTICIPANT_CONFLICT');
        if(value.profileId && db.prepare('SELECT id,payload FROM writers WHERE id!=?').all(value.id).some(row=>{
          const other=JSON.parse(String(row.payload)) as WriterInventoryParticipant; return other.profileId===value.profileId && other.origin===value.origin;
        })) fail('WRITER_INVENTORY_PROFILE_CONFLICT');
        if(!existing) { db.prepare('INSERT INTO writers VALUES(?,?)').run(value.id,canon(value)); db.exec('UPDATE inventory SET revision=revision+1 WHERE singleton=1'); }
        const result={revision:state().revision,participant:value}; db.prepare('INSERT INTO commands VALUES(?,?,?)').run(operationId,fingerprint,canon(result)); return result;
      });
    },
    status() { const saved=state(); return {schema:'kdl.writer-inventory.v1',revision:saved.revision,participants:entries(),wholeSystemConsistency:false}; },
    beginReview({operationId,expectedRevision}) {
      if(!id(operationId)) fail('WRITER_INVENTORY_OPERATION_INVALID');
      const plan=transaction(()=>{
        const saved=state(); if(expectedRevision!==undefined && expectedRevision!==saved.revision) fail('WRITER_INVENTORY_REVISION_CONFLICT');
        const prior=db.prepare('SELECT payload FROM reviews WHERE operation=?').get(operationId);
        if(prior) return current(immutable(JSON.parse(String(prior.payload)) as WriterInventoryReview));
        const participants=entries(); if(!participants.length) fail('WRITER_INVENTORY_EMPTY');
        const epoch=saved.epoch+1;
        const result:WriterInventoryReview=immutable({schema:'kdl.writer-inventory-review.v1',operationId,epoch,rosterSha256:roster(saved.revision,participants),revision:saved.revision,
          dataNamespace:options.dataNamespace,origin:expectedOrigin,stateDirectory,participants,
          unresolved:participants.map(value=>({participantId:value.id,code:value.protocol==='unmanaged'?'UNMANAGED_WRITER':value.kind==='offline-device'?'OFFLINE_DEVICE_REQUIRES_LIVE_RECONCILIATION':'LIVE_WRITER_PROOF_REQUIRED'}))});
        db.prepare('INSERT INTO reviews VALUES(?,?)').run(operationId,canon(result)); db.prepare('UPDATE inventory SET epoch=? WHERE singleton=1').run(epoch); return result;
      });
      reviews.set(plan,{
        assert(){return current(plan);},
        enter(){live(); if(!readers) { db.exec('BEGIN'); db.prepare('SELECT revision FROM inventory WHERE singleton=1').get(); } readers++; try{return current(plan);}catch(error){this.leave();throw error;}},
        leave(){if(--readers===0) db.exec('ROLLBACK');},
      });
      return plan;
    },
    inspectReview({operationId}) { live(); if(!id(operationId)) fail('WRITER_INVENTORY_OPERATION_INVALID'); const row=db.prepare('SELECT payload FROM reviews WHERE operation=?').get(operationId); if(!row) fail('WRITER_INVENTORY_REVIEW_NOT_FOUND'); return current(immutable(JSON.parse(String(row.payload)) as WriterInventoryReview)); },
    close(){if(closed)return;if(readers)fail('WRITER_INVENTORY_REVIEW_IN_PROGRESS');closed=true;db.close();},
  };
}
export function assertCurrentWriterInventoryReview(review:unknown):WriterInventoryReview {
  const owner=typeof review==='object'&&review?reviews.get(review):undefined; if(!owner)fail('WRITER_INVENTORY_PROOF_INVALID'); return owner.assert();
}
export async function withWriterInventoryReview<T>(review:unknown,work:(plan:WriterInventoryReview)=>Promise<T>):Promise<T>{
  const owner=typeof review==='object'&&review?reviews.get(review):undefined;if(!owner)fail('WRITER_INVENTORY_PROOF_INVALID');
  const plan=owner.enter();try{const value=await work(plan);owner.assert();return value;}finally{owner.leave();}
}

/** Read existing control metadata without creating a directory, table or review.
 * The returned JSON is descriptive and deliberately has no live review token. */
export function readWriterInventoryStatus(options: Parameters<typeof openWriterInventory>[0], operationId?: string): {
  schema: 'kdl.writer-inventory.v1'; revision: number; participants: WriterInventoryParticipant[];
  wholeSystemConsistency: false; currentReview?: WriterInventoryReview;
} {
  if (!options || Object.keys(options).some(k => !['directory','stateDirectory','dataNamespace','origin'].includes(k)) || !id(options.dataNamespace)) fail('WRITER_INVENTORY_BINDING_INVALID');
  const directory = path(options.directory), stateDirectory = path(options.stateDirectory), expectedOrigin = origin(options.origin);
  if (inside(directory,stateDirectory) || inside(stateDirectory,directory)) fail('WRITER_INVENTORY_DIRECTORY_OVERLAP');
  if (operationId !== undefined && !id(operationId)) fail('WRITER_INVENTORY_OPERATION_INVALID');
  const file = path(resolve(directory,'writer-inventory.sqlite'));
  try { if (!lstatSync(file).isFile()) fail('WRITER_INVENTORY_NOT_INITIALIZED'); }
  catch(error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') fail('WRITER_INVENTORY_NOT_INITIALIZED'); throw error; }
  return withReadOnlyControlDatabase(file,db=>{
    const saved = db.prepare('SELECT binding,revision,epoch FROM inventory WHERE singleton=1').get() as {binding:string;revision:number;epoch:number}|undefined;
    const binding = canon({stateDirectory,dataNamespace:options.dataNamespace,origin:expectedOrigin});
    if (!saved || saved.binding !== binding) fail('WRITER_INVENTORY_BINDING_MISMATCH');
    const participants = db.prepare('SELECT payload FROM writers ORDER BY id').all().map(row => participant(JSON.parse(String(row.payload)) as WriterInventoryParticipant,expectedOrigin));
    let currentReview: WriterInventoryReview | undefined;
    if (operationId !== undefined) {
      const row = db.prepare('SELECT payload FROM reviews WHERE operation=?').get(operationId);
      if (!row) fail('WRITER_INVENTORY_REVIEW_NOT_FOUND');
      currentReview = immutable(JSON.parse(String(row.payload)) as WriterInventoryReview);
      if (currentReview.epoch !== saved.epoch || currentReview.revision !== saved.revision || currentReview.rosterSha256 !== hash(canon({binding,revision:saved.revision,participants}))) fail('WRITER_INVENTORY_REVIEW_STALE');
    }
    return {schema:'kdl.writer-inventory.v1',revision:saved.revision,participants,wholeSystemConsistency:false,...(currentReview ? {currentReview} : {})};
  });
}
