#!/usr/bin/env node
import path from "node:path";
import process from "node:process";
import { pathToFileURL, fileURLToPath } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { ApprovalServer } from "./approval-server.mjs";
import { createCoCreationMcpServer } from "./mcp-tools.mjs";
import { WorkflowStore } from "./store.mjs";
import { WorkflowService } from "./workflow-service.mjs";
import { ProjectRouter } from "./project-router.mjs";
import { stateDirectoryForRoot } from "./project-location.mjs";

export function parseArguments(argv) {
  const result = {
    projectRoot: process.env.CO_CREATION_PROJECT_ROOT,
    projectId: process.env.CO_CREATION_PROJECT_ID,
    approvalKeyDirectory: process.env.CO_CREATION_KEY_DIR,
  };

  for (let index = 0; index < argv.length; index += 1) {
    const key = argv[index];
    if (key === "--multi-project") result.multiProject = true;
    else if (key === "--project-root") result.projectRoot = argv[++index];
    else if (key === "--project-id") result.projectId = argv[++index];
    else if (key === "--approval-key-dir") result.approvalKeyDirectory = argv[++index];
    else throw new Error(`Unknown argument: ${key}`);
  }

  if (result.multiProject) {
    if (argv.includes("--project-root") || argv.includes("--project-id")) throw new Error("Choose multi-project or fixed-project mode, not both.");
    delete result.projectRoot;
    delete result.projectId;
    return result;
  }
  if (!result.projectRoot) {
    throw new Error("--project-root or CO_CREATION_PROJECT_ROOT is required.");
  }
  if (!path.isAbsolute(result.projectRoot)) {
    throw new Error("The project root must be absolute.");
  }
  result.projectRoot = path.normalize(result.projectRoot);
  if (!result.projectId) {
    result.projectId = path.basename(result.projectRoot)
      .normalize("NFKC")
      .replace(/[^A-Za-z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "co-creation-project";
  }
  if (
    result.projectId.length > 80 ||
    !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(result.projectId)
  ) {
    throw new Error("The project id must match [A-Za-z0-9][A-Za-z0-9._-]* and be at most 80 characters.");
  }
  return result;
}

export async function createRuntime(options) {
  if (options.multiProject) {
    const router = new ProjectRouter({ createProjectRuntime: createRuntime,
      approvalKeyDirectory: options.approvalKeyDirectory,
      forbiddenRoots: [fileURLToPath(new URL("../", import.meta.url))] });
    const mcpServer = createCoCreationMcpServer(router);
    return { router, mcpServer, async close() { await router.close(); await mcpServer.close(); } };
  }
  const store = new WorkflowStore({
    projectRoot: options.projectRoot,
    projectId: options.projectId,
    stateDirectoryName: options.stateDirectoryName ?? await stateDirectoryForRoot(options.projectRoot, { defaultName: ".co-creation" }),
  });
  await store.read();

  let service;
  const approvalServer = new ApprovalServer({
    keyDirectory: options.approvalKeyDirectory,
    onDecision: async (envelope) => service.handleHumanDecision(envelope),
  });
  await approvalServer.start();

  service = new WorkflowService({ store, approvalServer });
  const mcpServer = createCoCreationMcpServer(service);

  return {
    store,
    service,
    approvalServer,
    mcpServer,
    async close() {
      await approvalServer.stop();
      await mcpServer.close();
    },
  };
}

export async function runCli(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const runtime = await createRuntime(options);
  const transport = new StdioServerTransport();
  await runtime.mcpServer.connect(transport);
  console.error(
    options.multiProject ? "Co-Creation MCP running in explicit per-call project mode."
      : `Co-Creation MCP v0.1 running for ${options.projectId}; approvals use ${runtime.approvalServer.address()?.origin}.`,
  );

  const shutdown = async () => {
    try {
      await runtime.close();
    } finally {
      process.exit(0);
    }
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  return runtime;
}

const isDirectRun =
  process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectRun) {
  runCli().catch((error) => {
    console.error(error);
    process.exit(1);
  });
}
