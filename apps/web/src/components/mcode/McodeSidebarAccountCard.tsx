import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { useGT } from "gt-react";
import { RefreshCwIcon, LogInIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";
import { isWebUrl } from "../../browser/webUrl";
import { ensureLocalApi } from "../../localApi";
import { mcode } from "../../state/mcode";
import { Button } from "../ui/button";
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
  return (
    <div className="grid gap-1 px-2 text-xs">
      <div className="flex items-center justify-between gap-1">
        <strong className="truncate">{status.displayName || status.username}</strong>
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
