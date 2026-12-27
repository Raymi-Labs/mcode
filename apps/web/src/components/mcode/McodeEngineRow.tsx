import { RegistryContext } from "@effect/atom-react";
import { thrownErrorMessage } from "@t3tools/client-runtime/errors";
import {
  isAtomCommandInterrupted,
  runAtomCommand,
  settlePromise,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { AuthProvidersManageScope } from "@t3tools/contracts/auth";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { ProviderInstanceId } from "@t3tools/contracts/providerInstance";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT, useMessages } from "gt-react";
import { useContext, useEffect, useRef, useState } from "react";
import { mcode } from "../../state/mcode";
import { useEnvironmentQuery } from "../../state/query";
import { serverEnvironment } from "../../state/server";
import { useEnvironmentScope } from "../../state/session";
import { useAtomCommand } from "../../state/use-atom-command";
import { ProviderInstallProgress } from "../settings/ProviderSetupSection";
import { SettingsRow } from "../settings/settingsLayout";
import { Badge } from "../ui/badge";
import { Button, InlineButton } from "../ui/button";

const RUNNING_PHASES = new Set(["downloading", "extracting", "verifying"]);
const toMegabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

/**
 * One managed engine (Claude Code or Codex CLI) on the Mcode account card: installs it in place
 * through the provider install API, so a new user never has to leave for provider settings.
 */
