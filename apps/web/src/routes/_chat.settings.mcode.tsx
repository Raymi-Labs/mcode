import { createFileRoute } from "@tanstack/react-router";
import { T } from "gt-react";
import { McodeSettingsPanel } from "../components/mcode/McodeSettingsPanel";
import { useSettingsScope } from "../components/settings/SettingsScopeContext";

function SettingsMcodeRoute() {
  const { environment } = useSettingsScope();
  return environment ? (
    <McodeSettingsPanel key={environment.environmentId} environmentId={environment.environmentId} />
  ) : (
    <p className="p-8">
      <T>Connect an environment to manage your Mcode account.</T>
    </p>
  );
}
export const Route = createFileRoute("/_chat/settings/mcode")({ component: SettingsMcodeRoute });
