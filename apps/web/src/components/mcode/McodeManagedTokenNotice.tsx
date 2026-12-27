import type { EnvironmentId } from "@t3tools/contracts/baseSchemas";
import { useNavigate } from "@tanstack/react-router";
import { T, useGT } from "gt-react";
import { TriangleAlertIcon } from "lucide-react";
import { Alert, AlertAction, AlertDescription, AlertTitle } from "../ui/alert";
import { Button } from "../ui/button";
import { useMcodeStatus } from "./useMcodeStatus";

/** Points a managed provider's settings back to the Mcode page while its shared token is unusable. */
export function McodeManagedTokenNotice({ environmentId }: { environmentId: EnvironmentId }) {
  const gt = useGT();
  const navigate = useNavigate();
  const status = useMcodeStatus(environmentId);
  if (!status?.connected || status.sharedTokenStatus.state === "ready") return null;
  return (
    <Alert variant="warning" role="status" className="mx-3 w-auto sm:mx-4">
      <TriangleAlertIcon />
      <AlertTitle>{gt`Mcode unified token needs attention`}</AlertTitle>
      <AlertDescription>
        {gt`This provider signs in with your Mcode unified token. Go to Settings → Mcode Platform to repair the token.`}
      </AlertDescription>
      <AlertAction>
        <Button
          size="xs"
          variant="outline"
          onClick={() =>
            void navigate({ to: "/settings/mcode", search: { machine: environmentId } })
          }
        >
          <T>Open Mcode settings</T>
        </Button>
      </AlertAction>
    </Alert>
  );
}
