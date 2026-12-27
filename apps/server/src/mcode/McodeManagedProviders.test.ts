import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as ModelManifest from "../provider/ModelManifest.ts";
import { CodexInstallation } from "../provider/CodexInstallation.ts";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as S from "effect/Schema";
import * as FileSystem from "effect/FileSystem";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { MCODE_IDLE_RUNTIME, type McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { ProviderDriverKind, ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { ClaudeSettings, CodexSettings } from "@t3tools/contracts/settings";
import type { AnyProviderDriver, ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as SecretResolver from "@t3tools/secret-provider-core/server/SecretResolver";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as Policy from "../policy/ManagedPolicy.ts";
import * as Store from "../auth/ServerSecretStore.ts";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Config from "../config.ts";
import * as Settings from "../serverSettings.ts";
import { buildUnavailableProviderSnapshot } from "../provider/unavailableProviderSnapshot.ts";
import { makeProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import * as Managed from "./McodeManagedProviders.ts";
import * as Core from "./YuanhengCoreSidecar.ts";

const claudeId = ProviderInstanceId.make("meta-claude"),
  codexId = ProviderInstanceId.make("meta-codex"),
  genId = ProviderInstanceId.make("mcode-platform");
const decodeCodex = S.decodeUnknownSync(CodexSettings);
const platform: McodePlatformStatus = {
  runtime: MCODE_IDLE_RUNTIME,
  connected: true,
  requiresTwoFactor: false,
  baseUrl: "https://meta-api.vip",
  websiteUrl: "",
  topupUrl: "",
  userId: "1",
  username: null,
  displayName: null,
  balanceDisplay: null,
  sharedTokenStatus: { state: "ready", tokenId: 1, primaryGroup: null, routedGroups: [] },
  groups: [],
  imageGenerationModels: [],
  lastSyncedAt: null,
  gatewayMode: "sidecar",
  routePreference: "auto",
  models: [
    {
      id: "deepseek-chat",
      vendorId: "d",
      vendorName: "DeepSeek",
      apiFormat: "openai_chat",
      groups: ["cheap"],
      reasoningProfile: null,
      recommendedDriver: "claude",
      supportsImageInput: false,
    },
    {
      id: "gpt-6-test",
      vendorId: "o",
      vendorName: "OpenAI",
      apiFormat: "openai_responses",
      groups: ["paid"],
      reasoningProfile: { supportedLevels: ["low", "ultra"], defaultLevel: "ultra" },
      serviceTiers: ["default", "priority"],
      recommendedDriver: "codex",
      supportsImageInput: true,
    },
  ],
};
const drivers: AnyProviderDriver[] = [ClaudeSettings, CodexSettings].map((schema) => {
  const driverKind = ProviderDriverKind.make(schema === ClaudeSettings ? "claudeAgent" : "codex");
  return {
    driverKind,
    metadata: { displayName: driverKind },
    configSchema: schema,
    defaultConfig: () => ({}),
    create: ({ instanceId, enabled }) =>
      Effect.sync(() => {
        const getSnapshot = buildUnavailableProviderSnapshot({
          instanceId,
          driverKind,
          reason: "No CLI in the fixture.",
        });
        return {
          instanceId,
          driverKind,
          enabled,
          snapshot: { getSnapshot, refresh: getSnapshot },
        } as ProviderInstance;
      }),
  };
});

it.effect.each(["sidecar", "direct"] as const)(
  "reconciles isolated homes, registry snapshots and generator in %s mode",
  (mode) =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const home = yield* fs.makeTempDirectoryScoped();
      const base = yield* fs.makeTempDirectoryScoped();
      const settings = Settings.layer.pipe(
        Layer.provide(Store.layer),
        Layer.provide(Policy.layerTest()),
        Layer.provide(Sqlite.layerMemory),
      );
      const config = Config.layerTest(base, base);
      const version = "0.166.0";
      const codexTools = `${base}/tools/codex`;
      const packageDir = `${codexTools}/${version}`;
      const installedLayer = CodexInstallation.layer.pipe(
        Layer.provide(Layer.merge(ModelManifest.layerTest, FetchHttpClient.layer)),
      );
      const system =
        mode === "direct"
          ? Core.layer
          : Layer.mock(Core.YuanhengCoreSidecar)({
              sync: async (_status, key) => ({
                effectiveGatewayMode: "sidecar",
                sidecarBinaryAvailable: true,
                sidecarHealthy: !!key,
                gatewayEndpoint: key ? "http://127.0.0.1:3456" : null,
                activeRoute: key ? "meta-api.com" : null,
              }),
              alive: () => true,
              stop: async () => {},
              activeRoute: async () => "meta-api.com",
              unexpectedExit: Effect.never,
              cliInstalled: async () => false,
            });
      yield* Effect.gen(function* () {
        const managed = yield* Managed.McodeManagedProviders;
        const api = yield* Settings.ServerSettingsService;
        const { registry, mutator } = yield* makeProviderInstanceRegistry({
          drivers,
          configMap: {},
        });
        const endpoint = mode === "sidecar" ? "http://127.0.0.1:3456" : "https://meta-api.vip";
        const key = mode === "sidecar" ? "PROXY_MANAGED" : "synthetic-platform-key";
        const sync = Effect.fnUntraced(function* (
          status: McodePlatformStatus,
          token: string | null,
        ) {
          const runtime = yield* managed.reconcile(status, token);
          const current = yield* api.getSettings;
          yield* mutator.reconcile(current.providerInstances);
          return { runtime, current };
        });
        const { current, runtime } = yield* sync(platform, "synthetic-platform-key");
        expect(runtime.managedInstances).toEqual({
          claudeInstanceId: claudeId,
          codexInstanceId: codexId,
          claudeCliInstalled: false,
          codexCliInstalled: false,
        });
        expect(current.defaultModelSelection).toMatchObject({
          instanceId: claudeId,
          model: "deepseek-chat",
        });
        if (mode === "direct") {
          // The real resolver requires an active pointer, installation record, and intact package.
          yield* fs.makeDirectory(`${packageDir}/bin`, { recursive: true });
          yield* fs.makeDirectory(`${packageDir}/codex-path`);
          for (const file of ["bin/codex", "bin/codex-code-mode-host", "codex-path/rg"])
            yield* fs.writeFileString(`${packageDir}/${file}`, "fixture", { mode: 0o700 });
          const target = "aarch64-apple-darwin";
          yield* fs.writeFileString(
            `${packageDir}/codex-package.json`,
            JSON.stringify({ layoutVersion: 1, target, version, entrypoint: "bin/codex" }),
          );
          yield* fs.writeFileString(
            `${packageDir}/.install-complete.json`,
            JSON.stringify({ target, version, sha256: "fixture" }),
          );
          yield* fs.writeFileString(`${codexTools}/active.json`, JSON.stringify({ version }));
          yield* api.updateSettings({ defaultModelSelection: null });
          const withCli = yield* sync(platform, "synthetic-platform-key");
          expect(withCli.runtime.managedInstances.codexCliInstalled).toBe(true);
          expect(withCli.current.defaultModelSelection).toMatchObject({
            instanceId: codexId,
            model: "gpt-6-test",
          });
        }
        const stored = yield* fs.readFileString((yield* Config.ServerConfig).settingsPath);
        expect(stored).not.toContain("synthetic-platform-key");
        const dir = (yield* Config.ServerConfig).stateDir + "/mcode/providers/";
        const codexHome = dir + codexId + "/home";
        expect(yield* fs.readFileString(codexHome + "/config.toml")).toContain(
          'base_url = "' + endpoint + '/v1"',
        );
        expect(JSON.parse(yield* fs.readFileString(codexHome + "/auth.json"))).toEqual({
          OPENAI_API_KEY: key,
        });
        expect((yield* fs.stat(codexHome + "/auth.json")).mode & 0o777).toBe(0o600);
        expect((yield* fs.stat(dir + claudeId + "/home")).mode & 0o777).toBe(0o700);
        expect(
          current.providerInstances[claudeId]?.environment?.find(
            (v) => v.name === "ANTHROPIC_AUTH_TOKEN",
          ),
        ).toMatchObject({
          name: "ANTHROPIC_AUTH_TOKEN",
          value: key,
          sensitive: mode === "direct",
        });
        expect(current.textGenerators[genId]).toMatchObject({
          apiKey: key,
          baseUrl: endpoint + "/v1",
        });
        expect(current.textGenerationModelSelection).toMatchObject({
          instanceId: genId,
          model: "deepseek-chat",
        });
        const claude = yield* registry.getInstance(claudeId),
          codex = yield* registry.getInstance(codexId);
        expect((yield* claude!.snapshot.getSnapshot).subProviders).toContainEqual({
          name: "DeepSeek",
        });
        const models = (yield* codex!.snapshot.getSnapshot).models;
        expect(models.map((m) => m.slug)).toEqual(["gpt-6-test"]);
        expect(models[0]?.capabilities?.optionDescriptors).toMatchObject([
          {
            id: "reasoningEffort",
            currentValue: "ultra",
            options: [{ id: "low" }, { id: "ultra" }],
          },
          { id: "serviceTier", options: [{ id: "default" }, { id: "priority" }] },
        ]);
        const custom = ProviderInstanceId.make("custom-generator");
        yield* api.updateSettings({
          textGenerators: {
            [custom]: {
              kind: "openaiCompatible",
              enabled: true,
              apiKey: "",
              baseUrl: "https://example.org",
            },
          },
          textGenerationModelSelection: { instanceId: custom, model: "keep" },
        });
        const changed = yield* sync({ ...platform, selectedFilterGroup: "cheap" }, "rotated");
        expect(changed.current.textGenerationModelSelection.instanceId).toBe(custom);
        expect(
          decodeCodex(changed.current.providerInstances[codexId]?.config).customModels,
        ).toEqual([]);
        yield* fs.writeFileString(dir + claudeId + "/home/.credentials.json", "old");
        const invalid = yield* sync(
          {
            ...platform,
            sharedTokenStatus: {
              ...platform.sharedTokenStatus,
              state: "invalid",
              reason: "disabled",
            },
          },
          null,
        );
        expect(invalid.current.textGenerators[genId]).toBeUndefined();
        expect(invalid.runtime.managedInstances).toMatchObject({
          claudeInstanceId: claudeId,
          codexInstanceId: codexId,
        });
        for (const id of [claudeId, codexId])
          expect((yield* registry.getInstance(id))?.enabled).toBe(false);
        expect(invalid.current.providerInstances[claudeId]?.environment).toEqual([
          { name: "CLAUDE_CONFIG_DIR", value: dir + claudeId + "/home", sensitive: false },
        ]);
        expect(yield* fs.exists(dir + claudeId + "/home/.credentials.json")).toBe(false);
        expect(yield* fs.exists(codexHome + "/auth.json")).toBe(false);
        expect(invalid.current.defaultModelSelection).toEqual(
          changed.current.defaultModelSelection,
        );
        const cleared = yield* sync({ ...platform, connected: false }, null);
        expect(cleared.current.defaultModelSelection).toBeNull();
        expect(yield* registry.getInstance(claudeId)).toBeUndefined();
        expect(yield* registry.getInstance(codexId)).toBeUndefined();
        const manual = { instanceId: ProviderInstanceId.make("codex"), model: "keep-me" };
        yield* api.updateSettings({ defaultModelSelection: manual });
        expect((yield* sync(platform, "repaired")).current.defaultModelSelection).toEqual(manual);
        expect(
          (yield* sync({ ...platform, connected: false }, null)).current.defaultModelSelection,
        ).toEqual(manual);
        expect(yield* fs.readDirectory(home)).toEqual([]);
      }).pipe(
        Effect.provide(
          Layer.merge(
            Managed.layer.pipe(
              Layer.provide(system),
              Layer.provide(installedLayer),
              Layer.provideMerge(settings),
              Layer.provideMerge(config),
            ),
            Layer.mock(SecretResolver.SecretResolver)({}),
          ),
        ),
        Effect.provideService(HostProcess.HomeDirectory, home),
        Effect.provideService(HostProcess.Environment, { PATH: "" }),
      );
    }).pipe(Effect.provide(Layer.merge(NodeCrypto.layer, NodeServices.layer))),
);
