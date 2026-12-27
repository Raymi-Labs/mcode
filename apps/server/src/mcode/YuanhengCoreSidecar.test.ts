// oxlint-disable effecttsgo/node-builtin-import effecttsgo/global-fetch -- Exercise a real native subprocess and its HTTP wire protocol.
import * as NodeHttp from "node:http";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { afterEach, beforeEach, expect, it } from "vite-plus/test";
import { MCODE_IDLE_RUNTIME, type McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { createCoreSidecar } from "./YuanhengCoreSidecar.ts";

const status: McodePlatformStatus = {
  runtime: MCODE_IDLE_RUNTIME,
  baseUrl: "https://meta-api.vip",
  gatewayMode: "sidecar",
  routePreference: "auto",
  connected: true,
  requiresTwoFactor: false,
  websiteUrl: "",
  topupUrl: "",
  userId: "1",
  username: null,
  displayName: null,
  balanceDisplay: null,
  sharedTokenStatus: { state: "ready", tokenId: 1, primaryGroup: null, routedGroups: [] },
  groups: [],
  models: [],
  imageGenerationModels: [],
  lastSyncedAt: null,
};
let root: string;
let core: ReturnType<typeof createCoreSidecar>;
beforeEach(async () => {
  root = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "mcode-sidecar-"));
});
afterEach(async () => {
  await core?.stop();
  await NodeFSP.rm(root, { recursive: true, force: true });
});
it("falls back to the selected HTTPS origin when the binary is absent or cannot run", async () => {
  const path = NodePath.join(root, "broken");
  core = createCoreSidecar(
    root,
    root,
    { MCODE_YUANHENG_CORE_BIN: path },
    "darwin",
    globalThis.fetch,
  );
  expect(await core.sync(status, "synthetic")).toMatchObject({
    sidecarBinaryAvailable: false,
    gatewayEndpoint: "https://meta-api.vip",
  });
  await NodeFSP.writeFile(path, "#!/bin/sh\nexit 1\n", { mode: 0o700 });
  expect(
    await core.sync({ ...status, routePreference: "meta-api.com" }, "synthetic"),
  ).toMatchObject({
    sidecarBinaryAvailable: true,
    sidecarHealthy: false,
    gatewayEndpoint: "https://meta-api.com",
  });
});
it("discovers CLI executables on PATH, in vendor folders and in the active managed Codex package", async () => {
  const make = (path: string, managed?: () => Promise<boolean>) =>
    createCoreSidecar(
      root,
      root,
      { PATH: path, HOME: root },
      "darwin",
      globalThis.fetch,
      undefined,
      undefined,
      managed,
    );
  const bin = NodePath.join(root, ".local", "bin");
  const other = NodePath.join(root, "other");
  await NodeFSP.mkdir(bin, { recursive: true });
  await NodeFSP.mkdir(other);
  await NodeFSP.writeFile(NodePath.join(bin, "claude"), "fixture", { mode: 0o700 });
  const codex = NodePath.join(other, "codex");
  await NodeFSP.writeFile(codex, "fixture", { mode: 0o700 });
  expect(await make("").cliInstalled("claude")).toBe(true);
  expect(await make("").cliInstalled("codex")).toBe(false);
  expect(await make(other).cliInstalled("codex")).toBe(true);
  expect(await make("", async () => true).cliInstalled("codex")).toBe(true);
  await NodeFSP.rm(codex);
  expect(await make("", async () => false).cliInstalled("codex")).toBe(false);
});
const realBinary = process.env.MCODE_TEST_CORE_BIN;
it.each(["fixture", ...(realBinary ? ["native"] : [])])(
  "configures, reloads, switches routes and reaps the %s child",
  async (kind: string) => {
    const resources = NodePath.join(root, "Resources");
    await NodeFSP.mkdir(NodePath.join(resources, "bin"), { recursive: true });
    const fake = NodePath.join(resources, "bin", "yuanheng-core");
    await NodeFSP.writeFile(
      fake,
      `#!${process.execPath}
${await NodeFSP.readFile(new URL("./testing/core.fixture.cjs", import.meta.url), "utf8")}`,
      { mode: 0o700 },
    );
    core = createCoreSidecar(
      root,
      root,
      kind === "native"
        ? { MCODE_YUANHENG_CORE_BIN: realBinary }
        : { MCODE_RESOURCES_PATH: resources },
      "darwin",
      globalThis.fetch,
    );
    const result = await core.sync(status, "synthetic-one");
    expect(result.effectiveGatewayMode).toBe("sidecar");
    expect(result.gatewayEndpoint).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);
    const changed = await core.sync(
      { ...status, routePreference: "nan.meta-api.vip" },
      "synthetic-two",
    );
    expect(changed).toMatchObject({
      gatewayEndpoint: result.gatewayEndpoint,
      activeRoute: "nan.meta-api.vip",
    });
    const { DatabaseSync } = await import("node:sqlite");
    const db = new DatabaseSync(
      NodePath.join(root, "mcode", "yuanheng-core", "yuanheng-switch.db"),
      { readOnly: true },
    );
    try {
      const rows = db.prepare("SELECT settings_config FROM providers WHERE is_current=1").all();
      expect(rows).toHaveLength(2);
      for (const row of rows) expect(row.settings_config).toContain("synthetic-two");
    } finally {
      db.close();
    }
    await core.sync({ ...status, gatewayMode: "direct" }, null);
    expect(core.alive()).toBe(false);
    expect(await NodeFSP.readdir(NodePath.join(root, "mcode"))).toEqual([]);
  },
);

