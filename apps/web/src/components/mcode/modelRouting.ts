import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { isProviderInstancePickerReady, type ProviderInstanceEntry } from "../../providerInstances";

export type ModelPickerTab = ProviderInstanceId | "favorites" | "mcode-all";

export function isMcodeInstance(id: ProviderInstanceId) {
  return id === "meta-claude" || id === "meta-codex";
}

export function routeMcodeModels<
  T extends { instanceId: ProviderInstanceId; slug: string; isUnavailable?: boolean | undefined },
>(models: readonly T[], entries: readonly ProviderInstanceEntry[]) {
  const ready = new Set(
    entries
      .filter(
        (entry) =>
          isMcodeInstance(entry.instanceId) &&
          entry.installed &&
          isProviderInstancePickerReady(entry),
      )
      .map((entry) => entry.instanceId),
  );
  const routed = new Map<string, T>();
  for (const model of models) {
    if (!ready.has(model.instanceId) || model.isUnavailable) continue;
    if (model.instanceId === "meta-codex" || !routed.has(model.slug)) routed.set(model.slug, model);
  }
  return [...routed.values()];
}
