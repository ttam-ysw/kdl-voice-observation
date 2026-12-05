import { spawn } from 'node:child_process';
import type { ChildProcessWithoutNullStreams } from 'node:child_process';
import { resolve } from 'node:path';
export interface NativeControlHelper {
    readonly initial: Readonly<Record<string, unknown>>;
    assertLive(): void;
    inspect(): Promise<Readonly<Record<string, unknown>>>;
    close(): Promise<void>;
    abandon(): Promise<void>;
}
function fail(code: string): never {
    throw Object.assign(Error(code), { code });
}
/** Private native-control transport. No stdout content becomes a capability:
 * callers retain this actual child/pipe lifetime in their own WeakMap. */
export async function startNativeControlHelper(script: string, input: unknown): Promise<NativeControlHelper> {
    if (process.platform !== 'win32')
        fail('WINDOWS_NATIVE_CONTROL_REQUIRED');
    const executable = resolve(process.env.SystemRoot ?? 'C:/Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const env: NodeJS.ProcessEnv = {};
    for (const name of ['SystemRoot', 'WINDIR', 'TEMP', 'TMP', 'COMSPEC'])
        if (process.env[name])
            env[name] = process.env[name];
    const child: ChildProcessWithoutNullStreams = spawn(executable, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File',
        script], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env });
    let lost = false, closing = false, pending = '', serial = Promise.resolve(), exitCode: number | null | undefined;
    const values: Record<string, unknown>[] = [], waiters: {
        resolve(value: Record<string, unknown>): void;
        reject(error: Error): void;
    }[] = [];
    const error = () => Object.assign(Error('NATIVE_CONTROL_PROOF_LOST'), { code: 'NATIVE_CONTROL_PROOF_LOST' });
    const invalidate = () => {
        lost = true;
        for (const waiter of waiters.splice(0))
            waiter.reject(error());
    };
    child.on('error', invalidate);
    child.stdin.on('error', invalidate);
    child.stderr.resume();
    const ended = new Promise<void>(done => child.once('close', code => {
        exitCode = code;
        invalidate();
        done();
    }));
    child.stdout.on('data', data => {
        pending += data.toString('utf8');
        if (pending.length > 65536) {
            invalidate();
            child.stdin.end();
            return;
        }
        for (;;) {
            const split = pending.indexOf('\n');
            if (split < 0)
                break;
            const line = pending.slice(0, split).trim();
            pending = pending.slice(split + 1);
            let value: unknown;
            try {
                value = JSON.parse(line);
            }
            catch {
                continue;
            }
            if (!value || typeof value !== 'object' || Array.isArray(value))
                continue;
            const item = value as Record<string, unknown>;
            if (item.event === 'failed') {
                invalidate();
                continue;
            }
            const waiter = waiters.shift();
            if (waiter)
                waiter.resolve(item);
            else
                values.push(item);
        }
    });
    const next = (): Promise<Record<string, unknown>> => {
        if (lost)
            return Promise.reject(error());
        const value = values.shift();
        if (value)
            return Promise.resolve(value);
        return new Promise((resolve, reject) => {
            const waiter = {
                resolve: (item: Record<string, unknown>) => {
                    clearTimeout(timer);
                    resolve(item);
                }, reject: (failure: Error) => {
                    clearTimeout(timer);
                    reject(failure);
                }
            };
            const timer = setTimeout(() => {
                const index = waiters.indexOf(waiter);
                if (index >= 0)
                    waiters.splice(index, 1);
                invalidate();
                reject(error());
            }, 15000);
            waiters.push(waiter);
        });
    };
    try {
        child.stdin.write(JSON.stringify(input) + '\n');
        const initial = await next();
        const assertLive = () => {
            if (lost || closing || child.exitCode !== null || !child.stdin.writable)
                fail('NATIVE_CONTROL_PROOF_LOST');
        };
        return {
            initial: Object.freeze(initial), assertLive,
            inspect() {
                const work = serial.then(async () => {
                    assertLive();
                    child.stdin.write('inspect\n');
                    return Object.freeze(await next());
                });
                serial = work.then(() => {
                }, () => {
                });
                return work;
            },
            async close() {
                if (closing)
                    return ended;
                assertLive();
                closing = true;
                child.stdin.end('close\n');
                await ended;
                if (exitCode !== 0)
                    fail('NATIVE_CONTROL_CLOSE_FAILED');
            },
            async abandon() {
                if (closing)
                    return ended;
                closing = true;
                child.stdin.end('abandon\n');
                await ended;
            },
        };
    }
    catch (cause) {
        child.stdin.end();
        await ended;
        throw cause;
    }
}
