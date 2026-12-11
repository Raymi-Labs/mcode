import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as S from "effect/Schema";
import {
  DEFAULT_SERVER_SETTINGS,
  McodePlatformError,
  ProviderDriverKind,
  ProviderInstanceId,
  type McodePlatformStatus,
  type McodeRuntimeStatus,
  type ProviderInstanceConfig,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import { ServerConfig } from "../config.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { YuanhengCoreSidecar, codexConfig } from "./YuanhengCoreSidecar.ts";
import { managedDirectory, privateWrite } from "./managedFiles.ts";
import { managedModel } from "./managedCatalog.ts";

const claudeId = ProviderInstanceId.make("meta-claude");
const codexId = ProviderInstanceId.make("meta-codex");
const generatorId = ProviderInstanceId.make("mcode-platform");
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
  const claudeHome = path.join(state, "mcode", "providers", claudeId, "home");
  const codexHome = path.join(state, "mcode", "providers", codexId, "home");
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
    const key = gateway.sidecarHealthy ? "PROXY_MANAGED" : token;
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
    const instances: Record<ProviderInstanceId, ProviderInstanceConfig> = {};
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
      const role = (name: string) =>
        claude.find((m) => m.id.toLowerCase().includes(name))?.id ?? claude[0]?.id ?? "";
      instances[claudeId] = {
        driver: ProviderDriverKind.make("claudeAgent"),
        displayName: "Mcode Claude",
        enabled: !!claude.length,
        config: { homePath: claudeHome, customModels: claude.map((m) => managedModel(m, false)) },
        environment: Object.entries({
          ANTHROPIC_BASE_URL: origin,
          ANTHROPIC_AUTH_TOKEN: key,
          ANTHROPIC_API_KEY: "",
          ANTHROPIC_MODEL: role("sonnet"),
          ANTHROPIC_DEFAULT_SONNET_MODEL: role("sonnet"),
          ANTHROPIC_DEFAULT_HAIKU_MODEL: role("haiku"),
          ANTHROPIC_DEFAULT_OPUS_MODEL: role("opus"),
        }).map(([name, value]) => ({
          name,
          value,
          sensitive: name === "ANTHROPIC_AUTH_TOKEN" && !gateway.sidecarHealthy,
        })),
      };
      instances[codexId] = {
        driver: ProviderDriverKind.make("codex"),
        displayName: "Mcode Codex",
        enabled: !!codex.length,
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
      key ||
      current.providerInstances[claudeId] ||
      current.providerInstances[codexId] ||
      current.textGenerators[generatorId] ||
      current.textGenerationModelSelection.instanceId === generatorId
    ) {
      yield* settings.updateSettings({}, (latest) => {
        const providerInstances = { ...latest.providerInstances };
        delete providerInstances[claudeId];
        delete providerInstances[codexId];
        const selection = latest.textGenerationModelSelection;
        const defaultSelection = DEFAULT_SERVER_SETTINGS.textGenerationModelSelection;
        const patch: ServerSettingsPatch = {
          providerInstances: { ...providerInstances, ...instances },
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
    const [claudeCliInstalled, codexCliInstalled] = yield* Effect.forEach(
      ["claude", "codex"] as const,
      (provider) => Effect.promise(() => sidecar.cliInstalled(provider)),
      { concurrency: 2 },
    );
    return {
      ...gateway,
      managedInstances: {
        claudeInstanceId: key ? claudeId : null,
        codexInstanceId: key ? codexId : null,
        claudeCliInstalled: !!claudeCliInstalled,
        codexCliInstalled: !!codexCliInstalled,
      },
    } satisfies McodeRuntimeStatus;
  });
  return {
    reconcile,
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
