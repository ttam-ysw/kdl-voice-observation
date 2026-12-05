import { readFile, stat } from 'node:fs/promises';
import { isAbsolute, parse, relative, resolve, sep } from 'node:path';
import { ensureNoLinks } from '../scripts/files.mjs';
import { createSharedDeepSeekClassifier } from './m028-deepseek-classifier.mjs';
import { createDeepSeekAdvisor } from './m028-deepseek-advisor.mjs';
import { readProviderKeyFile } from './m028-secret-files.mjs';
import { assertCollectionRuntimeBinding } from './core/writer-maintenance.mjs';
import { assertCollectionRecoveryNotIsolated } from './core/recovery-isolation.mjs';

const MODEL = 'deepseek-flash';
const keyNames = ['KDL_SHARED_DEEPSEEK_KEY', 'KDL_FUSION_DEEPSEEK_KEY'];
/** @param {string} code */
const fail = code => Object.assign(Error(code), { code });
/** @param {import('./types/classification-runtime.ts').ClassificationEnvironment} env */
export function clearSharedClassificationKeys(env) { for (const key of keyNames) delete env[key]; }
/** @param {string} root @param {string} target */
function inside(root, target) {
  const suffix = relative(root, target);
  return !isAbsolute(suffix) && suffix !== '..' && !suffix.startsWith('..' + sep);
}
/** @param {unknown} path @param {string | undefined} publicDirectory @param {boolean} admissionOnly @returns {Promise<import('./types/classification-runtime.ts').ClassificationSettings>} */
async function configuration(path, publicDirectory, admissionOnly) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw fail('DEPLOYMENT_SHARED_CLASSIFICATION_CONFIG_REQUIRED');
  try {
    await ensureNoLinks(parse(path).root, path);
    if ((await stat(path)).size > 8192) throw Error();
    const value = /** @type {Record<string, unknown> | null | undefined} */ (/** @type {unknown} */ (JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, ''))));
    const fields = ['authorizationPath', 'databasePath', 'approvalRef', 'activationPath', 'model', 'keyFile'];
    if (!value || typeof value !== 'object' || Array.isArray(value)
      || Object.keys(value).some(key => !fields.includes(key))
      || value.model !== MODEL || typeof value.approvalRef !== 'string' || !value.approvalRef.trim()
      || value.approvalRef.length > 200) throw Error();
    const privatePaths = [path, value.authorizationPath, value.databasePath, value.activationPath, ...(value.keyFile === undefined ? [] : [value.keyFile])];
    if (privatePaths.some(file => typeof file !== 'string' || !isAbsolute(file))
      || new Set(privatePaths.map(file => resolve(/** @type {string} */ (file)).toLowerCase())).size !== privatePaths.length) throw Error();
    for (const file of privatePaths) {
      if (publicDirectory && inside(resolve(publicDirectory), resolve(/** @type {string} */ (file)))) throw Error();
      if (!(admissionOnly && file === value.keyFile)) await ensureNoLinks(parse(/** @type {string} */ (file)).root, /** @type {string} */ (file));
    }
    // The original field and private-path checks above establish this configuration.
    return /** @type {import('./types/classification-runtime.ts').ClassificationSettings} */ (/** @type {unknown} */ (value));
  } catch { throw fail('DEPLOYMENT_SHARED_CLASSIFICATION_CONFIG_INVALID'); }
}

/** Explicit activation only. This factory never creates allowance or stores a key.
 * @param {import('./types/classification-runtime.ts').ClassificationEnvironment} env
 * @param {import('./types/classification-runtime.ts').ClassificationRuntimeOptions} [options]
 * @returns {Promise<import('./types/classification-runtime.ts').SharedClassificationRuntime>}
 */
