import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { RefreshCwIcon, LogInIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";
import { isWebUrl } from "@t3tools/shared/url";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { Button } from "../ui/button";
import { SharedTooltipTrigger } from "../ui/shared-tooltip";
import { openMcodeAuthDialog } from "./McodeAuthDialog";
import { useMcodeStatus } from "./useMcodeStatus";
import { usePlatformCommand } from "./usePlatformCommand";

export function McodeSidebarAccountCard({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const status = useMcodeStatus(environmentId);
  const allowed = useAtomValue(mcode.refresh.permissionAtom(environmentId));
  const { run, busy, error, setError } = usePlatformCommand(environmentId);
  const pending = useRef<string | null>(null);
  const onReturn = useEffectEvent(() => {
    if (!pending.current || document.visibilityState === "hidden") return;
    const account = pending.current;
    pending.current = null;
    if (account === status?.userId && allowed) void run(mcode.refresh, {});
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- refresh once when returning from this account's external top-up page.
  useEffect(() => {
    if (!status?.userId) return;
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      pending.current = null;
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [status?.userId]);
  if (!status) return null;
  if (!status.connected)
    return (
      <Button
        variant="ghost-muted"
        size="sm"
        className="w-full justify-start"
        onClick={() => openMcodeAuthDialog(environmentId)}
      >
        <LogInIcon className="size-4" />
        {gt`Sign in to Mcode`}
      </Button>
    );
  const accountName = status.displayName || status.username || gt`Mcode account`;
  const accountId = status.userId ? gt`ID: ${{ id: status.userId }}` : null;
  const accountLabel = [status.username, accountId].filter(Boolean).join(" · ");
  return (
    <div className="grid gap-1 px-2 text-xs">
      <div className="flex items-center justify-between gap-1">
        <SharedTooltipTrigger
          render={<span className="flex min-w-0 items-baseline gap-1.5" />}
          label={accountLabel || accountName}
        >
          <strong className="truncate">{accountName}</strong>
          {accountId ? (
            <span className="shrink-0 text-2xs text-muted-foreground tabular-nums">
              {accountId}
            </span>
          ) : null}
        </SharedTooltipTrigger>
        <Button
          variant="ghost-muted"
          size="icon-xs"
          disabled={!allowed || busy}
          aria-label={gt`Refresh balance`}
          onClick={() => void run(mcode.refresh, {})}
        >
          <RefreshCwIcon />
        </Button>
      </div>
      <div className="flex items-center justify-between">
        <span>
          {status.balanceDisplay
            ? status.balanceDisplay.symbol + status.balanceDisplay.amount
            : gt`Unknown`}
        </span>
        <Button
          size="xs"
          variant="outline"
          onClick={async () => {
            if (!isWebUrl(status.topupUrl)) return setError(gt`Unable to open link.`);
            pending.current = status.userId;
            try {
              await ensureLocalApi().shell.openExternal(status.topupUrl);
            } catch {
              pending.current = null;
              setError(gt`Unable to open link.`);
            }
          }}
        >{gt`Top up`}</Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </div>
  );
}
