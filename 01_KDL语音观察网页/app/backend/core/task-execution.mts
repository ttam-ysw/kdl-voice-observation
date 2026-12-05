// Execution is explicitly selected by the process that owns the stores. This
// control carries no provider, budget, source data, or durable queue of its own.
export type TaskExecutionRole = 'inline' | 'enqueue-only' | 'worker';
export type TaskExecutionTask = 'shared_evidence_classification' | 'classroom_guidance' | 'interview_followup';
export interface TaskExecutionOptions {
    executionRole?: TaskExecutionRole;
    admission?: (task: TaskExecutionTask) => boolean;
    canClaim?: () => boolean;
}
export interface TaskExecutionController {
    readonly role: TaskExecutionRole;
    start(): void;
    drainQueued(): Promise<void>;
    stopClaiming(): void;
    idle(): Promise<void>;
}

export function createTaskExecution(options: TaskExecutionOptions) {
    const role = options.executionRole === undefined ? 'inline' : options.executionRole;
    if (!['inline', 'enqueue-only', 'worker'].includes(role)
        || options.admission !== undefined && typeof options.admission !== 'function'
        || options.canClaim !== undefined && typeof options.canClaim !== 'function')
        throw new TypeError('INVALID_TASK_EXECUTION');
    let started = role === 'inline', stopped = false;
    return {
        role,
        available(task: TaskExecutionTask, providerAvailable: () => boolean): boolean {
            try {
                return role === 'enqueue-only' ? options.admission?.(task) === true : providerAvailable();
            }
            catch { return false; }
        },
        canClaim(): boolean {
            if (!started || stopped || role === 'enqueue-only')
                return false;
            try { return options.canClaim === undefined || options.canClaim() === true; }
            catch { return false; }
        },
        start(): void { if (!stopped && role === 'worker') started = true; },
        stopClaiming(): void { stopped = true; },
    };
}
