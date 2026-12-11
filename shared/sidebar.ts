import { defineSettings } from "@getpaseo/plugin";
import { z } from "zod";

/** Whether this plugin draws a row at the top of the sidebar. Off by default to save vertical space. */
export const sidebarSettings = defineSettings({
  id: "sidebar",
  scope: "host",
  version: 1,
  schema: z.object({ showInSidebar: z.boolean().default(false) }),
});
