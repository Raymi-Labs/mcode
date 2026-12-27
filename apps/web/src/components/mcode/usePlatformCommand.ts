import { useMessages } from "gt-react";
import { RegistryContext } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { runAtomCommand, type AtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useContext, useState } from "react";
import { formatEnvironmentQueryError } from "../../state/query";

export function usePlatformCommand(environmentId: EnvironmentId) {
  const m = useMessages();
  const registry = useContext(RegistryContext);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  async function run<I, A, E>(
    command: AtomCommand<{ environmentId: EnvironmentId; input: I }, A, E>,
    input: NoInfer<I>,
  ) {
    setBusy(true);
    setError(null);
    const result = await runAtomCommand(
      registry,
      command,
      { environmentId, input },
      { reportFailure: false },
    );
    setBusy(false);
    if (result._tag === "Success") return result.value;
    setError(formatEnvironmentQueryError(result.cause, m));
    return null;
  }
  return { run, busy, error, setError };
}
