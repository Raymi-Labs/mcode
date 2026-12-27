import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { useContext, useEffect } from "react";
import { isWebUrl } from "@t3tools/shared/url";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { InlineButton } from "../ui/button";
import { claimMcodeQuotaRefresh, classifyMcodeErrorHint } from "./mcodeErrorHints";
import { isMcodeInstance } from "./modelRouting";

/** Plain advice under a provider or turn error that the raw upstream text does not give. */
export function McodeErrorHint({
  environmentId,
  error,
  instanceId,
  hideInstallAction = false,
}: {
  readonly environmentId: EnvironmentId;
  readonly error: string;
  readonly instanceId?: ProviderInstanceId | null | undefined;
  readonly hideInstallAction?: boolean;
}) {
  const gt = useGT();
  const navigate = useNavigate();
  const registry = useContext(RegistryContext);
  const kind = classifyMcodeErrorHint(error);
  const canRefresh = useAtomValue(mcode.refresh.permissionAtom(environmentId));
  const status = useAtomValue(mcode.statusAtom(environmentId));
  const managed = instanceId == null || isMcodeInstance(instanceId);
  // A native provider's quota error comes from its own vendor while no Mcode account is signed
  // in, so an Mcode balance hint would point at the wrong account.
  const hidden = kind === "insufficient_quota" && !managed && status !== null && !status.connected;
  const refreshBalance = () =>
    runAtomCommand(registry, mcode.refresh, { environmentId, input: {} }, { reportFailure: false });

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an exhausted balance is often stale; refresh once per failure text so the card shows the real amount.
  useEffect(() => {
    if (kind !== "insufficient_quota" || hidden || !canRefresh) return;
    if (!claimMcodeQuotaRefresh(`${environmentId}\u0000${error}`)) return;
    void runAtomCommand(
      registry,
      mcode.refresh,
      { environmentId, input: {} },
      { reportFailure: false },
    );
  }, [kind, hidden, canRefresh, environmentId, error, registry]);

  if (kind === null || hidden) return null;
  const openSettings = () =>
    void (kind === "cli_missing" && !managed
      ? navigate({ to: "/settings/providers", search: { environmentId, instanceId } })
      : navigate({ to: "/settings/mcode", search: { machine: environmentId } }));

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-muted-foreground">
      <span className="min-w-0 flex-1 basis-60">
        {kind === "cli_missing"
          ? gt`The engine is not installed or is not on PATH. Install it with one click in settings.`
          : kind === "openai_direct_auth"
            ? gt`This request went straight to the official OpenAI API. Make sure you picked an Mcode provider and that OPENAI_API_KEY on this computer is not overriding it.`
            : gt`Your Mcode balance is too low for this request. Refresh your balance or top up, then try again.`}
      </span>
      {kind === "insufficient_quota" ? (
        <span className="flex shrink-0 items-center gap-3">
          <InlineButton disabled={!canRefresh} onClick={() => void refreshBalance()}>
            {gt`Refresh balance`}
          </InlineButton>
          {status?.connected && isWebUrl(status.topupUrl) ? (
            <InlineButton
              onClick={() =>
                void ensureLocalApi()
                  .shell.openExternal(status.topupUrl)
                  .catch(() => {})
              }
            >
              {gt`Top up`}
            </InlineButton>
          ) : null}
        </span>
      ) : kind === "cli_missing" && hideInstallAction ? null : (
        <InlineButton className="shrink-0" onClick={openSettings}>
          {kind === "cli_missing" ? <T>Go to install</T> : <T>Open Mcode settings</T>}
        </InlineButton>
      )}
    </div>
  );
}
