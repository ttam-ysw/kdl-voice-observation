import { readFileSync } from 'node:fs';
import Ajv2020 from 'ajv/dist/2020.js';
import addFormats from 'ajv-formats';

// All schemas and references are loaded locally; never fetch schema URLs.
const ajv = new Ajv2020({ allErrors: true, strict: true, strictRequired: false });
addFormats(ajv);
const names = ['observation-local', 'ledger-snapshot', 'audio-index'];
for (const name of names) {
  const schema = JSON.parse(readFileSync(new URL(`../../schemas/${name}.schema.json`, import.meta.url), 'utf8'));
  ajv.addSchema(schema, `https://kdl.example/schemas/${name}.schema.json`);
}
export function schemaErrors(name, value) {
  const validate = ajv.getSchema(`https://kdl.example/schemas/${name}.schema.json`);
  if (!validate) throw new Error(`Unknown schema: ${name}`);
  return validate(value) ? [] : validate.errors.map(e => `${e.instancePath || '/'} ${e.message}`);
}