export async function openSharedClassificationRuntime(env, { check = false, admissionOnly = false, publicDirectory, now = Date.now,
  expectedBudgetPath, maintenanceDirectory, openBudget, createClassifier = createSharedDeepSeekClassifier, createAdvisor = createDeepSeekAdvisor } = {}) {
  if (![undefined, '0', '1'].includes(/** @type {string | undefined} */ (env.KDL_SHARED_CLASSIFICATION))) {
    clearSharedClassificationKeys(env);
    throw fail('DEPLOYMENT_SHARED_CLASSIFICATION_SETTING_INVALID');
  }
  if (env.KDL_SHARED_CLASSIFICATION !== '1') return { classifier: undefined, advisor: undefined, budget: undefined,
    admission: () => false, status: () => ({ enabled: false, available: false, modelRoute: 'disabled', keyConfigured: false }), close() {} };
  let apiKey = admissionOnly ? undefined : env.KDL_SHARED_DEEPSEEK_KEY ?? env.KDL_FUSION_DEEPSEEK_KEY;
  const conflictingKeys = !admissionOnly && env.KDL_SHARED_DEEPSEEK_KEY && env.KDL_FUSION_DEEPSEEK_KEY
    && env.KDL_SHARED_DEEPSEEK_KEY !== env.KDL_FUSION_DEEPSEEK_KEY;
  clearSharedClassificationKeys(env);
  /** @type {import('./types/classification-runtime.ts').RuntimeBudgetPort | undefined} */
  let budget;
  try {
    const settings = await configuration(env.KDL_SHARED_CLASSIFICATION_CONFIG, publicDirectory, admissionOnly);
    for (const path of [settings.databasePath, settings.authorizationPath, settings.activationPath]) assertCollectionRecoveryNotIsolated(path);
    if (maintenanceDirectory) assertCollectionRuntimeBinding(maintenanceDirectory, { budgetPath: settings.databasePath,
      authorizationPath: settings.authorizationPath, activationPath: settings.activationPath });
    // Bind the very settings object used below. A private config may have changed
    // since the managed launcher's earlier check; never open a different ledger.
    if (expectedBudgetPath !== undefined) {
      const selected = typeof expectedBudgetPath === 'string' && isAbsolute(expectedBudgetPath) ? resolve(expectedBudgetPath) : undefined;
      const actual = resolve(settings.databasePath);
      if (!selected || (process.platform === 'win32' ? selected.toLowerCase() !== actual.toLowerCase() : selected !== actual))
        throw fail('DEPLOYMENT_SHARED_CLASSIFICATION_BUDGET_BINDING_MISMATCH');
    }
    const keyFiles = admissionOnly ? [] : [settings.keyFile, env.KDL_SHARED_DEEPSEEK_KEY_FILE, env.KDL_FUSION_DEEPSEEK_KEY_FILE].filter(value => value !== undefined);
    if (new Set(keyFiles).size > 1 || keyFiles.length && apiKey !== undefined) throw fail('DEPLOYMENT_SHARED_CLASSIFICATION_KEY_CONFLICT');
    if (keyFiles.length) {
      try { apiKey = await readProviderKeyFile(keyFiles[0], { provider: 'deepseek', forbiddenRoots: publicDirectory ? [publicDirectory] : [] }); }
      catch { throw fail('DEPLOYMENT_SHARED_CLASSIFICATION_KEY_FILE_INVALID'); }
    }
    const keyConfigured = typeof apiKey === 'string' && /^[A-Za-z0-9._~+/=-]{20,4096}$/.test(apiKey);
    if (conflictingKeys) throw fail('DEPLOYMENT_SHARED_CLASSIFICATION_KEY_CONFLICT');
    if (!check && !admissionOnly && !keyConfigured) throw fail('DEPLOYMENT_SHARED_CLASSIFICATION_KEY_REQUIRED');
    const createBudget = openBudget ?? (await import('./m028-existing-budget.mjs')).openExistingAnalysisBudget;
    budget = createBudget({ databasePath: settings.databasePath, authorizationPath: settings.authorizationPath,
      expectedApprovalRef: settings.approvalRef, ...(settings.activationPath ? { activationPath: settings.activationPath } : {}),
      readOnly: check || admissionOnly, now });
    let closed = false;
    /** @returns {import('./types/classification-runtime.ts').ActiveClassificationStatus | import('./types/classification-runtime.ts').ClosedClassificationStatus} */
    const status = () => {
      if (closed) return { enabled: true, available: false, modelRoute: 'closed', keyConfigured: false };
      const state = /** @type {import('./types/classification-runtime.ts').RuntimeBudgetPort} */ (budget).status();
      return { ...state, enabled: true, available: (admissionOnly || keyConfigured) && state.modelRoute === 'enabled', keyConfigured,
        requestedModel: MODEL, checkOnly: check, ...(admissionOnly ? { admissionOnly: true } : {}) };
    };
    // Read current authorization now; malformed or mismatched bindings fail startup.
    status();
    let provider = check || admissionOnly ? undefined : createClassifier({ apiKey: /** @type {string} */ (apiKey), model: MODEL, budget });
    let adviceProvider = check || admissionOnly ? undefined : createAdvisor({ apiKey: /** @type {string} */ (apiKey), model: MODEL, budget });
    apiKey = undefined;
    const available = () => {
      try { const state = status(); return state.available && (state.allowedTasks ?? ['shared_evidence_classification']).includes('shared_evidence_classification')
        && (typeof /** @type {import('./types/classification-providers.ts').ClassifierPort} */ (provider).available === 'function' ? /** @type {() => boolean} */ (/** @type {import('./types/classification-providers.ts').ClassifierPort} */ (provider).available)() : /** @type {import('./types/classification-providers.ts').ClassifierPort} */ (provider).available); }
      catch { return false; }
    };
    const classifier = provider ? { ...provider, available,
      /** @param {import('./types/classification-providers.ts').SharedClassifierInput} input */
      async classify(input) {
      if (!available()) throw fail('CLASSIFICATION_BUDGET_DENIED');
      return /** @type {import('./types/classification-providers.ts').ClassifierPort} */ (provider).classify(input);
    } } : undefined;
    /** @param {'classroom_guidance' | 'interview_followup'} [task] */
    const adviceAvailable = task => {
      try { const state = status(); return Boolean(state.available && adviceProvider?.available
        && (task ? state.allowedTasks?.includes(task) : state.allowedTasks?.some(value => ['classroom_guidance', 'interview_followup'].includes(value)))); }
      catch { return false; }
    };
    /** @overload @param {'classroom_guidance'} task @param {'generateClassroomGuidance'} method @returns {import('./types/classification-providers.ts').AdvisorPort['generateClassroomGuidance']} */
    /** @overload @param {'interview_followup'} task @param {'generateInterviewFollowup'} method @returns {import('./types/classification-providers.ts').AdvisorPort['generateInterviewFollowup']} */
    /** @param {'classroom_guidance' | 'interview_followup'} task @param {'generateClassroomGuidance' | 'generateInterviewFollowup'} method @returns {(input: unknown) => Promise<unknown>} */
    const adviceCall = (task, method) => async input => {
      if (!adviceAvailable(task)) throw fail('ADVICE_BUDGET_DENIED');
      // The overload binds each method to its own input. This call-signature
      // annotation only expresses that pairing; it does not validate a payload.
      return /** @type {(input: unknown) => Promise<unknown>} */ (/** @type {import('./types/classification-providers.ts').AdvisorPort} */ (adviceProvider)[method])(input);
    };
    const advisor = adviceProvider ? { available: adviceAvailable,
      generateClassroomGuidance: adviceCall('classroom_guidance', 'generateClassroomGuidance'),
      generateInterviewFollowup: adviceCall('interview_followup', 'generateInterviewFollowup') } : undefined;
    return { classifier, advisor, budget, status,
      /** @param {import('./types/existing-budget.ts').AnalysisTask} task */
      admission(task) { try { const value = status(); return value.available && (value.allowedTasks ?? ['shared_evidence_classification']).includes(task); } catch { return false; } },
      close() {
      if (closed) return;
      closed = true;
      provider = undefined;
      adviceProvider = undefined;
      /** @type {import('./types/classification-runtime.ts').RuntimeBudgetPort} */ (budget).close();
    } };
  } catch (error) {
    apiKey = undefined;
    budget?.close();
    if (/^(?:DEPLOYMENT_SHARED_CLASSIFICATION_[A-Z_]+|COLLECTION_RECOVERY_ISOLATED)$/.test(/** @type {string} */ (/** @type {{code?: unknown} | null | undefined} */ (error)?.code ?? ''))) throw error;
    throw fail('DEPLOYMENT_SHARED_CLASSIFICATION_BUDGET_INVALID');
  }
}
