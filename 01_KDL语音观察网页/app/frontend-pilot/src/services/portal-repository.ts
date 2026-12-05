import { registerRepositoryWriter } from './origin-write-fence.ts';
import type { BrowserRepositoryOptions, PortalRepository } from './storage-repository-types.ts';

/** Account metadata only. This format has no inline key or source audio/text. */
export async function openPortalRepository(owner: string, { name = 'kdl-fusion-workbench-v1', factory = globalThis.indexedDB }: BrowserRepositoryOptions = {}): Promise<PortalRepository> {
  const guard = await registerRepositoryWriter(name);
  const db = await new Promise<IDBDatabase>((resolve, reject) => {
    const req = factory.open(name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('accounts');
    req.onerror = () => reject(Error('工作台存储无法打开，请检查浏览器存储权限。'));
    req.onsuccess = () => resolve(req.result);
  }).catch(error => { guard.close(); throw error; });
  const transact = <T>(mode: IDBTransactionMode, run: (row: unknown, table: IDBObjectStore) => T): Promise<T> => new Promise((resolve, reject) => {
    const tx = guard.transaction(db, 'accounts', mode), table = tx.objectStore('accounts');
    let value: T, failure: unknown;
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(failure || Error('工作台保存未完成，请重试。'));
    tx.onerror = () => {};
    const req = table.get(owner);
    req.onsuccess = () => { try { value = run(req.result, table); } catch (error) { failure = error; tx.abort(); } };
  });
  let revision = 0, queue: Promise<void> = Promise.resolve();
  return {
    async read() { return transact('readonly', row => { revision = (row as { revision?: number } | undefined)?.revision ?? 0; return row ?? { candidates: [], classes: [] }; }); },
    save(value) {
      const next = structuredClone(value);
      const task = queue.then(() => transact('readwrite', (row, table) => {
        if (((row as { revision?: number } | undefined)?.revision ?? 0) !== revision) throw Error('工作台已在另一页面更新，请刷新后继续。');
        table.put({ ...(next as object), revision: revision + 1 }, owner);
      })).then(() => { revision++; });
      queue = task.catch(() => {}); return task;
    },
    close: () => guard.close(db),
  };
}
