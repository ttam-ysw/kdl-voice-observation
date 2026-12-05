import { readFileSync } from 'node:fs';
import { acquireCollectionSupervisorLease, recoverCollectionSupervisorLease } from '../../backend/core/supervisor-lease.mjs';
const options = JSON.parse(readFileSync(process.argv[2], 'utf8'));
try {
    const lease = options.recover ? recoverCollectionSupervisorLease(options.recover) : acquireCollectionSupervisorLease(options.acquire);
    process.send({ ready: true, identity: lease.identity });
    process.on('message', message => {
        if (message === 'exit-owned-process')
            process.exit(0);
    });
}
catch (error) {
    process.send({ failed: true, code: error.code });
    process.disconnect();
}
