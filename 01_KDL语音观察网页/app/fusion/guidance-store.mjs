import { changeGuidance, initialGuidance } from './observation-guidance.mjs';
import { registerLegacyRepositoryWriter } from '../data/legacy-write-fence.mjs';

// Local derived settings only. No writes to source ledgers or analysis storage.
export async function openGuidanceStore(owner, { factory = globalThis.indexedDB,
  name = 'kdl-fusion-guidance-v1' } = {}) {
  if (typeof owner !== 'string' || !owner.trim() || !factory) throw Error('观察设置存储不可用。');
  const writer = await registerLegacyRepositoryWriter(name, factory);
  const db = await new Promise((resolve, reject) => {
    const req = factory.open(name, 1); let blocked = false;
    req.onupgradeneeded = () => req.result.createObjectStore('classes', { keyPath: 'key' });
    req.onerror = () => reject(Error('无法打开本机观察设置。'));
    req.onblocked = () => { blocked = true; reject(Error('请关闭旧页面后重试观察设置。')); };
    req.onsuccess = () => { if (blocked) { req.result.close(); return; }
      req.result.onversionchange = () => writer.close(req.result); resolve(req.result); };
  }).catch(error => { writer.close(); throw error; });
  function transaction(classId, write, getNext) {
    if (typeof classId !== 'string' || !classId.trim()) return Promise.reject(Error('课堂尚未绑定。'));
    return new Promise((resolve, reject) => {
      let tx, value, failure;
      try { tx = writer.transaction(db, 'classes', write ? 'readwrite' : 'readonly'); }
      catch { reject(Error('观察设置连接已关闭，请刷新。')); return; }
      const table = tx.objectStore('classes'), key = JSON.stringify([owner, classId]);
      const req = table.get(key);
      req.onsuccess = () => {
        try {
          value = req.result?.state || initialGuidance();
          if (value.schema !== 'kdl.guidance.v1' || !Number.isInteger(value.revision)
            || !Array.isArray(value.history) || !Array.isArray(value.focus)
            || !value.opportunities || !value.cooldowns || !value.sufficiency
            || !Number.isFinite(value.elapsedMs) || !Number.isInteger(value.epoch))
            throw Error('本机观察设置需要核对，原始记录仍保留。');
          if (write) { value = getNext(value); table.put({ key, state: value }); }
        } catch (e) { failure = e; tx.abort(); }
      };
      tx.oncomplete = () => resolve(structuredClone(value));
      tx.onabort = () => reject(failure || Error('观察设置未保存，请检查本机存储空间后重试。'));
      tx.onerror = () => {};
    });
  }
  return { read: id => transaction(id, false), close: () => writer.close(db),
    change: (id, command, context, now) => transaction(id, true,
      latest => changeGuidance(latest, command, typeof context === 'function' ? context() : context, now)),
  };
}
