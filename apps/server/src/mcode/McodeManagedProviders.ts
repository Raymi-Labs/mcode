import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import {
  McodePlatformError,
  type McodePlatformStatus,
  type McodeRuntimeStatus,
} from "@t3tools/contracts/mcode/platform";
import {
  ProviderDriverKind,
  ProviderInstanceId,
  type ProviderInstanceConfig,
} from "@t3tools/contracts/providerInstance";
import { DEFAULT_SERVER_SETTINGS, type ServerSettingsPatch } from "@t3tools/contracts/settings";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import { ServerConfig } from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { YuanhengCoreSidecar, codexConfig } from "./YuanhengCoreSidecar.ts";
import { managedDirectory, privateWrite } from "./managedFiles.ts";
import { mcodeProviderHome } from "./codexRuntime.ts";
import { managedModel } from "./managedCatalog.ts";

const claudeId = ProviderInstanceId.make("meta-claude");
const codexId = ProviderInstanceId.make("meta-codex");
const generatorId = ProviderInstanceId.make("mcode-platform");
const hasBinaryPath = S.is(S.Struct({ binaryPath: S.String }));
const encodeJson = S.encodeEffect(S.fromJsonString(S.Unknown));
const runtimeOperation = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: () => new McodePlatformError({ message: "Could not configure the Mcode runtime." }),
  });
