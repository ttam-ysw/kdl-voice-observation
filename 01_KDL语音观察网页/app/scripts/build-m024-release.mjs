import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { appRoot } from './files.mjs';
import { buildDeploymentRelease } from './build-m023-release.mjs';

if (process.argv.slice(2).length) throw Error('DEPLOYMENT_ARGUMENT_INVALID');
const parent = resolve(appRoot, 'release-m024'); await mkdir(parent, { recursive: true });
const root = resolve(parent, new Date().toISOString().replaceAll(/[:.]/g, '-'));
const result = await buildDeploymentRelease(root, { production: true });
console.log(JSON.stringify({ directory: root, sha256: result.sha256, frontendSha256: result.frontendSha256, files: Object.keys(result.files).length }));
