import { lstatSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
export async function startManagedExternalProgram({ resourcePaths }) {
    const write = value => {
        for (const path of resourcePaths) {
            const destination = lstatSync(path).isDirectory() ? join(path, 'managed.json') : path;
            if (lstatSync(path).isFile() && readFileSync(path).subarray(0, 16).toString() === 'SQLite format 3\0') {
                const db = new DatabaseSync(path);
                try {
                    db.exec('BEGIN IMMEDIATE;UPDATE fusion_live_calls SET reserved_usd=reserved_usd;COMMIT');
                }
                finally {
                    db.close();
                }
            }
            else
                writeFileSync(destination, JSON.stringify({ fictional: true, value }));
        }
    };
    write('running');
    const timer = setInterval(() => write('running'), 25);
    return { async stop() {
            clearInterval(timer);
            write('settled-original-owner');
        } };
}
