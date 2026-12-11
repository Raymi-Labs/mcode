import { CodexInstallation } from "../provider/CodexInstallation.ts";
import * as ModelManifest from "../provider/ModelManifest.ts";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ConfigProvider from "effect/ConfigProvider";
import * as TestClock from "effect/testing/TestClock";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Settings from "../serverSettings.ts";
import * as Platform from "./McodePlatformService.ts";
import * as ServerConfig from "../config.ts";
import * as ServerSecretStore from "../auth/ServerSecretStore.ts";
const dependencies = Settings.layerTest().pipe(
  Layer.provideMerge(
    CodexInstallation.layer.pipe(
      Layer.provide(Layer.merge(ModelManifest.layerTest, FetchHttpClient.layer)),
    ),
  ),
  Layer.provideMerge(ServerSecretStore.layer),
  Layer.provideMerge(ServerConfig.layerTest(process.cwd(), { prefix: "mcode-platform-test-" })),
  Layer.provideMerge(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer)),
);
const isolated = Layer.mergeAll(
  Layer.succeed(HostProcess.Environment, { PATH: "" }),
  Layer.succeed(HostProcess.HomeDirectory, "/nonexistent-test-home"),
  ConfigProvider.layer(ConfigProvider.fromEnv({ env: { MCODE_PLATFORM_MOCK: "1" } })),
);
const fixture = Platform.layer.pipe(Layer.provideMerge(dependencies), Layer.provide(isolated));
it.effect("syncs password login, checks catalog ownership and clears sessions on logout", () =>
  Effect.gen(function* () {
    const p = yield* Platform.McodePlatformService;
    const a = yield* p.loginPassword({ username: "alice", password: "mock-password" });
    assert.deepEqual(a.balanceDisplay, { amount: 50, symbol: "$", rawQuota: 25000000 });
    assert.deepEqual(a.sharedTokenStatus.routedGroups, ["standard", "premium"]);
    assert.deepEqual(a.imageGenerationModels, ["gpt-image-1"]);
    assert.equal(
      a.models.find((m) => m.id === "gpt-6.1-sol")?.reasoningProfile?.supportedLevels.at(-1),
      "ultra",
    );
    assert.equal(a.models.find((m) => m.id === "deepseek-v4-pro")?.supportsImageInput, false);
    const billing = yield* p.getBillingSummary({ startTimestamp: 1, endTimestamp: 1001 });
    assert.equal(billing.accountId, a.userId);
    assert.equal(billing.amount, "0.246912");
    assert.deepEqual(a.models.find((m) => m.id === "gpt-6.1-sol")?.serviceTiers, [
      "default",
      "priority",
    ]);
    const key = (yield* p.getResolvedCredentials()).sharedApiToken;
    assert.isString(key);
    yield* p.updatePreferences({ selectedFilterGroup: "premium", routePreference: "meta-api.com" });
    assert.equal((yield* p.refresh({ forcePricing: true })).selectedFilterGroup, "premium");
    const fs = yield* FileSystem.FileSystem;
    const path = (yield* ServerConfig.ServerConfig).stateDir + "/mcode/platform-state.json";
    const cached = yield* fs.readFileString(path);
    assert.notInclude(cached, key!);
    assert.notInclude(cached, a.userId!);
    assert.notInclude(cached, "mock-password");
    const b = yield* p.loginPassword({ username: "bob", password: "secret" });
    assert.notEqual(a.userId, b.userId);
    yield* fs.writeFileString(path, cached);
    assert.isNull((yield* p.getStatus()).username);
    assert.isFalse(yield* fs.exists(path));
    yield* p.logout();
    assert.isNull((yield* p.getResolvedCredentials()).sharedApiToken);
    assert.isFalse((yield* p.getStatus()).connected);
  }).pipe(Effect.provide(fixture)),
);
it.effect("retains only the pending cookie until successful two-factor verification", () =>
  Effect.gen(function* () {
    const p = yield* Platform.McodePlatformService;
    const pending = yield* p.loginPassword({ username: "alice+2fa", password: "demo" });
    assert.isTrue(pending.requiresTwoFactor);
    assert.isFalse(pending.connected);
    yield* Effect.flip(p.verifyTwoFactor({ code: "invalid" }));
    assert.isTrue((yield* p.getStatus()).requiresTwoFactor);
    const a = yield* p.verifyTwoFactor({ code: "123456" });
    assert.isTrue(a.connected);
    assert.isFalse(a.requiresTwoFactor);
    yield* Effect.flip(p.verifyTwoFactor({ code: "123456" }));
  }).pipe(Effect.provide(fixture)),
);
it.effect("expires, cancels and exchanges browser challenges with the private verifier", () =>
  Effect.gen(function* () {
    const p = yield* Platform.McodePlatformService;
    assert.deepEqual(yield* p.getBrowserAuthProviders(), ["github", "google"]);
    const old = yield* p.startBrowserLogin({ provider: "google" });
    yield* TestClock.adjust("5 minutes");
    assert.equal((yield* p.pollBrowserLogin(old)).state, "expired");
    const canceled = yield* p.startBrowserLogin({ provider: "google" });
    yield* p.cancelBrowserLogin(canceled);
    assert.equal((yield* p.pollBrowserLogin(canceled)).state, "expired");
    const active = yield* p.startBrowserLogin({ provider: "github" });
    assert.equal(new URL(active.authorizationUrl).origin, "https://meta-api.vip");
    assert.equal((yield* p.getStatus()).topupUrl, "https://meta-api.vip/console/topup");
    assert.equal((yield* p.pollBrowserLogin(active)).state, "pending");
    yield* TestClock.adjust("3 seconds");
    const result = yield* p.pollBrowserLogin(active);
    assert.equal(result.state, "completed");
    assert.equal(result.status?.username, "github-user");
  }).pipe(Effect.provide(fixture)),
);

