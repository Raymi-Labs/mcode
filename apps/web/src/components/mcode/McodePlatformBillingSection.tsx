import { RegistryContext, useAtomValue } from "@effect/atom-react";
import { runAtomCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import type { McodePlatformBillingSummary } from "@t3tools/contracts/mcode/platform";
import * as Cause from "effect/Cause";
import { useGT } from "gt-react";
import { useContext, useEffect, useState } from "react";
import { mcode } from "../../state/mcode";
import { Button } from "../ui/button";
import { useMcodeStatus } from "./useMcodeStatus";

export function McodePlatformBillingSection({
  environmentId,
  days,
}: {
  environmentId: EnvironmentId;
  days: number;
}) {
  const status = useMcodeStatus(environmentId);
  const allowed = useAtomValue(mcode.getBillingSummary.permissionAtom(environmentId));
  return allowed && status?.connected && status.userId ? (
    <Billing
      key={JSON.stringify([environmentId, status.userId, days])}
      environmentId={environmentId}
      accountId={status.userId}
      accountName={status.displayName || status.username || status.userId}
      days={days}
    />
  ) : null;
}

function Billing({
  environmentId,
  accountId,
  accountName,
  days,
}: {
  environmentId: EnvironmentId;
  accountId: string;
  accountName: string;
  days: number;
}) {
  const registry = useContext(RegistryContext);
  const gt = useGT();
  const [requestedAt, refresh] = useState(() => new Date());
  const [summary, setSummary] = useState<McodePlatformBillingSummary | null>(null);
  const [failed, setFailed] = useState(false);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- read the selected account and time window, cancelling obsolete RPC results.
  useEffect(() => {
    const controller = new AbortController();
    const endTimestamp = Math.floor(requestedAt.getTime() / 1000);
    const startTimestamp = endTimestamp - Math.min(days, 30) * 86400;
    void runAtomCommand(
      registry,
      mcode.getBillingSummary,
      { environmentId, input: { startTimestamp, endTimestamp } },
      { signal: controller.signal, reportFailure: false },
    ).then((result) => {
      if (controller.signal.aborted) return;
      if (result._tag === "Success" && result.value.accountId === accountId) {
        setSummary(result.value);
        setFailed(false);
      } else {
        const error = result._tag === "Failure" ? Cause.squash(result.cause) : null;
        if (
          result._tag === "Success" ||
          (error &&
            typeof error === "object" &&
            (("reason" in error && error.reason === "unauthenticated") ||
              ("_tag" in error && error._tag === "EnvironmentAuthorizationError")))
        )
          setSummary(null);
        setFailed(true);
      }
    });
    return () => controller.abort();
  }, [environmentId, accountId, days, registry, requestedAt]);
  return (
    <section className="mb-4 grid gap-2 rounded-lg border p-4 text-sm">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-medium">
          {gt`Platform actual settlement`} · {accountName}
        </h2>
        <Button
          size="xs"
          variant="outline"
          onClick={() => refresh(new Date())}
        >{gt`Refresh settlement`}</Button>
      </div>
      <p className="text-xs text-muted-foreground">{gt`Settlement includes all devices on this account. Local agent usage below shows API-equivalent estimates.`}</p>
      {days > 30 && <small>{gt`Platform settlement covers up to 30 days`}</small>}
      {summary && (
        <dl className="flex flex-wrap gap-4">
          {[
            [
              gt`Settled amount`,
              summary.amount === null ? gt`Unknown` : (summary.symbol ?? "") + summary.amount,
            ],
            [gt`Settled requests`, summary.requests ?? gt`Unknown`],
            [gt`Settled tokens`, summary.tokens ?? gt`Unknown`],
            [gt`Last fetched`, new Date(summary.fetchedAt * 1000).toLocaleString()],
          ].map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{value}</dd>
            </div>
          ))}
        </dl>
      )}
      {failed ? (
        <p role="status">
          {summary
            ? gt`Settlement refresh failed. Showing the last reading.`
            : gt`Settlement unavailable.`}
        </p>
      ) : (
        !summary && <p>{gt`Loading settlement…`}</p>
      )}
    </section>
  );
}