const make = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const settings = yield* ServerSettingsService;
  const sidecar = yield* YuanhengCoreSidecar;
  const state = (yield* ServerConfig).stateDir;
  const claudeHome = mcodeProviderHome(path, state, claudeId);
  const codexHome = mcodeProviderHome(path, state, codexId);
  const cliAvailability = Effect.gen(function* () {
    const [claudeCliInstalled, codexCliInstalled] = yield* Effect.all(
      [
        Effect.promise(() => sidecar.cliInstalled("claude")),
        Effect.promise(() => sidecar.cliInstalled("codex")),
      ],
      { concurrency: 2 },
    );
    return { claudeCliInstalled, codexCliInstalled };
  });
  const reconcile = Effect.fn("McodeManagedProviders.reconcile")(function* (
    status: McodePlatformStatus,
    token: string | null,
  ) {
    const gateway = yield* runtimeOperation(() => sidecar.sync(status, token));
    const visible = status.models.filter(
      (m) => !status.selectedFilterGroup || m.groups.includes(status.selectedFilterGroup),
    );
    const claude = visible.filter(
      (m) => gateway.sidecarHealthy || m.apiFormat !== "openai_responses",
    );
    const codex = visible.filter((m) => m.apiFormat === "openai_responses");
    const key = token && (gateway.sidecarHealthy ? "PROXY_MANAGED" : token);
    const origin = gateway.gatewayEndpoint;
    if (!key) {
      for (const dir of [claudeHome, codexHome]) {
        if (!(yield* runtimeOperation(() => managedDirectory(state, dir, false)))) continue;
        yield* fs.remove(path.join(dir, "auth.json"), { force: true });
        if (dir === claudeHome)
          yield* fs.remove(path.join(dir, ".credentials.json"), { force: true });
      }
    }
    const current = yield* settings.getSettings;
    const availability = yield* cliAvailability;
    const fast = (m: (typeof visible)[number]) => /haiku|flash|deepseek-chat|mini/i.test(m.id);
    const chatModels = visible.filter((m) => m.apiFormat === "openai_chat");
    const model = chatModels.find(fast) ?? visible.find(fast) ?? chatModels[0] ?? visible[0];
    if (origin && key) {
      const picker = yield* encodeJson({
        modelPicker: {
          replaceBuiltInOptions: true,
          options: claude.map((m) => ({ model: m.id, label: m.id })),
        },
      });
      const auth = yield* encodeJson({ OPENAI_API_KEY: key });
      yield* runtimeOperation(async () => {
        for (const dir of [claudeHome, codexHome]) await managedDirectory(state, dir, true);
        await privateWrite(path.join(claudeHome, "settings.json"), picker);
        await privateWrite(path.join(codexHome, "config.toml"), codexConfig(origin, codex[0]?.id));
        await privateWrite(path.join(codexHome, "auth.json"), auth);
      });
    }
    const instances: Partial<
      Record<ProviderInstanceId, ProviderInstanceConfig & { config: Record<string, unknown> }>
    > = {};
    if (status.connected) {
      const role = (name: string) =>
        claude.find((m) => m.id.toLowerCase().includes(name))?.id ?? claude[0]?.id ?? "";
      instances[claudeId] = {
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "Mcode Claude",
        enabled: !!(origin && key && claude.length),
        config: { homePath: claudeHome, customModels: claude.map((m) => managedModel(m, false)) },
        environment: Object.entries({
          CLAUDE_CONFIG_DIR: claudeHome,
          ...(origin && key
            ? {
                CLAUDE_CODE_OAUTH_TOKEN: "",
                CLAUDE_CODE_USE_BEDROCK: "0",
                CLAUDE_CODE_USE_VERTEX: "0",
                CLAUDE_CODE_USE_FOUNDRY: "0",
                ANTHROPIC_BASE_URL: origin,
                ANTHROPIC_AUTH_TOKEN: key,
                ANTHROPIC_API_KEY: "",
                ANTHROPIC_MODEL: role("sonnet"),
                ANTHROPIC_DEFAULT_SONNET_MODEL: role("sonnet"),
                ANTHROPIC_DEFAULT_HAIKU_MODEL: role("haiku"),
                ANTHROPIC_DEFAULT_OPUS_MODEL: role("opus"),
              }
            : {}),
        }).map(([name, value]) => ({
          name,
          value,
          sensitive: name === "ANTHROPIC_AUTH_TOKEN" && !gateway.sidecarHealthy,
        })),
      };
      instances[codexId] = {
        driver: ProviderDriverKind.make("codex"),
        displayName: "Mcode Codex",
        enabled: !!(origin && key && codex.length),
        config: { homePath: codexHome, customModels: codex.map((m) => managedModel(m, true)) },
      };
    }
    const gen =
      model && origin && key
        ? {
            kind: "openaiCompatible" as const,
            label: "Mcode",
            baseUrl: origin + "/v1",
            apiKey: key,
            enabled: true,
          }
        : null;
    if (
      status.connected ||
      current.defaultModelSelection?.instanceId === claudeId ||
      current.defaultModelSelection?.instanceId === codexId ||
      current.providerInstances[claudeId] ||
      current.providerInstances[codexId] ||
      current.textGenerators[generatorId] ||
      current.textGenerationModelSelection.instanceId === generatorId
    ) {
      yield* settings.updateSettings((latest) => {
        const providerInstances = { ...latest.providerInstances };
        for (const id of [claudeId, codexId]) {
          const instance = instances[id];
          const savedConfig = latest.providerInstances[id]?.config;
          if (!instance) delete providerInstances[id];
          else if (hasBinaryPath(savedConfig) && savedConfig.binaryPath.trim()) {
            providerInstances[id] = {
              ...instance,
              config: { ...instance.config, binaryPath: savedConfig.binaryPath },
            };
          } else providerInstances[id] = instance;
        }
        const selection = latest.textGenerationModelSelection;
        const defaultSelection = DEFAULT_SERVER_SETTINGS.textGenerationModelSelection;
        const claudeModel = claude.find((m) => m.recommendedDriver === "claude") ?? claude[0];
        const codexSelection = codex[0] && { instanceId: codexId, model: codex[0].id };
        const claudeSelection = claudeModel && { instanceId: claudeId, model: claudeModel.id };
        const preferred =
          (availability.codexCliInstalled && codexSelection) ||
          (availability.claudeCliInstalled && claudeSelection) ||
          claudeSelection ||
          codexSelection;
        const patch: ServerSettingsPatch = {
          ...(origin && key && latest.defaultModelSelection === null && preferred
            ? { defaultModelSelection: preferred }
            : !status.connected &&
                (latest.defaultModelSelection?.instanceId === claudeId ||
                  latest.defaultModelSelection?.instanceId === codexId)
              ? { defaultModelSelection: null }
              : {}),
          providerInstances,
          textGenerators: { [generatorId]: gen },
          ...(gen &&
          model &&
          (selection.instanceId === generatorId || Equal.equals(selection, defaultSelection))
            ? {
                textGenerationModelSelection: {
                  instanceId: generatorId,
                  model: model.id,
                  options: [],
                },
              }
            : !gen && selection.instanceId === generatorId
              ? { textGenerationModelSelection: defaultSelection }
              : {}),
        };
        return patch;
      });
    }
    return {
      ...gateway,
      managedInstances: {
        claudeInstanceId: status.connected ? claudeId : null,
        codexInstanceId: status.connected ? codexId : null,
        ...availability,
      },
    } satisfies McodeRuntimeStatus;
  });
  return {
    reconcile,
    cliAvailability,
    alive: sidecar.alive,
    unexpectedExit: sidecar.unexpectedExit,
    activeRoute: sidecar.activeRoute,
  };
});
export class McodeManagedProviders extends Context.Service<
  McodeManagedProviders,
  Effect.Success<typeof make>
>()("t3/mcode/McodeManagedProviders") {}
export const layer = Layer.effect(McodeManagedProviders, make);
