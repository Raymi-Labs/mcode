import type { McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { CustomModelEntry } from "@t3tools/contracts/model";
import type {
  ProviderInstanceId,
  ProviderInstanceConfig,
} from "@t3tools/contracts/providerInstance";
import * as S from "effect/Schema";

type Model = McodePlatformStatus["models"][number];
function select(id: string, label: string, values: readonly string[], current: string | null) {
  return {
    id,
    label,
    type: "select" as const,
    options: values.map((value) => ({
      id: value,
      label: value,
      ...(value === current ? { isDefault: true } : {}),
    })),
    ...(current ? { currentValue: current } : {}),
  };
}
export function managedModel(model: Model, codex: boolean): CustomModelEntry {
  const paid = model.serviceTiers?.filter((id) => id === "priority" || id === "ultrafast") ?? [];
  const profile = model.reasoningProfile;
  return {
    slug: model.id,
    name: model.id,
    subProvider: model.vendorName,
    capabilities: {
      optionDescriptors: [
        ...(profile?.supportedLevels.length
          ? [
              select(
                codex ? "reasoningEffort" : "effort",
                "Reasoning",
                profile.supportedLevels,
                profile.defaultLevel,
              ),
            ]
          : []),
        ...(codex &&
        model.apiFormat === "openai_responses" &&
        model.serviceTiers?.includes("default") &&
        paid.length
          ? [select("serviceTier", "Service tier", ["default", ...paid], "default")]
          : []),
      ],
    },
  };
}

const read = S.decodeUnknownOption(S.Struct({ customModels: S.Array(CustomModelEntry) }));
export function managedCatalog(instanceId: ProviderInstanceId, entry: ProviderInstanceConfig) {
  if (instanceId !== "meta-claude" && instanceId !== "meta-codex") return {};
  const config = read(entry.config);
  if (config._tag === "None") return {};
  const models = config.value.customModels.map((model) => ({
    ...model,
    name: model.name ?? model.slug,
    isCustom: true,
    capabilities: model.capabilities ?? null,
  }));
  return {
    models,
    subProviders: [...new Set(models.flatMap((m) => (m.subProvider ? [m.subProvider] : [])))].map(
      (name) => ({ name }),
    ),
    updateRequiredModels: [],
  };
}
