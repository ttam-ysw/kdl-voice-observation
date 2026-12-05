import { DatabaseSync } from 'node:sqlite';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync } from 'node:fs';
import { dirname, isAbsolute, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beginCollectionBudgetWrite } from './core/writer-maintenance.mjs';
import { assertCollectionRecoveryNotIsolated } from './core/recovery-isolation.mjs';

/** @param {string | Uint8Array} value */
const hash = value => createHash('sha256').update(value).digest('hex');
/** @param {unknown} value @returns {value is string} */
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
/** @param {unknown} value @returns {value is string} */
const identifier = value => typeof value === 'string' && value.length > 0 && value.length <= 200 && !/[\u0000-\u001f]/.test(value);
/** @type {readonly import('./types/existing-budget.ts').AnalysisTask[]} */
export const ANALYSIS_TASKS = Object.freeze(['shared_evidence_classification', 'classroom_guidance', 'interview_followup']);
/** @param {string} code @returns {never} */
function fail(code) { throw Object.assign(Error(code), { code }); }
/** @param {unknown} value @param {string} code @returns {asserts value} */
function requireValue(value, code) { if (!value) fail(code); }
/** @param {unknown} value @returns {value is number} */
const integer = value => Number.isSafeInteger(value);
/** @param {unknown} value @returns {value is number} */
const finite = value => Number.isFinite(value);

/** @param {unknown} value */
function regularPath(value) {
  requireValue(typeof value === 'string' && isAbsolute(value), 'EXISTING_BUDGET_PATH_INVALID');
  const path = resolve(value);
  let current = path;
  try {
    while (true) {
      const info = lstatSync(current);
      requireValue(!info.isSymbolicLink() && (current === path ? info.isFile() : info.isDirectory()), 'EXISTING_BUDGET_PATH_INVALID');
      const parent = dirname(current);
      if (parent === current) break;
      current = parent;
    }
  } catch (error) {
    if (/** @type {NodeJS.ErrnoException} */ (error).code === 'EXISTING_BUDGET_PATH_INVALID') throw error;
    fail('EXISTING_BUDGET_PATH_UNAVAILABLE');
  }
  return path;
}

