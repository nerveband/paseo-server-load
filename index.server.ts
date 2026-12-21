import type { PluginServerContext } from "@getpaseo/plugin/server";
import { createHandlers } from "./server/pressure";
import {
  getArchivedAgents,
  getPressureStatus,
  machinesSettings,
  restoreArchivedAgent,
  runHealthChecks,
  setPressureFeatures,
  setSlowLane,
} from "./shared/pressure";
import { sidebarSettings } from "./shared/sidebar";

export default function contribute(server: PluginServerContext) {
  const handlers = createHandlers(server.registerSettings(machinesSettings));
  server.handle(getPressureStatus, handlers.status);
  server.handle(setPressureFeatures, handlers.set);
  server.handle(runHealthChecks, handlers.checksNow);
  server.handle(setSlowLane, handlers.slow);
  server.handle(getArchivedAgents, handlers.archived);
  server.handle(restoreArchivedAgent, handlers.restore);
  server.registerSettings(sidebarSettings);
  return () => {};
}
