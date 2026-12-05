import { spawn } from 'node:child_process';
import { appendFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
const self = fileURLToPath(import.meta.url);
if (process.argv[2] === 'child') {
    const directory = process.argv[3], ignore = process.argv[4] === 'ignore';
    const grandchild = spawn(process.execPath, [self, 'grandchild', directory], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore',
        'ipc'] });
    grandchild.once('message', () => process.send({ ready: true }));
    process.on('message', message => {
        if (message === 'drain') {
            if (ignore) {
                grandchild.disconnect();
                grandchild.unref();
                process.disconnect();
            }
            else {
                grandchild.once('exit', () => process.disconnect());
                grandchild.send('drain');
            }
        }
    });
}
else if (process.argv[2] === 'grandchild') {
    const directory = process.argv[3];
    let next = 0;
    const timer = setInterval(() => writeFileSync(join(directory, 'child-' + (++next) + '.json'), 'fictional-grandchild'), 25);
    process.on('message', message => {
        if (message === 'drain') {
            clearInterval(timer);
            appendFileSync(join(directory, 'events.log'), 'grandchild-stopped\n');
            process.disconnect();
        }
    });
    process.send({ ready: true });
}
export async function startManagedExternalProgram({ resourcePaths, payload }) {
    const directory = resourcePaths[0];
    appendFileSync(join(directory, 'events.log'), 'started\n');
    const child = spawn(process.execPath, [self, 'child', directory, payload?.ignoreGrandchild ? 'ignore' : 'settle'], { windowsHide: true,
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
    await new Promise((resolve, reject) => {
        child.once('message', resolve);
        child.once('error', reject);
    });
    return {
        async stop() {
            if (payload?.ignoreGrandchild) {
                appendFileSync(join(directory, 'events.log'), 'adapter-returned-with-live-descendants\n');
                return;
            }
            child.send('drain');
            await new Promise(resolve => child.once('exit', resolve));
            appendFileSync(join(directory, 'events.log'), 'adapter-stopped\n');
            if (payload?.failStop)
                throw Error('fictional-unsettled-original-work');
        }
    };
}
