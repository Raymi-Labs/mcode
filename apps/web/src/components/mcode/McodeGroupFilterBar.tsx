import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useGT } from "gt-react";
import { mcode } from "../../state/mcode";
import { groupRatio } from "./groupRatio";
import { usePlatformCommand } from "./usePlatformCommand";
import { useMcodeStatus } from "./useMcodeStatus";

export function McodeGroupFilterBar({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const status = useMcodeStatus(environmentId);
  const allowed = useAtomValue(mcode.updatePreferences.permissionAtom(environmentId));
  const { run, busy, error } = usePlatformCommand(environmentId);
  if (!status?.connected || !status.groups.length) return null;
  return (
    <label className="grid gap-1 px-2 py-1 text-xs">
      {gt`Catalog group filter`}
      <select
        value={status.selectedFilterGroup ?? ""}
        disabled={!allowed || busy}
        onChange={(event) =>
          void run(mcode.updatePreferences, { selectedFilterGroup: event.target.value || null })
        }
      >
        <option value="">{gt`All groups`}</option>
        {status.groups.map((group) => {
          const ratio = groupRatio(group.ratio);
          const delta = !ratio
            ? null
            : ratio.direction === "standard"
              ? gt({ context: "price matches the standard rate" })`Standard`
              : ratio.direction === "lower"
                ? gt`${{ percent: ratio.percent }}% lower`
                : gt`${{ percent: ratio.percent }}% higher`;
          const count = status.models.filter((model) => model.groups.includes(group.id)).length;
          return (
            <option key={group.id} value={group.id}>
              {[group.name, gt`${{ count }} models`, ratio?.multiplier, delta]
                .filter(Boolean)
                .join(" · ")}
            </option>
          );
        })}
      </select>
      {error && <span role="alert">{error}</span>}
    </label>
  );
}
