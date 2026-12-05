import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import {
  APPROVAL_THREAT_BOUNDARY,
  ApprovalServer,
  createDecisionSigningPayload,
} from "../src/approval-server.mjs";
import { sha256, stableStringify } from "../src/contracts.mjs";

async function createFixture(t, onDecision = async () => {}) {
  const keyDirectory = await fs.mkdtemp(
    path.join(os.tmpdir(), "co-creation-approval-"),
  );
  const server = new ApprovalServer({ keyDirectory, onDecision });
  await server.start();
  t.after(async () => {
    await server.stop();
    await fs.rm(keyDirectory, { recursive: true, force: true });
  });
  return { server, keyDirectory };
}

function issueDesignGate(server, overrides = {}) {
  return server.issueGate({
    gateId: "gate-design-source",
    gateType: "DESIGN_SOURCE",
    projectId: "kdl-observation",
    goalId: "M006",
    title: "选择设计来源",
    summary: "请选择使用手稿或授权 AI 自主设计。",
    choices: [
      { value: "USE_EXISTING_SKETCH", label: "使用现有手稿" },
      { value: "USER_WILL_DRAW", label: "我先画一个手稿" },
      { value: "AI_AUTONOMOUS", label: "由 AI 自主设计" },
      { value: "DEFER", label: "暂缓" },
    ],
    basis: {
      scope: ["开始观察页面"],
      acceptanceCriteria: ["用户可在浏览器中完成测试"],
      boundaries: ["不接入真实后端"],
    },
    ...overrides,
  });
}

test("GET renders a strict, escaped, self-contained Chinese approval page", async (t) => {
  const { server } = await createFixture(t);
  const marker = '<img src=x onerror="alert(1)">';
  const gate = issueDesignGate(server, {
    title: `选择来源 ${marker}`,
    summary: `摘要 ${marker}`,
    basis: {
      scope: [marker],
      acceptanceCriteria: [marker],
      boundaries: [marker],
    },
  });

  const response = await fetch(gate.url);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(
    response.headers.get("content-security-policy"),
    /default-src 'none'/,
  );
  assert.match(response.headers.get("content-security-policy"), /form-action 'self'/);
  assert.equal(response.headers.get("cache-control"), "no-store");
  assert.ok(!html.includes(marker));
  assert.ok(html.includes("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;"));
  assert.match(html, /目标/);
  assert.match(html, /范围/);
  assert.match(html, /验收标准/);
  assert.match(html, /高级技术信息/);
  assert.match(html, /设计来源选择/);
  assert.match(html, /有原始手稿/);
  assert.match(html, /对话中直接拖入图片/);
  assert.match(html, /这一步只确认设计资料由谁提供/);
  assert.doesNotMatch(html, /原始手稿文件路径/);
  assert.doesNotMatch(html, /name="artifactRef"/);
  assert.equal((html.match(/name="decision"/g) ?? []).length, 3);
  assert.doesNotMatch(html, /DESIGN_SOURCE:/);
  assert.ok(html.includes(APPROVAL_THREAT_BOUNDARY));
  assert.equal(server.hasLiveToken(gate.tokenHash), true);
});

test("POST records a signed DESIGN_SOURCE decision and consumes the token once", async (t) => {
  const decisions = [];
  const { server, keyDirectory } = await createFixture(t, async (decision) => {
    decisions.push(decision);
  });
  const gateInput = {
    gateId: "gate-design-source",
    gateType: "DESIGN_SOURCE",
    projectId: "kdl-observation",
    goalId: "M006",
    title: "选择设计来源",
    summary: "请选择使用手稿或授权 AI 自主设计。",
    choices: [
      { value: "USE_EXISTING_SKETCH", label: "使用现有手稿" },
      { value: "USER_WILL_DRAW", label: "我先画一个手稿" },
      { value: "AI_AUTONOMOUS", label: "由 AI 自主设计" },
      { value: "DEFER", label: "暂缓" },
    ],
    basis: {
      scope: ["开始观察页面"],
      acceptanceCriteria: ["用户可在浏览器中完成测试"],
      boundaries: ["不接入真实后端"],
    },
  };
  const gate = server.issueGate(gateInput);
  const body = new URLSearchParams({
    decision: "USER_WILL_DRAW",
  });
  const first = await fetch(gate.url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  assert.equal(first.status, 200);
  assert.equal(server.hasLiveToken(gate.tokenHash), false);
  assert.equal(decisions.length, 1);
  assert.deepEqual(decisions[0].fields, {});
  assert.equal(decisions[0].decision, "USER_WILL_DRAW");
  assert.match(decisions[0].signature, /^[a-f0-9]{64}$/);
  assert.match(decisions[0].keyId, /^[a-f0-9]{16}$/);

  const normalizedChoices = gateInput.choices.map((choice) => ({
    ...choice,
    description: "",
  }));
  const signingPayload = createDecisionSigningPayload({
    gate: { ...gateInput, choices: normalizedChoices },
    basis: gateInput.basis,
    decision: decisions[0].decision,
    fields: decisions[0].fields,
    decidedAt: decisions[0].decidedAt,
    tokenHash: decisions[0].tokenHash,
  });
  const key = await fs.readFile(path.join(keyDirectory, "approval.key"));
  const expectedSignature = createHmac("sha256", key)
    .update(stableStringify(signingPayload))
    .digest("hex");
  assert.equal(decisions[0].signature, expectedSignature);
  assert.equal(decisions[0].keyId, sha256(key).slice(0, 16));

  const second = await fetch(gate.url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body,
  });
  assert.equal(second.status, 410);
  assert.equal(decisions.length, 1);
});

