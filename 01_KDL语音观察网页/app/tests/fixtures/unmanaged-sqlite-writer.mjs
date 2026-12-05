// Deliberately imports no KDL maintenance, journal, Store or provider module.
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const path = process.argv[2];
const database = new DatabaseSync(path);
database.exec('PRAGMA busy_timeout=0');
process.on('message', message => {
  const { id, action } = message;
  try {
    let result;
    if (action === 'attempt') result = database.prepare("UPDATE fixture_budget SET reserved_usd=reserved_usd+1,status='changed' WHERE id=1").run();
    else if (action === 'begin') { database.exec("BEGIN IMMEDIATE; UPDATE fixture_budget SET status='pending' WHERE id=1"); result = true; }
    else if (action === 'rollback') { database.exec('ROLLBACK'); result = true; }
    else if (action === 'read') result = database.prepare('SELECT * FROM fixture_budget').all();
    else if (action === 'new-dispatch') {
      const directory = join(dirname(path), 'dispatch'); mkdirSync(directory, { recursive: true });
      writeFileSync(join(directory, '2.json'), '{"fictional":true,"outcome":"unknown"}', { flag: 'wx' }); result = true;
    } else if (action === 'close') {
      if (database.isTransaction) database.exec('ROLLBACK'); database.close();
      process.send({ id, ok: true, result: true }, () => process.disconnect()); return;
    } else throw Error('UNKNOWN_FIXTURE_ACTION');
    process.send({ id, ok: true, result });
  } catch (error) { process.send({ id, ok: false, busy: /locked|busy/i.test(error.message), code: error.code }); }
});
process.on('disconnect', () => { try { database.close(); } catch {} });
process.send({ ready: true });
