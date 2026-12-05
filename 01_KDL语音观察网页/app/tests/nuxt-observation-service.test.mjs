import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';

// Existing business scenarios, independently executed with the migrated
// service. The coordinator/domain remain their original implementations here,
// so this specifically catches changes to command/receipt/audio behavior.
const sourceFile = new URL('./m014-integration.test.mjs', import.meta.url);
let source = await readFile(sourceFile, 'utf8');
assert.ok(source.includes("import test from 'node:test';"), 'FIRST_TEXT_TEST_REGISTRATION_CHANGED');
assert.ok(source.includes("from '../data/observation-service.mjs'"), 'FIRST_TEXT_SERVICE_BASELINE_IMPORT_CHANGED');
source = source.replace("import test from 'node:test';", "import { test as registerTest } from 'node:test'; const test = (name, fn) => registerTest('TS first-text service / ' + name, fn);");
source = source.replace("from '../data/observation-service.mjs'", "from '../frontend-pilot/src/services/observation-service.ts'");
source = source.replace(/from (['"])(\.[^'"]+)\1/g, (_all, _quote, path) => 'from ' + JSON.stringify(new URL(path, sourceFile).href));
await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));
