/** Ports around the existing repositories. Unknown rows still require their
 * original domain validators; no new schema or storage format is introduced. */
export interface LegacyOpenOptions { name?: string; factory?: IDBFactory }
export interface LegacyObservationPort {
  close(): void; listSessionIds(): Promise<unknown>; read(id: string): Promise<unknown>;
  readEnvelope(id: string): Promise<unknown>; readBytes(id: string, keys: string[]): Promise<unknown>;
  commit(id: string, expectedVersion: number, envelope: unknown, additions?: unknown[], options?: unknown): Promise<unknown>;
  commitAudioCleanup(id: string, expectedVersion: number, envelope: unknown): Promise<unknown>;
}
export interface LegacyTaskPort { close(): void; read(id: string): Promise<unknown>; write(row: unknown, expectedRevision: number): Promise<unknown> }
export interface LegacyInterviewPort {
  close(): void; get(id: string): Promise<unknown>; list(): Promise<unknown>;
  saveSession(session: unknown, options?: unknown): Promise<unknown>;
  updateSession(id: string, transform: (session: unknown) => unknown): Promise<unknown>;
  getChunks(id: string, options?: unknown): Promise<unknown>; appendChunk(id: string, chunk: unknown): Promise<unknown>;
}
export interface LegacyWorkbenchPort { close(): void; read(): Promise<unknown>; save(value: unknown): Promise<unknown> }
export interface LegacyNavigationPort { close(): void; read(): Promise<unknown>; claim(revision: number, intent: unknown): Promise<unknown>; markCreated(id: string): Promise<unknown> }
export interface LegacyDerivedPort {
  close(): void; readBinding(id: string): Promise<unknown>; putBinding(binding: unknown): Promise<unknown>;
  setEnabled(id: string, enabled: boolean): Promise<unknown>; acknowledged(ids: string[]): Promise<unknown>;
  acknowledge(sessionId: string, classId: string, eventIds: string[]): Promise<unknown>;
}
export interface LegacyGuidancePort { close(): void; read(classId: string): Promise<unknown>; change(classId: string, command: unknown, context: unknown, now?: number): Promise<unknown> }
export interface LegacyStoreFactories {
  observation(options?: LegacyOpenOptions): Promise<unknown>;
  tasks(options?: LegacyOpenOptions): Promise<unknown>;
  interviews(options: LegacyOpenOptions & { scope: string }): Promise<unknown>;
  workbench(owner: string): Promise<unknown>;
  navigation(options?: LegacyOpenOptions): Promise<unknown>;
  derived(options?: LegacyOpenOptions): Promise<unknown>;
  guidance(owner: string, options?: LegacyOpenOptions): Promise<unknown>;
}
function repository(value: unknown, methods: readonly string[]) {
  if (!value || typeof value !== 'object') throw Error('LEGACY_REPOSITORY_UNAVAILABLE');
  const result = value as Record<string, unknown>;
  if (!['close', ...methods].every(name => typeof result[name] === 'function')) throw Error('LEGACY_REPOSITORY_UNAVAILABLE');
  const invoke = (name: string, args: unknown[]): unknown => {
    const method = result[name]; if (typeof method !== 'function') throw Error('LEGACY_REPOSITORY_UNAVAILABLE');
    return Reflect.apply(method, value, args) as unknown;
  };
  return { close: () => { invoke('close', []); }, call: (name: string, ...args: unknown[]): Promise<unknown> => Promise.resolve(invoke(name, args)) };
}
/** Factories are supplied by the client composition root, so importing this
 * module during server rendering neither accesses IndexedDB nor opens a store. */
export function createLegacyStoreAdapters(factories: LegacyStoreFactories) {
  return {
    async observation(options?: LegacyOpenOptions): Promise<LegacyObservationPort> {
      const r = repository(await factories.observation(options), ['listSessionIds', 'read', 'readEnvelope', 'readBytes', 'commit', 'commitAudioCleanup']);
      return { close: r.close, listSessionIds: () => r.call('listSessionIds'), read: id => r.call('read', id), readEnvelope: id => r.call('readEnvelope', id),
        readBytes: (id, keys) => r.call('readBytes', id, keys), commit: (id, version, envelope, additions, options) => r.call('commit', id, version, envelope, additions, options),
        commitAudioCleanup: (id, version, envelope) => r.call('commitAudioCleanup', id, version, envelope) };
    },
    async tasks(options?: LegacyOpenOptions): Promise<LegacyTaskPort> {
      const r = repository(await factories.tasks(options), ['read', 'write']);
      return { close: r.close, read: id => r.call('read', id), write: (row, version) => r.call('write', row, version) };
    },
    async interviews(options: LegacyOpenOptions & { scope: string }): Promise<LegacyInterviewPort> {
      const r = repository(await factories.interviews(options), ['get', 'list', 'saveSession', 'updateSession', 'getChunks', 'appendChunk']);
      return { close: r.close, get: id => r.call('get', id), list: () => r.call('list'), saveSession: (session, options) => r.call('saveSession', session, options),
        updateSession: (id, transform) => r.call('updateSession', id, transform), getChunks: (id, options) => r.call('getChunks', id, options), appendChunk: (id, chunk) => r.call('appendChunk', id, chunk) };
    },
    async workbench(owner: string): Promise<LegacyWorkbenchPort> {
      const r = repository(await factories.workbench(owner), ['read', 'save']); return { close: r.close, read: () => r.call('read'), save: value => r.call('save', value) };
    },
    async navigation(options?: LegacyOpenOptions): Promise<LegacyNavigationPort> {
      const r = repository(await factories.navigation(options), ['read', 'claim', 'markCreated']);
      return { close: r.close, read: () => r.call('read'), claim: (revision, intent) => r.call('claim', revision, intent), markCreated: id => r.call('markCreated', id) };
    },
    async derived(options?: LegacyOpenOptions): Promise<LegacyDerivedPort> {
      const r = repository(await factories.derived(options), ['readBinding', 'putBinding', 'setEnabled', 'acknowledged', 'acknowledge']);
      return { close: r.close, readBinding: id => r.call('readBinding', id), putBinding: binding => r.call('putBinding', binding), setEnabled: (id, enabled) => r.call('setEnabled', id, enabled),
        acknowledged: ids => r.call('acknowledged', ids), acknowledge: (sessionId, classId, ids) => r.call('acknowledge', sessionId, classId, ids) };
    },
    async guidance(owner: string, options?: LegacyOpenOptions): Promise<LegacyGuidancePort> {
      const r = repository(await factories.guidance(owner, options), ['read', 'change']);
      return { close: r.close, read: id => r.call('read', id), change: (id, command, context, now) => r.call('change', id, command, context, now) };
    },
  };
}
