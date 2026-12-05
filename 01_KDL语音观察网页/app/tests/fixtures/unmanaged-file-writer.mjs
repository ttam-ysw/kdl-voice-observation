import { writeFileSync, readFileSync, renameSync, mkdirSync, openSync, closeSync } from 'node:fs';
import { dirname, join } from 'node:path';
const path = process.argv[2];
let descriptor;
process.on('message', message => {
    const { id, action } = message;
    try {
        let result;
        if (action === 'write') {
            writeFileSync(path, 'fictional-changed');
            result = true;
        }
        else if (action === 'rename') {
            renameSync(path, path + '.moved');
            result = true;
        }
        else if (action === 'read')
            result = readFileSync(path, 'utf8');
        else if (action === 'hold-write') {
            descriptor = openSync(path, 'r+');
            result = true;
        }
        else if (action === 'release-write') {
            closeSync(descriptor);
            descriptor = undefined;
            result = true;
        }
        else if (action === 'new-file') {
            const directory = join(dirname(path), 'dispatch');
            mkdirSync(directory, { recursive: true });
            writeFileSync(join(directory, 'new.json'), 'fictional-new', { flag: 'wx' });
            result = true;
        }
        else if (action === 'close') {
            if (descriptor !== undefined)
                closeSync(descriptor);
            process.send({ id, ok: true }, () => process.disconnect());
            return;
        }
        else
            throw Error('UNKNOWN_FIXTURE_ACTION');
        process.send({ id, ok: true, result });
    }
    catch (error) {
        process.send({ id, ok: false, code: error.code });
    }
});
process.send({ ready: true });