it.effect("rebuilds managed credentials from the saved session during server startup", () =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const auth =
      (yield* ServerConfig.ServerConfig).stateDir + "/mcode/providers/meta-codex/home/auth.json";
    yield* Effect.gen(function* () {
      const platform = yield* Platform.McodePlatformService;
      yield* platform.loginPassword({ username: "restart", password: "mock-password" });
      yield* platform.updatePreferences({
        gatewayMode: "direct",
        routePreference: "nan.meta-api.vip",
      });
    }).pipe(Effect.provide(Layer.fresh(Platform.layer)), Effect.scoped);
    const before = yield* fs.readFileString(auth);
    yield* fs.remove(auth);
    yield* Effect.gen(function* () {
      const restored = yield* Platform.McodePlatformService;
      assert.equal(yield* fs.readFileString(auth), before);
      assert.equal(
        (yield* restored.getStatus()).runtime.gatewayEndpoint,
        "https://nan.meta-api.vip",
      );
      yield* restored.logout();
      assert.isFalse(yield* fs.exists(auth));
    }).pipe(Effect.provide(Layer.fresh(Platform.layer)), Effect.scoped);
  }).pipe(Effect.provide(dependencies.pipe(Layer.provideMerge(isolated)))),
);

it.effect.each([
  { base: undefined, expected: "https://meta-api.com" },
  { base: "https://meta-api.vip", expected: "https://meta-api.vip" },
  { base: "http://localhost:1234", expected: "http://localhost:1234" },
])("opens browser login and top-up on $expected for configured base $base", ({ base, expected }) =>
  Effect.gen(function* () {
    const service = yield* Platform.McodePlatformService;
    const login = yield* service.startBrowserLogin({ provider: "github" });
    assert.equal(login.authorizationUrl, `${expected}/desktop-login?request_id=${"A".repeat(43)}`);
    assert.equal((yield* service.getStatus()).topupUrl, `${expected}/console/topup`);
  }).pipe(
    Effect.provide(Platform.layer.pipe(Layer.provideMerge(dependencies))),
    Effect.provideService(FetchHttpClient.Fetch, async (url) => {
      assert.equal(String(url), (base ?? "https://meta-api.vip") + "/api/desktop-auth/start");
      return Response.json({
        success: true,
        data: { request_id: "A".repeat(43), display_code: "abcd1234", expires_in: 300 },
      });
    }),
    Effect.provideService(HostProcess.Environment, { PATH: "" }),
    Effect.provideService(HostProcess.HomeDirectory, "/nonexistent-test-home"),
    Effect.provide(
      ConfigProvider.layer(
        ConfigProvider.fromEnv({ env: base ? { MCODE_PLATFORM_BASE_URL: base } : {} }),
      ),
    ),
  ),
);
