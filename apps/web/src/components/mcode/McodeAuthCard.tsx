import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { T, part, plural, useGT } from "gt-react";
import { useState } from "react";
import { isWebUrl } from "@t3tools/shared/url";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { Badge } from "../ui/badge";
import { Button } from "../ui/button";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { T3AppIcon } from "../T3AppIcon";
import { openMcodeAuthDialog } from "./McodeAuthDialog";
import { McodeEngineRow } from "./McodeEngineRow";
import { useMcodeStatus } from "./useMcodeStatus";
import { usePlatformCommand } from "./usePlatformCommand";

export function McodeAuthCard({
  environmentId,
  children,
}: {
  environmentId: EnvironmentId;
  children?: React.ReactNode;
}) {
  const gt = useGT();
  const status = useMcodeStatus(environmentId);
  const readable = useAtomValue(mcode.getStatus.permissionAtom(environmentId));
  const repairAllowed = useAtomValue(mcode.repairToken.permissionAtom(environmentId));
  const canLogout = useAtomValue(mcode.logout.permissionAtom(environmentId));
  const { run, busy, error } = usePlatformCommand(environmentId);
  const [linkError, setLinkError] = useState<string | null>(null);

  const openWebsite = (url: string) => {
    setLinkError(null);
    if (!isWebUrl(url)) {
      setLinkError(gt`Unable to open link.`);
      return;
    }
    void ensureLocalApi()
      .shell.openExternal(url)
      .catch(() => setLinkError(gt`Unable to open link.`));
  };

  const token = status?.sharedTokenStatus;
  const describeToken = (): string => {
    if (token === undefined || token.state === "ready") {
      return gt`Shared token used by the managed Claude Code and Codex CLI providers.`;
    }
    const reason = token.reason ?? null;
    switch (reason) {
      case "disabled":
        return gt`The platform unified token is disabled. Enable or delete it in the website console, then select Repair token.`;
      case "expired":
        return gt`The platform unified token has expired. Resolve it in the website console, then select Repair token.`;
      case "quota_exhausted":
        return gt`This token's own quota is used up. Adjust or delete it in the website console, then select Repair token.`;
      case "invalid_routing":
        return gt`The unified token's group routing is invalid. Delete this token in the website console, then select Repair token.`;
      case "deleted":
        return gt`The unified token was deleted on the platform. Select Repair token to recreate it automatically.`;
      case "key_unavailable":
        return gt`The unified token key could not be read. Select Repair token to try again, or check it in the website console.`;
      case "unknown_status":
      case null:
        return token.state === "missing"
          ? gt`There is no unified token yet. Select Repair token to create one automatically.`
          : gt`The unified token is unusable. Check it in the website console, then select Repair token.`;
      default:
        return reason satisfies never;
    }
  };
  const tokenDiagnosis = describeToken();

  return (
    <>
      <SettingsSection
        title={gt`Mcode Platform`}
        icon={<T3AppIcon className="size-4 rounded-sm" />}
      >
        {!readable ? (
          <SettingsRow
            title={gt`Account details unavailable`}
            description={gt`Account details are unavailable for this connection.`}
          />
        ) : status === null ? (
          <SettingsRow
            title={gt`Loading Mcode account`}
            description={gt`Your Mcode account status is loading.`}
            control={
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => void run(mcode.getStatus, {})}
              >
                {busy ? <T>Loading…</T> : <T>Retry</T>}
              </Button>
            }
          />
        ) : !status.connected ? (
          <>
            <SettingsRow
              title={status.requiresTwoFactor ? gt`Two-factor verification` : gt`Sign in to Mcode`}
              description={
                status.requiresTwoFactor
                  ? gt`Continue the pending two-factor verification to finish signing in.`
                  : gt`Use your Meta API account and balance to unlock all platform models.`
              }
              control={
                <Button size="sm" onClick={() => openMcodeAuthDialog(environmentId)}>
                  {status.requiresTwoFactor ? (
                    <T>Continue verification</T>
                  ) : (
                    <T>Sign in to Mcode</T>
                  )}
                </Button>
              }
            />
            {isWebUrl(status.websiteUrl) && (
              <SettingsRow
                title={gt`Create an account`}
                description={gt`Sign up for a Mcode account on the official website.`}
                control={
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => openWebsite(status.websiteUrl)}
                  >
                    <T>Sign up</T>
                  </Button>
                }
              />
            )}
          </>
        ) : (
          <>
            <SettingsRow
              title={status.displayName || status.username || gt`Mcode account`}
              description={
                <span className="flex flex-wrap gap-x-2 gap-y-1">
                  {status.displayName && status.username ? <span>{status.username}</span> : null}
                  {status.userId ? (
                    <span className="tabular-nums">{gt`ID: ${{ id: status.userId }}`}</span>
                  ) : null}
                </span>
              }
              control={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {status.balanceDisplay ? (
                    <Badge variant="outline">
                      {gt`Balance`} {status.balanceDisplay.symbol}
                      {status.balanceDisplay.amount}
                    </Badge>
                  ) : null}
                  <Badge variant="outline">
                    {gt`${plural(
                      { count: status.models.length },
                      {
                        one: part`${{ count: status.models.length }} model unlocked`,
                        other: part`${{ count: status.models.length }} models unlocked`,
                      },
                    )}`}
                  </Badge>
                  <Badge>
                    {status.runtime.effectiveGatewayMode === "sidecar"
                      ? gt`yuanheng-core Sidecar`
                      : gt({ context: "gateway connection mode" })`Direct`}
                  </Badge>
                  {status.runtime.activeRoute ? (
                    <span className="text-xs text-muted-foreground">
                      {status.runtime.activeRoute}
                    </span>
                  ) : null}
                </div>
              }
            />
            <SettingsRow
              title={gt`Unified token`}
              description={tokenDiagnosis}
              status={
                <Badge variant={status.sharedTokenStatus.state === "ready" ? "outline" : "warning"}>
                  {status.sharedTokenStatus.state === "ready"
                    ? gt`Ready`
                    : status.sharedTokenStatus.state === "missing"
                      ? gt`Missing`
                      : gt`Invalid`}
                </Badge>
              }
              control={
                status.sharedTokenStatus.state === "ready" ? undefined : (
                  <div className="flex flex-wrap items-center gap-2 @min-[32rem]/settings-row:justify-end">
                    {status.sharedTokenStatus.state === "invalid" && isWebUrl(status.websiteUrl) ? (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => openWebsite(status.websiteUrl)}
                      >
                        <T>Open website console</T>
                      </Button>
                    ) : null}
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || !repairAllowed}
                      onClick={() => void run(mcode.repairToken, {})}
                    >
                      <T>Repair token</T>
                    </Button>
                  </div>
                )
              }
            />
            {(["claude", "codex"] as const).map((host) => (
              <McodeEngineRow
                key={host}
                environmentId={environmentId}
                instanceId={ProviderInstanceId.make(
                  (host === "claude"
                    ? status.runtime.managedInstances.claudeInstanceId
                    : status.runtime.managedInstances.codexInstanceId) ?? `meta-${host}`,
                )}
                providerName={host === "claude" ? gt`Claude Code` : gt`Codex CLI`}
                cliInstalled={
                  host === "claude"
                    ? status.runtime.managedInstances.claudeCliInstalled
                    : status.runtime.managedInstances.codexCliInstalled
                }
              />
            ))}
            <SettingsRow
              title={gt`Sign out`}
              description={gt`Disconnect this Mcode account from the current environment.`}
              control={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy || !canLogout}
                  onClick={() => void run(mcode.logout, {})}
                >
                  <T>Sign out</T>
                </Button>
              }
            />
          </>
        )}
        {error || linkError ? (
          <SettingsRow title={gt`Action failed`} description={error ?? linkError ?? undefined} />
        ) : null}
      </SettingsSection>
      {status?.connected ? children : null}
    </>
  );
}