export function McodeEngineRow({
  environmentId,
  instanceId,
  providerName,
  cliInstalled,
}: {
  readonly environmentId: EnvironmentId;
  readonly instanceId: ProviderInstanceId;
  readonly providerName: string;
  readonly cliInstalled: boolean;
}) {
  const gt = useGT();
  const m = useMessages();
  const navigate = useNavigate();
  const registry = useContext(RegistryContext);
  const target = { environmentId, input: { instanceId } };
  const installQuery = useEnvironmentQuery(serverEnvironment.providerInstallState(target), m);
  const installation = installQuery.data;
  // Installing writes to the host, so a read-only session sees the state but cannot change it.
  const canManage = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const commandOptions = { reportFailure: false, reportDefect: false };
  const startInstall = useAtomCommand(serverEnvironment.startProviderInstall, commandOptions);
  const cancelInstall = useAtomCommand(serverEnvironment.cancelProviderInstall, commandOptions);
  const [pending, setPending] = useState(false);
  const pendingRef = useRef(false);
  const [error, setError] = useState<string | null>(null);
  const active = installation !== null && RUNNING_PHASES.has(installation.phase);
  const installed = !active && (cliInstalled || installation?.installedVersion != null);
  const failed = !active && !installed && installation?.phase === "failed";
  const cancelled = !active && !installed && installation?.phase === "cancelled";
  const name = providerName;

  // Reload the account once an install this card watched finishes, so it reads "Installed".
  const watchedOperation = useRef<string | null>(null);
  const operationId = installation?.operationId ?? null;
  const phase = installation?.phase ?? null;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- an install runs on the server; its subscription is the only signal that it finished.
  useEffect(() => {
    if (operationId === null) return;
    if (phase !== null && RUNNING_PHASES.has(phase)) {
      watchedOperation.current = operationId;
      return;
    }
    if (phase === "succeeded" && watchedOperation.current === operationId) {
      watchedOperation.current = null;
      void runAtomCommand(
        registry,
        mcode.getStatus,
        { environmentId, input: {} },
        { reportFailure: false },
      );
    }
  }, [registry, environmentId, operationId, phase]);

  async function runCommand<A, E>(
    request: () => Promise<AtomCommandResult<A, E>>,
  ): Promise<A | null> {
    if (pendingRef.current) return null;
    pendingRef.current = true;
    setPending(true);
    setError(null);
    const settled = await settlePromise(request);
    pendingRef.current = false;
    setPending(false);
    if (settled._tag === "Failure") {
      setError(gt`Installation failed. Try again.`);
      return null;
    }
    const result = settled.value;
    if (result._tag === "Success") return result.value;
    if (!isAtomCommandInterrupted(result)) {
      const failure = squashAtomCommandFailure(result);
      setError(
        failure instanceof Error
          ? (thrownErrorMessage(failure, m) ?? failure.message)
          : gt`Installation failed. Try again.`,
      );
    }
    return null;
  }

  async function install() {
    if (!canManage) return;
    const started = await runCommand(() => startInstall(target));
    if (started === null) return;
    // Watch the operation from the start: a cached install can finish before the subscription
    // ever reports a running phase, and then only this result says it succeeded.
    watchedOperation.current = started.operationId;
    if (started.phase === "succeeded") {
      watchedOperation.current = null;
      void runAtomCommand(
        registry,
        mcode.getStatus,
        { environmentId, input: {} },
        { reportFailure: false },
      );
    }
  }

  const statusMessage = active
    ? installation.phase === "downloading"
      ? installation.totalBytes === null
        ? gt`Downloading ${{ downloaded: toMegabytes(installation.downloadedBytes) }} MB.`
        : gt`Downloading ${{ downloaded: toMegabytes(installation.downloadedBytes) }} MB of ${{ total: toMegabytes(installation.totalBytes) }} MB.`
      : installation.phase === "extracting"
        ? gt`Extracting ${{ name }}.`
        : gt`Checking ${{ name }}.`
    : installed
      ? gt`The managed CLI is installed.`
      : failed
        ? gt`Installation failed.`
        : cancelled
          ? gt`Installation cancelled.`
          : installation?.totalBytes
            ? gt`Install and configure the managed CLI for this account. ${{ size: Math.ceil(installation.totalBytes / 1_000_000) }} MB download.`
            : gt`Install and configure the managed CLI for this account.`;
  const failureDetail = error ?? (failed ? installation?.message : null) ?? installQuery.error;

  return (
    <SettingsRow
      title={providerName}
      description={
        <span className="grid gap-2">
          <span role="status" className="tabular-nums">
            {statusMessage}
          </span>
          {active ? (
            <ProviderInstallProgress installation={installation} label={gt`${{ name }} download`} />
          ) : null}
          {failureDetail ? (
            <span role="alert" className="text-destructive [overflow-wrap:anywhere]">
              {failureDetail}
            </span>
          ) : null}
        </span>
      }
      status={
        <Badge variant={installed ? "outline" : active ? "info" : failed ? "warning" : "outline"}>
          {installed ? gt`Installed` : active ? gt`Installing` : gt`Not installed`}
        </Badge>
      }
      control={
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-xs @min-[32rem]/settings-row:justify-end">
          {active && installation.operationId ? (
            <Button
              size="sm"
              variant="outline"
              disabled={pending || !canManage}
              onClick={() => {
                const operation = installation.operationId;
                if (!operation || !canManage) return;
                void runCommand(() =>
                  cancelInstall({ environmentId, input: { instanceId, operationId: operation } }),
                );
              }}
            >
              <T>Cancel installation</T>
            </Button>
          ) : !active && !installed ? (
            <Button
              size="sm"
              // Without a readable install state the host's answer is unknown, so installing
              // waits for it instead of guessing.
              disabled={
                pending || !canManage || installation === null || installQuery.error !== null
              }
              onClick={() => void install()}
            >
              {failed || cancelled ? gt`Retry installation` : gt`One-click install`}
            </Button>
          ) : null}
          {installQuery.error !== null ? (
            <Button size="sm" variant="outline" onClick={() => installQuery.refresh()}>
              <T>Retry setup status</T>
            </Button>
          ) : null}
          <InlineButton
            tone="muted"
            onClick={() =>
              void navigate({ to: "/settings/providers", search: { environmentId, instanceId } })
            }
          >
            <T>View provider settings</T>
          </InlineButton>
        </div>
      }
    />
  );
}
