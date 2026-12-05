import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { isAbsolute, relative, resolve } from 'node:path';
import { build } from 'vite';
import vue from '@vitejs/plugin-vue';

const cache = new Map(), hash = bytes => createHash('sha256').update(bytes).digest('hex');
/** Compile the real Vue component and its locked dependencies, including lazy
 * recovery imports. No module is mocked or silently omitted by a bare-import
 * allowlist. The existing fixture server still owns all networking and CSP. */
export function browserVueBundle(fixture) {
  assert.match(fixture, /^\/tests\/fixtures\/[a-z0-9-]+\.mjs$/);
  if (!cache.has(fixture)) cache.set(fixture, (async () => {
    const root = process.cwd(), fingerprints = {};
    async function fingerprint(id) {
      const path = id.split('?')[0]; if (!isAbsolute(path)) return;
      const name = relative(root, path).replaceAll('\\', '/');
      if (name.startsWith('../') || isAbsolute(name) || fingerprints['/' + name]) return;
      fingerprints['/' + name] = hash(await readFile(path));
    }
    const result = await build({ root, configFile: false, logLevel: 'warn',
      define: { 'process.env.NODE_ENV': JSON.stringify('production'), __VUE_OPTIONS_API__: true, __VUE_PROD_DEVTOOLS__: false, __VUE_PROD_HYDRATION_MISMATCH_DETAILS__: false }, plugins: [vue(), {
      name: 'fixture-source-fingerprints', async transform(_code, id) { if (!id.startsWith('\0')) await fingerprint(id); },
    }], build: { write: false, minify: false, cssCodeSplit: false,
      lib: { entry: resolve(root, '.' + fixture), formats: ['es'], fileName: 'fixture' },
      rollupOptions: { output: { inlineDynamicImports: true } },
    } });
    const output = (Array.isArray(result) ? result : [result]).flatMap(value => value.output);
    const chunks = output.filter(value => value.type === 'chunk');
    assert.equal(chunks.length, 1, 'Fixture must retain one real Vue runtime and resolve dynamic imports locally');
    assert.equal(chunks[0].imports.length, 0, 'Fixture cannot fetch external dependencies');
    const tokens = resolve(root, 'frontend-pilot/src/ui/tokens.css'); await fingerprint(tokens);
    await fingerprint(resolve(root, 'package-lock.json'));
    const styles = (await readFile(tokens, 'utf8')) + '\n' + output.filter(value => value.type === 'asset' && value.fileName.endsWith('.css')).map(value => String(value.source)).join('\n');
    return { sources: new Map([[fixture, chunks[0].code]]), fingerprints, styles, bundleSha256: hash(chunks[0].code) };
  })());
  return cache.get(fixture);
}
