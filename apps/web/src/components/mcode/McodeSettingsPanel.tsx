import { McodeGroupFilterBar } from "../mcode/McodeGroupFilterBar";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId, McodePlatformStatus } from "@t3tools/contracts";
import { SettingsPageContainer, SettingsSearchTarget } from "../settings/settingsLayout";
import { mcode } from "../../state/mcode";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useContext, useEffect } from "react";
import { T, useGT } from "gt-react";
import { usePlatformCommand } from "./usePlatformCommand";
import { Button } from "../ui/button";
import { McodeAuthCard } from "./McodeAuthCard";

export function McodeSettingsPanel({ environmentId }: { environmentId: EnvironmentId }) {
  const status = useAtomValue(mcode.statusAtom(environmentId));
  return (
    <SettingsPageContainer>
      <SettingsSearchTarget id="mcode">
        <McodeAuthCard key={environmentId} environmentId={environmentId}>
          {status?.connected && <McodePreferences environmentId={environmentId} status={status} />}
        </McodeAuthCard>
      </SettingsSearchTarget>
    </SettingsPageContainer>
  );
}

function McodePreferences({
  environmentId,
  status,
}: {
  environmentId: EnvironmentId;
  status: McodePlatformStatus;
}) {
  const gt = useGT();
  const { run, busy, error } = usePlatformCommand(environmentId);
  const registry = useContext(RegistryContext);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- the sidecar can change its active route or stop while settings is open.
  useEffect(() => {
    const controller = new AbortController();
    const check = async () => {
      if (document.visibilityState === "visible") {
        await runAtomCommand(
          registry,
          mcode.getStatus,
          { environmentId, input: {} },
          { signal: controller.signal, reportFailure: false },
        );
      }
      if (!controller.signal.aborted) timer = window.setTimeout(check, 15_000);
    };
    let timer = window.setTimeout(check, 15_000);
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [registry, environmentId]);
  const writable = useAtomValue(mcode.updatePreferences.permissionAtom(environmentId));
  const manageable = useAtomValue(mcode.refresh.permissionAtom(environmentId));
  return (
    <>
      <McodeGroupFilterBar environmentId={environmentId} />
      <fieldset disabled={!writable || busy} className="grid gap-2">
        <legend>
          <T>Gateway mode</T>
        </legend>
        <div className="flex gap-2">
          {(["sidecar", "direct"] as const).map((gatewayMode) => (
            <Button
              key={gatewayMode}
              variant="outline"
              aria-pressed={gatewayMode === status.gatewayMode}
              onClick={() => void run(mcode.updatePreferences, { gatewayMode })}
            >
              {gatewayMode === "sidecar" ? gt`yuanheng-core Sidecar` : gt`Direct`}
            </Button>
          ))}
        </div>
        <p>
          {gt`Sidecar binary`}{" "}
          {status.runtime.sidecarBinaryAvailable ? gt`Available` : gt`Unavailable`} ·{" "}
          {status.runtime.sidecarHealthy ? gt`Healthy` : gt`Offline`}
        </p>
        {status.runtime.gatewayEndpoint && (
          <p>
            {gt`Gateway endpoint`} {status.runtime.gatewayEndpoint}
          </p>
        )}
      </fieldset>
      <fieldset disabled={!writable || busy}>
        <legend>
          <T>Upstream route</T>
        </legend>
        <div className="flex flex-wrap gap-2">
          {(["auto", "meta-api.com", "meta-api.vip", "nan.meta-api.vip"] as const).map(
            (routePreference) => (
              <Button
                variant="outline"
                key={routePreference}
                aria-pressed={routePreference === status.routePreference}
                onClick={() => void run(mcode.updatePreferences, { routePreference })}
              >
                {routePreference === "auto" ? gt`Automatic` : routePreference}
              </Button>
            ),
          )}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy || !manageable}
          onClick={() => void run(mcode.refresh, { forcePricing: true })}
        >
          <T>Refresh model catalog</T>
        </Button>
        <Button
          variant="outline"
          disabled={busy || !manageable}
          onClick={() => void run(mcode.logout, {})}
        >
          <T>Sign out</T>
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </>
  );
}
