import { registerRepositoryWriter } from './origin-write-fence.ts';
import { changeGuidance, initialGuidance } from '../../../fusion/observation-guidance.mjs';
import type { BrowserRepositoryOptions, GuidanceRepository, GuidanceState } from './storage-repository-types.ts';

/** Local derived settings, retaining the original owner/class key and pure rules. */
export async function openGuidanceRepository(owner: string, { factory = globalThis.indexedDB, name = 'kdl-fusion-guidance-v1' }: BrowserRepositoryOptions = {}): Promise<GuidanceRepository> {
  if (typeof owner !== 'string' || !owner.trim() || !factory) throw Error('观察设置存储不可用。');
  const guard = await registerRepositoryWriter(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, 1); let blocked = false;
    req.onupgradeneeded = () => req.result.createObjectStore('classes', { keyPath: 'key' });
    req.onerror = () => reject(Error('无法打开本机观察设置。'));
    req.onblocked = () => { blocked = true; reject(Error('请关闭旧页面后重试观察设置。')); };
    req.onsuccess = () => {
      if (blocked) { req.result.close(); return; }
      req.result.onversionchange = () => guard.close(req.result); resolve(req.result);
    };
  }).catch(error => { guard.close(); throw error; });
  function transaction(classId: string, write: boolean, getNext?: (value: GuidanceState) => GuidanceState): Promise<GuidanceState> {
    if (typeof classId !== 'string' || !classId.trim()) return Promise.reject(Error('课堂尚未绑定。'));
    return new Promise((resolve, reject) => {
      let tx: IDBTransaction, value: GuidanceState, failure: unknown;
      try { tx = guard.transaction(db, 'classes', write ? 'readwrite' : 'readonly'); }
      catch { reject(Error('观察设置连接已关闭，请刷新。')); return; }
      const table = tx.objectStore('classes'), key = JSON.stringify([owner, classId]), req = table.get(key) as IDBRequest<{ key: string; state: GuidanceState } | undefined>;
      req.onsuccess = () => {
        try {
          value = req.result?.state || initialGuidance();
          if (value.schema !== 'kdl.guidance.v1' || !Number.isInteger(value.revision) || !Array.isArray(value.history) || !Array.isArray(value.focus)
            || !value.opportunities || !value.cooldowns || !value.sufficiency || !Number.isFinite(value.elapsedMs) || !Number.isInteger(value.epoch))
            throw Error('本机观察设置需要核对，原始记录仍保留。');
          if (write) { value = getNext!(value); table.put({ key, state: value }); }
        } catch (error) { failure = error; tx.abort(); }
      };
      tx.oncomplete = () => resolve(structuredClone(value));
      tx.onabort = () => reject(failure || Error('观察设置未保存，请检查本机存储空间后重试。'));
      tx.onerror = () => {};
    });
  }
  return { read: id => transaction(id, false), close: () => guard.close(db),
    change: (id, command, context, now) => transaction(id, true, latest => changeGuidance(latest, command, typeof context === 'function' ? context() : context, now)),
  };
}
