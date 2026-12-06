import { useAtomValue } from "@effect/atom-react";
import { ProviderInstanceId, type EnvironmentId } from "@t3tools/contracts";
import { useNavigate } from "@tanstack/react-router";
import { T, part, plural, useGT } from "gt-react";
import { useState } from "react";
import { isWebUrl } from "../../browser/webUrl";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";
import { SettingsRow, SettingsSection } from "../settings/settingsLayout";
import { T3AppIcon } from "../T3AppIcon";
import { openMcodeAuthDialog } from "./McodeAuthDialog";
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
  const navigate = useNavigate();
  const status = useMcodeStatus(environmentId);
  const readable = useAtomValue(mcode.getStatus.permissionAtom(environmentId));
  const repairAllowed = useAtomValue(mcode.repairToken.permissionAtom(environmentId));
  const canLogout = useAtomValue(mcode.logout.permissionAtom(environmentId));
  const { run, busy, error } = usePlatformCommand(environmentId);
  const [linkError, setLinkError] = useState<string | null>(null);

  const openWebsite = (url: string) => {
    if (!isWebUrl(url)) {
      setLinkError(gt`Unable to open link.`);
      return;
    }
    void ensureLocalApi()
      .shell.openExternal(url)
      .catch(() => setLinkError(gt`Unable to open link.`));
  };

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
                  <InlineButton onClick={() => openWebsite(status.websiteUrl)}>
                    <T>Sign up</T>
                  </InlineButton>
                }
              />
            )}
          </>
        ) : (
          <>
            <SettingsRow
              title={status.displayName || status.username || gt`Mcode account`}
              description={status.displayName && status.username ? status.username : undefined}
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
              description={gt`Shared token used by the managed Claude Code and Codex CLI providers.`}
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
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={busy || !repairAllowed}
                    onClick={() => void run(mcode.repairToken, {})}
                  >
                    <T>Repair token</T>
                  </Button>
                )
              }
            />
            {(["claude", "codex"] as const).map((host) => {
              const installed =
                host === "claude"
                  ? status.runtime.managedInstances.claudeCliInstalled
                  : status.runtime.managedInstances.codexCliInstalled;
              const providerName = host === "claude" ? gt`Claude Code` : gt`Codex CLI`;
              return (
                <SettingsRow
                  key={host}
                  title={providerName}
                  description={
                    installed
                      ? gt`The managed CLI is installed.`
                      : gt`Install and configure the managed CLI for this account.`
                  }
                  status={
                    <Badge variant="outline">{installed ? gt`Installed` : gt`Not installed`}</Badge>
                  }
                  control={
                    installed ? undefined : (
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() =>
                          void navigate({
                            to: "/settings/providers",
                            search: {
                              environmentId,
                              instanceId: ProviderInstanceId.make(`meta-${host}`),
                            },
                          })
                        }
                      >
                        <T>Open provider setup</T>
                      </Button>
                    )
                  }
                />
              );
            })}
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
