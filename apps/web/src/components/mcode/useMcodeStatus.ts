import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useContext, useEffect } from "react";
import { mcode } from "../../state/mcode";

export function useMcodeStatus(environmentId: EnvironmentId) {
  const registry = useContext(RegistryContext);
  const readable = useAtomValue(mcode.getStatus.permissionAtom(environmentId));
  const status = useAtomValue(mcode.statusAtom(environmentId));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- load the account from this environment when the surface first connects.
  useEffect(() => {
    if (!readable || status) return;
    const controller = new AbortController();
    void runAtomCommand(
      registry,
      mcode.getStatus,
      { environmentId, input: {} },
      { signal: controller.signal, reportFailure: false },
    );
    return () => controller.abort();
  }, [registry, environmentId, readable, status]);
  return readable ? status : null;
}
