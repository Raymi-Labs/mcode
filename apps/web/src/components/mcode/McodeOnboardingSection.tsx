import type { EnvironmentId } from "@t3tools/contracts";
import { T } from "gt-react";
import { Button } from "../ui/button";
import { McodeAuthCard } from "./McodeAuthCard";

export function McodeOnboardingSection({
  environmentId,
  onStart,
  disabled,
}: {
  environmentId: EnvironmentId;
  onStart: () => void;
  disabled: boolean;
}) {
  return (
    <McodeAuthCard key={environmentId} environmentId={environmentId}>
      <Button disabled={disabled} onClick={onStart}>
        <T>Start coding</T>
      </Button>
    </McodeAuthCard>
  );
}