/** @param {string} path @param {string} expectedApprovalRef @returns {import('./types/existing-budget.ts').ExistingBudgetAuthorization} */
function authorization(path, expectedApprovalRef) {
  regularPath(path);
  /** @type {Record<string, unknown> | null | undefined} */
  let value;
  /** @type {Buffer} */
  let bytes;
  try {
    bytes = readFileSync(path);
    requireValue(bytes.length <= 16384, 'EXISTING_BUDGET_AUTH_INVALID');
    const parsed = /** @type {unknown} */ (JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')));
    value = /** @type {Record<string, unknown> | null | undefined} */ (parsed);
  } catch { fail('EXISTING_BUDGET_AUTH_INVALID'); }
  requireValue(value?.schema === 'kdl.fusion.live-authorization.v1' && value.authorized === true
    && value.dataClass === 'fictional' && value.approvalRef === expectedApprovalRef
    && integer(value.maxCalls) && value.maxCalls >= 2 && value.maxCalls <= 400 && value.maxCalls % 2 === 0
    && finite(value.maxUsd) && value.maxUsd > 0 && value.maxUsd <= 20
    && finite(value.notBefore) && finite(value.expiresAt) && value.notBefore < value.expiresAt,
  'EXISTING_BUDGET_AUTH_INVALID');
  return { schema: value.schema, authorized: true, dataClass: value.dataClass, approvalRef: value.approvalRef,
    maxCalls: value.maxCalls, maxUsd: value.maxUsd, notBefore: value.notBefore, expiresAt: value.expiresAt,
    sourceSha256: hash(bytes) };
}

/** @param {string | null} path @param {import('./types/existing-budget.ts').ExistingBudgetAuthorization} settings @param {string} databasePath @returns {import('./types/existing-budget.ts').ExistingBudgetActivation | null} */
function activation(path, settings, databasePath) {
  if (!path) return null;
  regularPath(path);
  /** @type {Record<string, unknown> | null | undefined} */
  let value;
  try {
    const bytes = readFileSync(path);
    requireValue(bytes.length <= 16384, 'EXISTING_BUDGET_ACTIVATION_INVALID');
    const parsed = /** @type {unknown} */ (JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')));
    value = /** @type {Record<string, unknown> | null | undefined} */ (parsed);
  } catch { fail('EXISTING_BUDGET_ACTIVATION_INVALID'); }
  const modern = value?.schema === 'kdl.m028.analysis-activation.v2';
  const fields = ['schema', 'authorized', 'approvalRef', 'authorizationSha256', 'databasePath', 'notBefore', 'expiresAt', 'provider', 'model', 'scope', ...(modern ? ['tasks'] : [])];
  requireValue(value && typeof value === 'object' && !Array.isArray(value) && Object.keys(value).length === fields.length
    && Object.keys(value).every(key => fields.includes(key)) && (modern || value.schema === 'kdl.m028.classification-activation.v1')
    && value.authorized === true && value.approvalRef === settings.approvalRef && value.authorizationSha256 === settings.sourceSha256
    && typeof value.databasePath === 'string' && isAbsolute(value.databasePath) && resolve(value.databasePath) === databasePath
    && finite(value.notBefore) && finite(value.expiresAt) && value.notBefore >= 0
    && value.expiresAt > value.notBefore && value.expiresAt - value.notBefore <= 86400000
    && value.provider === 'deepseek' && value.model === 'deepseek-flash'
    && (modern ? value.scope === 'online-analysis' && Array.isArray(value.tasks) && value.tasks.length > 0
      && new Set(value.tasks).size === value.tasks.length && value.tasks.every(task => ANALYSIS_TASKS.includes(task))
      : value.scope === 'online-classification'),
  'EXISTING_BUDGET_ACTIVATION_INVALID');
  // Every activation field has passed the existing checks above; this cast adds no new validation.
  return /** @type {import('./types/existing-budget.ts').ExistingBudgetActivation} */ (/** @type {unknown} */ (value));
}

/** @param {unknown} input */
function checkedRequest(input) {
  // A property surface only: the existing field checks below establish the request type.
  const request = /** @type {Record<string, unknown> | null | undefined} */ (input);
  requireValue(request && identifier(request.jobId) && identifier(request.classId) && identifier(request.materialId)
    && request.provider === 'deepseek' && ANALYSIS_TASKS.includes(/** @type {import('./types/existing-budget.ts').AnalysisTask} */ (request.task))
    && request.model === 'deepseek-flash' && integer(request.sourceVersion) && request.sourceVersion >= 2
    && digest(request.sourceHash) && digest(request.requestHash)
    && integer(request.maxTokens) && request.maxTokens > 0 && request.maxTokens <= 16000
    && typeof request.requestBody === 'string' && Buffer.byteLength(request.requestBody, 'utf8') <= 1600000
    && hash(request.requestBody) === request.requestHash, 'EXISTING_BUDGET_REQUEST_INVALID');
  /** @type {Record<string, unknown> | null | undefined} */
  let body;
  try { const parsed = /** @type {unknown} */ (JSON.parse(request.requestBody)); body = /** @type {Record<string, unknown> | null | undefined} */ (parsed); } catch { fail('EXISTING_BUDGET_REQUEST_INVALID'); }
  requireValue(body?.model === request.model && body.max_tokens === request.maxTokens && body.stream === false
    && /** @type {{ type?: unknown } | null | undefined} */ (body.response_format)?.type === 'json_object' && Array.isArray(body.messages) && body.messages.length > 0,
  'EXISTING_BUDGET_REQUEST_INVALID');
  const bodyBytes = Buffer.byteLength(request.requestBody, 'utf8');
  // The previous worker reserves conservatively; this is not a provider bill.
  const reservedUsd = Math.round((((bodyBytes + 8192) * 0.30 + request.maxTokens * 1.20) / 1_000_000 + 0.002) * 1_000_000) / 1_000_000;
  const binding = JSON.stringify({ jobId: request.jobId, provider: request.provider, task: request.task,
    classId: request.classId, materialId: request.materialId, sourceVersion: request.sourceVersion,
    sourceHash: request.sourceHash, requestHash: request.requestHash, model: request.model,
    maxTokens: request.maxTokens, bodyBytes });
  return { binding, bindingHash: hash(binding), reservedUsd,
    request: /** @type {import('./types/existing-budget.ts').AnalysisBudgetRequest} */ (/** @type {unknown} */ (request)) };
}

/** @param {unknown} value @returns {import('./types/existing-budget.ts').BudgetUsage | null} */
function checkedUsage(value) {
  if (value === null || value === undefined) return null;
  requireValue(typeof value === 'object' && !Array.isArray(value)
    && Object.keys(value).every(key => ['prompt_tokens', 'completion_tokens', 'total_tokens'].includes(key))
    && Object.values(value).every(number => Number.isSafeInteger(number) && number >= 0), 'EXISTING_BUDGET_USAGE_INVALID');
  const source = /** @type {Record<string, number | undefined>} */ (value);
  /** @type {import('./types/existing-budget.ts').BudgetUsage} */
  const usage = {};
  for (const key of /** @type {const} */ (['prompt_tokens', 'completion_tokens', 'total_tokens'])) if (source[key] !== undefined) usage[key] = source[key];
  requireValue(usage.total_tokens === undefined || usage.prompt_tokens === undefined || usage.completion_tokens === undefined
    || usage.total_tokens === usage.prompt_tokens + usage.completion_tokens, 'EXISTING_BUDGET_USAGE_INVALID');
  return usage;
}

/** Shares the legacy ledger in place. Opening never creates a missing database,
 * changes an authorization, copies a budget, or sends a provider request.
 * @param {import('./types/existing-budget.ts').ExistingBudgetOptions} [options]
 * @returns {import('./types/existing-budget.ts').ExistingAnalysisBudget}
 */
export function openExistingAnalysisBudget({ databasePath, authorizationPath, expectedApprovalRef, activationPath, readOnly = false, now = Date.now } = {}) {
  for (const path of [databasePath, authorizationPath, activationPath]) if (typeof path === 'string') assertCollectionRecoveryNotIsolated(path);
  requireValue(identifier(expectedApprovalRef) && typeof now === 'function' && typeof readOnly === 'boolean', 'EXISTING_BUDGET_CONFIG_INVALID');
  const approvalRef = expectedApprovalRef;
  const path = regularPath(databasePath), authPath = regularPath(authorizationPath);
  const initialAuthorization = authorization(authPath, expectedApprovalRef);
  const authorizationSignature = JSON.stringify(initialAuthorization);
  const activePath = activationPath ? regularPath(activationPath) : null;
  const initialActivation = activation(activePath, initialAuthorization, path);
  const activationSignature = JSON.stringify(initialActivation);
  const databaseIdentity = lstatSync(path);
  for (const suffix of ['-wal', '-shm', '-journal']) {
    try { regularPath(path + suffix); } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EXISTING_BUDGET_PATH_UNAVAILABLE') throw error;
      // A missing sidecar is normal; existing symlinks are rejected above.
      try { lstatSync(path + suffix); fail('EXISTING_BUDGET_PATH_INVALID'); } catch (check) { if (/** @type {NodeJS.ErrnoException} */ (check).code !== 'ENOENT') throw check; }
    }
  }
  const url = pathToFileURL(path);
  url.search = readOnly ? '?mode=ro' : '?mode=rw'; // mode=rw closes the check/open creation race.
  /** @type {DatabaseSync | undefined} */
  let database;
  let closed = false;
  try {
    database = new DatabaseSync(url.href, { readOnly });
    database.exec('PRAGMA busy_timeout=15000; PRAGMA synchronous=FULL;');
    const table = database.prepare("SELECT type FROM sqlite_master WHERE name='fusion_live_calls'").get();
    requireValue(table?.type === 'table', 'EXISTING_BUDGET_LEDGER_MISSING');
    const columns = /** @type {import('./types/existing-budget.ts').BudgetTableColumn[]} */ (/** @type {unknown} */ (database.prepare('PRAGMA table_info(fusion_live_calls)').all()));
    requireValue(columns.map(item => item.name).join(',') === 'approval_ref,event_id,provider,request_hash,reserved_usd,status,result,created_at'
      && columns.filter(item => item.pk > 0).sort((a, b) => a.pk - b.pk).map(item => item.name).join(',') === 'approval_ref,event_id,provider',
    'EXISTING_BUDGET_LEDGER_INVALID');
  } catch (error) {
    database?.close();
    if (/** @type {NodeJS.ErrnoException} */ (error).code?.startsWith('EXISTING_BUDGET_')) throw error;
    fail('EXISTING_BUDGET_OPEN_FAILED');
  }
  // Open succeeded; retain that definite handle across transaction callbacks.
  const ledger = database;
  function ensureMetadata() {
    ledger.exec(`CREATE TABLE IF NOT EXISTS m028_budget_reservations (
      reservation_id TEXT PRIMARY KEY, approval_ref TEXT NOT NULL, job_id TEXT NOT NULL,
      event_id TEXT NOT NULL UNIQUE, request_hash TEXT NOT NULL, binding_hash TEXT NOT NULL,
      binding_json TEXT NOT NULL, reserved_usd REAL NOT NULL, outcome TEXT NOT NULL,
      usage_json TEXT, created_at INTEGER NOT NULL, UNIQUE(approval_ref,job_id));
      CREATE TABLE IF NOT EXISTS m028_budget_settlements (
      id INTEGER PRIMARY KEY, reservation_id TEXT NOT NULL, outcome TEXT NOT NULL,
      usage_json TEXT, created_at INTEGER NOT NULL);`);
  }
  function checkOpen() {
    requireValue(!closed, 'EXISTING_BUDGET_CLOSED');
    regularPath(path);
    const info = lstatSync(path);
    requireValue(info.dev === databaseIdentity.dev && info.ino === databaseIdentity.ino, 'EXISTING_BUDGET_DATABASE_CHANGED');
  }
  /** @returns {import('./types/existing-budget.ts').EffectiveBudgetAuthorization} */
  function readAuthorization() {
    const settings = authorization(authPath, approvalRef);
    requireValue(JSON.stringify(settings) === authorizationSignature, 'EXISTING_BUDGET_AUTH_CHANGED');
    const active = activation(activePath, settings, path);
    requireValue(JSON.stringify(active) === activationSignature, 'EXISTING_BUDGET_ACTIVATION_CHANGED');
    const allowedTasks = active?.schema === 'kdl.m028.analysis-activation.v2' ? active.tasks : /** @type {import('./types/existing-budget.ts').AnalysisTask[]} */ (['shared_evidence_classification']);
    return active ? { ...settings, allowedTasks, effectiveNotBefore: active.notBefore / 1000, effectiveExpiresAt: active.expiresAt / 1000 }
      : { ...settings, allowedTasks, effectiveNotBefore: settings.notBefore, effectiveExpiresAt: settings.expiresAt };
  }
  function timestamp() {
    const at = now();
    requireValue(Number.isFinite(at) && at >= 0, 'EXISTING_BUDGET_TIME_INVALID');
    return at / 1000;
  }
  /** @template T @param {() => T} action @returns {T} */
  function transaction(action) {
    checkOpen();
    requireValue(!readOnly, 'EXISTING_BUDGET_READ_ONLY');
    const releaseWrite = beginCollectionBudgetWrite(path);
    let started = false;
    try {
      ledger.exec('BEGIN IMMEDIATE'); started = true;
      const result = action();
      ledger.exec('COMMIT'); started = false;
      return result;
    } catch (error) {
      if (started) ledger.exec('ROLLBACK');
      throw error;
    } finally { releaseWrite(); }
  }
  /** @returns {import('./types/existing-budget.ts').BudgetTotals} */
  function totals() {
    const rows = /** @type {Pick<import('./types/existing-budget.ts').BudgetLedgerRow, 'provider' | 'reserved_usd'>[]} */ (/** @type {unknown} */ (ledger.prepare('SELECT provider,reserved_usd FROM fusion_live_calls WHERE approval_ref=?').all(approvalRef)));
    requireValue(rows.every(row => Number.isFinite(row.reserved_usd) && row.reserved_usd >= 0), 'EXISTING_BUDGET_LEDGER_INVALID');
    return { calls: rows.length, reservedUsd: rows.reduce((sum, row) => sum + row.reserved_usd, 0),
      recordSlots: rows.filter(row => row.provider === 'm028_record_slot').length,
      deepseekCalls: rows.filter(row => row.provider === 'deepseek').length,
      comparisonCalls: rows.filter(row => row.provider === 'jev').length };
  }
  /** @param {import('./types/existing-budget.ts').EffectiveBudgetAuthorization} settings @param {import('./types/existing-budget.ts').BudgetTotals} total @param {number} at @returns {import('./types/existing-budget.ts').ExistingBudgetStatus} */
  function publicStatus(settings, total, at) {
    const remainingCalls = Math.max(0, settings.maxCalls - total.calls);
    const modelRoute = at < settings.effectiveNotBefore ? 'not_started' : at >= settings.effectiveExpiresAt ? 'expired'
      : remainingCalls < 2 || total.reservedUsd >= settings.maxUsd ? 'budget_exhausted' : 'enabled';
    return { modelRoute, allowedTasks: [...settings.allowedTasks], remainingCalls, reservedUsd: total.reservedUsd, maxUsd: settings.maxUsd,
      analysisRecordLimit: settings.maxCalls / 2, usedAnalysisRecords: Math.ceil(total.calls / 2),
      remainingAnalysisRecords: Math.floor(remainingCalls / 2), recordSlots: total.recordSlots,
      deepseekCalls: total.deepseekCalls, comparisonCalls: total.comparisonCalls, automaticRetries: 0 };
  }
  /** @param {import('./types/existing-budget.ts').BudgetReservationRow} row */
  function verifyReceipt(row) {
    const receipts = /** @type {Pick<import('./types/existing-budget.ts').BudgetLedgerRow, 'provider' | 'request_hash' | 'reserved_usd'>[]} */ (/** @type {unknown} */ (ledger.prepare('SELECT provider,request_hash,reserved_usd FROM fusion_live_calls WHERE approval_ref=? AND event_id=?').all(approvalRef, row.event_id)));
    const actual = receipts.find(item => item.provider === 'deepseek');
    const slot = receipts.find(item => item.provider === 'm028_record_slot');
    requireValue(receipts.length === 2 && actual?.request_hash === row.request_hash && actual.reserved_usd === row.reserved_usd
      && slot?.request_hash === row.binding_hash && slot.reserved_usd === 0, 'EXISTING_BUDGET_RECEIPT_INVALID');
  }
  return {
    status() { checkOpen(); return publicStatus(readAuthorization(), totals(), timestamp()); },
    reserve(input) {
      const checked = checkedRequest(input), request = checked.request;
      return transaction(() => {
        const settings = readAuthorization(), at = timestamp();
        // Older activations remain classification-only. New features never inherit
        // spending permission merely because they share a provider and ledger.
        if (!settings.allowedTasks.includes(request.task)) return { allowed: false, replay: false, reason: 'task_not_authorized' };
        const hasMetadata = ledger.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='m028_budget_reservations'").get();
        const existing = hasMetadata ? /** @type {import('./types/existing-budget.ts').BudgetReservationRow | undefined} */ (ledger.prepare('SELECT * FROM m028_budget_reservations WHERE approval_ref=? AND job_id=?').get(approvalRef, request.jobId)) : null;
        if (existing) {
          requireValue(existing.binding_hash === checked.bindingHash && existing.binding_json === checked.binding, 'EXISTING_BUDGET_BINDING_CONFLICT');
          verifyReceipt(existing);
          return { allowed: false, replay: true, reservationId: existing.reservation_id, jobId: request.jobId,
            requestHash: request.requestHash, reason: 'already_reserved', outcome: existing.outcome };
        }
        const total = totals(), state = publicStatus(settings, total, at);
        if (state.modelRoute !== 'enabled') return { allowed: false, replay: false, reason: state.modelRoute };
        if (total.reservedUsd + checked.reservedUsd > settings.maxUsd) return { allowed: false, replay: false, reason: 'budget_exhausted' };
        ensureMetadata();
        const reservationId = 'm028-' + hash(approvalRef + '\n' + request.jobId);
        const eventId = 'm028:' + hash(approvalRef + '\n' + request.jobId);
        const insert = ledger.prepare('INSERT INTO fusion_live_calls(approval_ref,event_id,provider,request_hash,reserved_usd,status,result,created_at) VALUES(?,?,?,?,?,?,NULL,?)');
        insert.run(approvalRef, eventId, 'deepseek', request.requestHash, checked.reservedUsd, 'reserved', Math.floor(at));
        insert.run(approvalRef, eventId, 'm028_record_slot', checked.bindingHash, 0, 'record_slot', Math.floor(at));
        ledger.prepare('INSERT INTO m028_budget_reservations VALUES(?,?,?,?,?,?,?,?,?,NULL,?)').run(
          reservationId, approvalRef, request.jobId, eventId, request.requestHash, checked.bindingHash,
          checked.binding, checked.reservedUsd, 'reserved', Math.floor(at));
        return { allowed: true, replay: false, reservationId, jobId: request.jobId, requestHash: request.requestHash };
      });
    },
    settle(input) {
      const fields = /** @type {Record<string, unknown> | null | undefined} */ (input);
      requireValue(fields && identifier(fields.reservationId) && identifier(fields.jobId) && digest(fields.requestHash)
        && ['responded', 'outcome_unknown'].includes(/** @type {string} */ (fields.outcome)), 'EXISTING_BUDGET_SETTLEMENT_INVALID');
      const request = /** @type {import('./types/existing-budget.ts').BudgetSettlementRequest} */ (/** @type {unknown} */ (fields));
      const usage = checkedUsage(request.usage), usageJson = usage === null ? null : JSON.stringify(usage);
      return transaction(() => {
        const row = /** @type {import('./types/existing-budget.ts').BudgetReservationRow | undefined} */ (ledger.prepare('SELECT * FROM m028_budget_reservations WHERE reservation_id=? AND approval_ref=?').get(request.reservationId, approvalRef));
        requireValue(row && row.job_id === request.jobId && row.request_hash === request.requestHash, 'EXISTING_BUDGET_BINDING_CONFLICT');
        verifyReceipt(row);
        if (row.outcome === request.outcome && row.usage_json === usageJson) return { settled: true, duplicate: true, outcome: row.outcome };
        requireValue(row.outcome === 'reserved' || row.outcome === 'outcome_unknown' && request.outcome === 'responded',
          'EXISTING_BUDGET_SETTLEMENT_CONFLICT');
        const at = Math.floor(timestamp());
        ledger.prepare('INSERT INTO m028_budget_settlements(reservation_id,outcome,usage_json,created_at) VALUES(?,?,?,?)').run(row.reservation_id, request.outcome, usageJson, at);
        ledger.prepare('UPDATE m028_budget_reservations SET outcome=?,usage_json=? WHERE reservation_id=?').run(request.outcome, usageJson, row.reservation_id);
        ledger.prepare('UPDATE fusion_live_calls SET status=? WHERE approval_ref=? AND event_id=? AND provider=?').run(
          request.outcome === 'responded' ? 'response_received' : 'outcome_unknown', approvalRef, row.event_id, 'deepseek');
        return { settled: true, duplicate: false, outcome: request.outcome };
      });
    },
    close() { if (!closed) { ledger.close(); closed = true; } },
  };
}