it.runIf(realBinary)(
  "routes the three Claude harness wire formats through the native core with the stored credential",
  async () => {
    const calls: { path: string | undefined; token: unknown }[] = [];
    const upstream = NodeHttp.createServer(async (req, res) => {
      let payload = "";
      for await (const chunk of req) payload += chunk;
      const model = JSON.parse(payload).model;
      calls.push({ path: req.url, token: req.headers.authorization ?? req.headers["x-api-key"] });
      const body =
        req.url === "/v1/responses"
          ? {
              id: "r",
              object: "response",
              status: "completed",
              model,
              output: [
                {
                  id: "m",
                  type: "message",
                  role: "assistant",
                  status: "completed",
                  content: [{ type: "output_text", text: "ok" }],
                },
              ],
              usage: { input_tokens: 1, output_tokens: 1 },
            }
          : req.url === "/v1/chat/completions"
            ? {
                id: "c",
                object: "chat.completion",
                model,
                choices: [
                  {
                    index: 0,
                    message: { role: "assistant", content: "ok" },
                    finish_reason: "stop",
                  },
                ],
                usage: { prompt_tokens: 1, completion_tokens: 1 },
              }
            : {
                id: "m",
                type: "message",
                role: "assistant",
                model,
                content: [{ type: "text", text: "ok" }],
                stop_reason: "end_turn",
                usage: { input_tokens: 1, output_tokens: 1 },
              };
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify(body));
    });
    await new Promise<void>((resolve) => upstream.listen(0, "127.0.0.1", resolve));
    try {
      const address = upstream.address();
      if (!address || typeof address === "string") throw new Error("Missing upstream port");
      core = createCoreSidecar(
        root,
        root,
        { MCODE_YUANHENG_CORE_BIN: realBinary },
        "darwin",
        globalThis.fetch,
      );
      const models: McodePlatformStatus["models"] = [
        "claude-opus-5-5",
        "gpt-6.1-sol",
        "deepseek-v4-pro",
      ].map((id, i) => ({
        id,
        vendorId: "test",
        vendorName: "Test",
        apiFormat: i === 0 ? "anthropic" : i === 1 ? "openai_responses" : "openai_chat",
        recommendedDriver: i === 1 ? "codex" : "claude",
        groups: [],
        supportsImageInput: false,
        reasoningProfile: null,
      }));
      const gateway = await core.sync(
        { ...status, models, baseUrl: "http://127.0.0.1:" + address.port },
        "synthetic-upstream",
      );
      expect(gateway.sidecarHealthy).toBe(true);
      for (const m of models) {
        const response = await globalThis.fetch(gateway.gatewayEndpoint + "/v1/messages", {
          method: "POST",
          headers: { "content-type": "application/json", "x-api-key": "PROXY_MANAGED" },
          body: JSON.stringify({
            model: m.id,
            max_tokens: 20,
            stream: false,
            messages: [{ role: "user", content: "test" }],
          }),
          signal: AbortSignal.timeout(4000),
        });
        expect(await response.json()).toMatchObject({ content: [{ text: "ok" }] });
      }
      expect(calls.map((v) => v.path)).toEqual([
        "/v1/messages",
        "/v1/responses",
        "/v1/chat/completions",
      ]);
      for (const call of calls) expect(call.token).toContain("synthetic-upstream");
    } finally {
      upstream.closeAllConnections();
      await new Promise<void>((resolve) => upstream.close(() => resolve()));
    }
  },
);
