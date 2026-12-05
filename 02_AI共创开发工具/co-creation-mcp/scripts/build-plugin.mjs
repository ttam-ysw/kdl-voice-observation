import { build } from "esbuild";
import { fileURLToPath } from "node:url";
import path from "node:path";

// No installation-time npm/network or dependency on the developer's repository.
const root = fileURLToPath(new URL("../", import.meta.url));
await build({ absWorkingDir: root, entryPoints: ["src/server.mjs"], outfile: path.join(root, "dist/server.mjs"),
  bundle: true, platform: "node", target: "node20", format: "esm", packages: "bundle",
  banner: { js: 'import { createRequire as __createRequire } from "node:module"; const require = __createRequire(import.meta.url);' },
  legalComments: "eof" });
