import type * as Path from "effect/Path";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";

const codexOverrides = new Set([
  "ACCESS_TOKEN",
  "OPENAI_API_KEY",
  "OPENAI_BASE_URL",
  "CODEX_SQLITE_HOME",
  "T3CODE_CODEX_LAUNCH_ARGS",
]);

export function mcodeProviderHome(path: Path.Path, state: string, instanceId: ProviderInstanceId) {
  return path.join(state, "mcode", "providers", instanceId, "home");
}

export function mcodeCodexEnvironment(instanceId: ProviderInstanceId, env: NodeJS.ProcessEnv) {
  if (instanceId !== "meta-codex") return env;
  // Some probes extend the parent env at spawn. Explicit undefined values remove
  // those keys even then, including alternate spellings on Windows.
  const isolated = { ...env };
  for (const key of [...codexOverrides, ...Object.keys(env)]) {
    if (codexOverrides.has(key.toUpperCase())) isolated[key] = undefined;
  }
  if (
    !Object.entries(isolated).some(
      ([key, value]) => key.toUpperCase() === "PATH" && value !== undefined,
    )
  )
    isolated.PATH = "";
  return isolated;
}
