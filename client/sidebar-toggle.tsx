import { useSettings } from "@getpaseo/plugin/client";
import { SettingsCard, SettingsSection, SettingsSwitch } from "@getpaseo/plugin/client/ui";
import React from "react";
import { sidebarSettings } from "../shared/sidebar";

/** Top of Settings > Plugins > Server Load. The screen stays reachable from the Command Center. */
export function SidebarToggle() {
  const settings = useSettings(sidebarSettings);
  const ready = settings.status === "ready";
  return (
    <SettingsSection title="Sidebar">
      <SettingsCard>
        <SettingsSwitch
          label="Show in sidebar"
          hint='Adds a Server Load row to the sidebar. When off, open it from the Command Center ("Open Server Load").'
          value={ready ? settings.values.showInSidebar : false}
          disabled={!ready || settings.saving}
          onValueChange={(showInSidebar) => {
            if (settings.status === "ready") void settings.save({ ...settings.values, showInSidebar }, settings.revision);
          }}
        />
      </SettingsCard>
    </SettingsSection>
  );
}