test("approval page translates structured verification data into readable Chinese", async (t) => {
  const { server } = await createFixture(t);
  const gate = issueDesignGate(server, {
    basis: {
      scope: ["测试确认页"],
      acceptanceCriteria: ["页面便于阅读"],
      verificationRequirements: [{ type: "DEMO_LAUNCH", required: true }],
      verificationEvidence: [{
        type: "DEMO_LAUNCH",
        status: "PASSED",
        environment: { kind: "DESKTOP_BROWSER", details: "本机测试" },
        limitations: ["不代表真机"],
      }],
      uiImpactLevel: 2,
    },
  });

  const response = await fetch(gate.url);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /Demo 可以启动/);
  assert.match(html, /桌面浏览器：本机测试/);
  assert.match(html, /2 级：新增页面/);
  assert.doesNotMatch(html, /\{"type":"DEMO_LAUNCH"/);
});

test("DESIGN_SOURCE rejects hidden artifact path fields and keeps the token live", async (t) => {
  const decisions = [];
  const { server } = await createFixture(t, async (decision) => decisions.push(decision));
  const gate = issueDesignGate(server);
  const response = await fetch(gate.url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      decision: "USER_WILL_DRAW",
      artifactRef: "design/sketch.png",
    }),
  });

  assert.equal(response.status, 400);
  assert.equal(server.hasLiveToken(gate.tokenHash), true);
  assert.equal(decisions.length, 0);
});

test("Demo acceptance page exposes the registered entry, instructions and test boundary", async (t) => {
  const { server } = await createFixture(t);
  const gate = server.issueGate({
    gateId: "gate-demo",
    gateType: "UI_DEMO_ACCEPTANCE",
    projectId: "kdl-observation",
    goalId: "M006",
    title: "验收纯前端 Demo",
    summary: "请在浏览器中运行测试。",
    choices: [{ value: "ACCEPT", label: "接受" }],
    basis: {
      scope: ["开始观察页面"],
      acceptanceCriteria: ["点击状态正确"],
      outOfScope: ["真实后端"],
      currentDemoLaunchInstruction: "启动本地 Demo 后打开链接",
      currentDemoCoveredStates: ["默认", "错误"],
      currentDemoTargetViewports: ["390x844"],
      currentDemoEntryArtifact: {
        kind: "file",
        ref: "demo/index.html",
        path: path.join(os.tmpdir(), "demo.html"),
        sha256: "a".repeat(64),
      },
    },
  });

  const response = await fetch(gate.url);
  const html = await response.text();
  assert.equal(response.status, 200);
  assert.match(html, /demo\/index\.html/);
  assert.match(html, /启动本地 Demo/);
  assert.match(html, /不代表后端/);
});

test("POST rejects an illegal option without consuming the token", async (t) => {
  const decisions = [];
  const { server } = await createFixture(t, async (decision) => {
    decisions.push(decision);
  });
  const gate = issueDesignGate(server);
  const response = await fetch(gate.url, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ decision: "INJECTED_OPTION" }),
  });
  assert.equal(response.status, 400);
  assert.equal(server.hasLiveToken(gate.tokenHash), true);
  assert.equal(decisions.length, 0);
});

test("POST accepts only application/x-www-form-urlencoded", async (t) => {
  const { server } = await createFixture(t);
  const gate = issueDesignGate(server);
  const response = await fetch(gate.url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ decision: "AI_AUTONOMOUS" }),
  });
  assert.equal(response.status, 415);
  assert.equal(server.hasLiveToken(gate.tokenHash), true);
});

test("constructor rejects every non-127.0.0.1 host", () => {
  for (const host of ["0.0.0.0", "localhost", "::1", "192.168.1.2"]) {
    assert.throws(
      () => new ApprovalServer({ host, onDecision: async () => {} }),
      /exactly 127\.0\.0\.1/,
    );
  }
});
