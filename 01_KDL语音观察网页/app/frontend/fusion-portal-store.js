// Navigation metadata only. Original audio and text remain in the observation database.
import { registerLegacyRepositoryWriter } from '../data/legacy-write-fence.mjs';
export async function openFusionPortalStore(owner) {
  const writer = await registerLegacyRepositoryWriter('kdl-fusion-workbench-v1');
  const db = await new Promise((resolve, reject) => {
    const req = indexedDB.open('kdl-fusion-workbench-v1', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('accounts');
    req.onerror = () => reject(Error('工作台存储无法打开，请检查浏览器存储权限。'));
    req.onsuccess = () => resolve(req.result);
  }).catch(error => { writer.close(); throw error; });
  const transact = (mode, run) => new Promise((resolve, reject) => {
    const tx = writer.transaction(db, 'accounts', mode), table = tx.objectStore('accounts');
    let value, failure;
    tx.oncomplete = () => resolve(value);
    tx.onabort = () => reject(failure || Error('工作台保存未完成，请重试。'));
    tx.onerror = () => {};
    const req = table.get(owner);
    req.onsuccess = () => { try { value = run(req.result, table); } catch (e) { failure = e; tx.abort(); } };
  });
  let revision = 0, queue = Promise.resolve();
  return {
    async read() { return transact('readonly', row => { revision = row?.revision ?? 0; return row ?? { candidates: [], classes: [] }; }); },
    save(value) {
      const next = structuredClone(value);
      const task = queue.then(() => transact('readwrite', (row, table) => {
        if ((row?.revision ?? 0) !== revision) throw Error('工作台已在另一页面更新，请刷新后继续。');
        table.put({ ...next, revision: revision + 1 }, owner);
      })).then(() => { revision++; });
      queue = task.catch(() => {}); return task;
    },
    close: () => writer.close(db),
  };
}
