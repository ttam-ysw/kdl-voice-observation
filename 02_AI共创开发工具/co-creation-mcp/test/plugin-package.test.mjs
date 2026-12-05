import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { parseArguments } from "../src/server.mjs";

const pluginRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function readJson(relativePath) {
  return JSON.parse(await readFile(path.join(pluginRoot, relativePath), "utf8"));
}

test("plugin manifest and MCP descriptor are portable and complete", async () => {
  const manifest = await readJson(".codex-plugin/plugin.json");
  const packageMetadata = await readJson("package.json");
  const mcp = await readJson(".mcp.json");

  assert.equal(manifest.name, "co-creation-mcp");
  assert.match(manifest.version, /^\d+\.\d+\.\d+(?:\+codex\.[A-Za-z0-9.-]+)?$/);
  assert.equal(manifest.version.split("+")[0], packageMetadata.version);
  assert.equal(manifest.mcpServers, "./.mcp.json");
  assert.equal(manifest.skills, "./skills/");
  assert.equal(Array.isArray(manifest.interface.defaultPrompt), true);
  assert.equal(manifest.interface.defaultPrompt.length <= 3, true);
  assert.equal(Object.keys(mcp.mcpServers).length, 1);

  const descriptor = mcp.mcpServers["co-creation-workflow"];
  assert.equal(descriptor.command, "node");
  assert.deepEqual(descriptor.args, ["dist/server.mjs", "--multi-project"]);
  assert.equal(descriptor.cwd, ".");
  assert.doesNotMatch(JSON.stringify(mcp), /KDL|[A-Z]:\\\\/);
  assert.equal(JSON.stringify(mcp).includes("marketplace"), false);
});

test("CLI rejects a relative project root before resolving it", () => {
  assert.throws(
    () => parseArguments(["--project-root", "relative-project", "--project-id", "test-project"]),
    /must be absolute/,
  );
});
