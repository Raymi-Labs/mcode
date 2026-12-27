import { McodeGroupFilterBar } from "./McodeGroupFilterBar";
import { RegistryContext, useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { McodePlatformStatus } from "@t3tools/contracts/mcode/platform";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import { useContext, useEffect } from "react";
import { T, useGT } from "gt-react";
import { CircleAlertIcon } from "lucide-react";

import { mcode } from "../../state/mcode";
import { usePlatformCommand } from "./usePlatformCommand";
import { Button } from "../ui/button";
import { Badge } from "../ui/badge";
import { Alert, AlertDescription } from "../ui/alert";
import {
  SettingsRow,
  SettingsPageContainer,
  SettingsSearchTarget,
  SettingsSection,
} from "../settings/settingsLayout";
import { McodeAuthCard } from "./McodeAuthCard";

export function McodeSettingsPanel({ environmentId }: { environmentId: EnvironmentId }) {
  const status = useAtomValue(mcode.statusAtom(environmentId));
  return (
    <SettingsPageContainer>
      <SettingsSearchTarget id="mcode" className="flex flex-col gap-8">
        <McodeAuthCard key={environmentId} environmentId={environmentId}>
          {status?.connected ? (
            <McodePreferences environmentId={environmentId} status={status} />
          ) : null}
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
  const canRefresh = useAtomValue(mcode.refresh.permissionAtom(environmentId));

  return (
    <>
      <SettingsSection title={gt`Model catalog`}>
        <div className="px-3 py-3 empty:hidden sm:px-4 [&>label]:p-0">
          <McodeGroupFilterBar environmentId={environmentId} />
        </div>
        <SettingsRow
          title={gt`Refresh model catalog`}
          description={gt`Fetch the latest available Mcode models and pricing.`}
          control={
            <Button
              size="sm"
              disabled={busy || !canRefresh}
              onClick={() => void run(mcode.refresh, { forcePricing: true })}
            >
              <T>Refresh model catalog</T>
            </Button>
          }
        />
      </SettingsSection>

      <SettingsSection title={gt`Gateway`}>
        <SettingsRow
          title={gt`Gateway mode`}
          description={gt`Choose whether Mcode routes through the local sidecar or directly to the provider.`}
          control={
            <div className="flex flex-wrap gap-2">
              {(["sidecar", "direct"] as const).map((gatewayMode) => {
                const isSelected = gatewayMode === status.gatewayMode;
                return (
                  <Button
                    key={gatewayMode}
                    size="sm"
                    variant="outline"
                    aria-pressed={isSelected}
                    data-pressed={isSelected ? "" : undefined}
                    disabled={!writable || busy}
                    onClick={() => void run(mcode.updatePreferences, { gatewayMode })}
                  >
                    {gatewayMode === "sidecar"
                      ? gt`yuanheng-core Sidecar`
                      : gt({ context: "gateway connection mode" })`Direct`}
                  </Button>
                );
              })}
            </div>
          }
        />
        <SettingsRow
          title={gt`Sidecar status`}
          description={
            <span className="flex flex-wrap gap-x-2 gap-y-1">
              <span>
                {gt`Sidecar binary`}:{" "}
                {status.runtime.sidecarBinaryAvailable ? gt`Available` : gt`Unavailable`}
              </span>
              <span>
                {gt`Health`}: {status.runtime.sidecarHealthy ? gt`Healthy` : gt`Offline`}
              </span>
              {status.runtime.gatewayEndpoint ? (
                <span>
                  {gt`Gateway endpoint`}: {status.runtime.gatewayEndpoint}
                </span>
              ) : null}
            </span>
          }
          status={
            <Badge variant={status.runtime.sidecarHealthy ? "outline" : "warning"}>
              {status.runtime.sidecarHealthy ? gt`Healthy` : gt`Offline`}
            </Badge>
          }
        />
      </SettingsSection>

      <SettingsSection title={gt`Routing`}>
        <SettingsRow
          title={gt`Upstream route`}
          description={gt`Select the Mcode upstream service for this environment.`}
          status={status.runtime.activeRoute ?? undefined}
          control={
            <div className="flex flex-wrap gap-2">
              {(["auto", "meta-api.com", "meta-api.vip", "nan.meta-api.vip"] as const).map(
                (routePreference) => {
                  const isSelected = routePreference === status.routePreference;
                  return (
                    <Button
                      size="sm"
                      variant="outline"
                      key={routePreference}
                      aria-pressed={isSelected}
                      data-pressed={isSelected ? "" : undefined}
                      disabled={!writable || busy}
                      onClick={() => void run(mcode.updatePreferences, { routePreference })}
                    >
                      {routePreference === "auto" ? gt`Automatic` : routePreference}
                    </Button>
                  );
                },
              )}
            </div>
          }
        />
      </SettingsSection>
      {error ? (
        <Alert variant="error" size="compact" className="mt-3">
          <CircleAlertIcon aria-hidden className="size-4" />
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      ) : null}
    </>
  );
}
