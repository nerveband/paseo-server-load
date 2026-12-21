import type { PluginSurfaceProps } from "@getpaseo/plugin/client";
import { useRpc, useSettings } from "@getpaseo/plugin/client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import React, { useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, Text, TextInput, View } from "react-native";
import {
  AGENT_ID_PREFIX,
  FEATURES,
  REPO_URL,
  getArchivedAgents,
  getPressureStatus,
  machinesSettings,
  restoreArchivedAgent,
  runHealthChecks,
  setPressureFeatures,
  setSlowLane,
  type Feature,
  type HealthChecks,
  type Machine,
  type PressureStatus,
} from "../shared/pressure";

const FEATURE_TEXT: Record<Feature, { title: string; detail: string }> = {
  gate: {
    title: "Wait gate",
    detail: "New agents and heavy jobs wait while memory pressure is high, then report back.",
  },
  pause: {
    title: "Pause heavy jobs",
    detail: "Under red, newer renders and ML jobs are paused so the oldest one finishes.",
  },
  reap: {
    title: "Clean up leftovers",
    detail: "Stops orphaned test browsers, test scripts, and dev servers left behind by agents.",
  },
  archive: {
    title: "Archive idle subagents",
    detail: "Archives subagents idle for 6 hours once their parent is idle too. Threads you started are never archived.",
  },
  checks: {
    title: "Health checks",
    detail: "Measures tool speed and watches Secret Gate, Docker, and stuck clients every minute. Sustained slowness raises the level.",
  },
};

const LEVEL_TEXT = { green: "Normal", yellow: "Elevated", red: "Overloaded" } as const;

function machineName(machine: Machine, hostLabel: string): string {
  if (machine.label) return machine.label;
  return machine.mode === "ssh" ? machine.sshHost || "SSH machine" : `This Mac (${hostLabel})`;
}

function formatMs(ms: number | null): string {
  return ms === null ? "" : `${Math.round(ms)} ms`;
}

function formatJump(seconds: number): string {
  const sign = seconds >= 0 ? "+" : "";
  return `${sign}${seconds.toFixed(1)} s`;
}

export function MainSurface({ theme, layout, host }: PluginSurfaceProps) {
  const settings = useSettings(machinesSettings);
  const machines = settings.status === "ready" ? settings.values.machines : [];
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [slowInput, setSlowInput] = useState("");
  const [slowInputError, setSlowInputError] = useState<string | null>(null);
  const machine = machines.find(m => m.id === chosenId) ?? machines[0];
  const machineId = machine?.id ?? "";

  const queryClient = useQueryClient();
  const statusKey = ["server-pressure", "status", machineId];
  const archivedKey = ["server-pressure", "archived", machineId];
  const fetchStatus = useRpc(getPressureStatus);
  const setFeatures = useRpc(setPressureFeatures);
  const runChecksNow = useRpc(runHealthChecks);
  const updateSlowLane = useRpc(setSlowLane);
  const fetchArchived = useRpc(getArchivedAgents);
  const restoreAgent = useRpc(restoreArchivedAgent);
  const status = useQuery({
    queryKey: statusKey,
    queryFn: () => fetchStatus({ machineId }),
    enabled: Boolean(machine),
    refetchInterval: 15_000,
  });
  const reachable = status.data?.reach === "ok";
  const archived = useQuery({
    queryKey: archivedKey,
    queryFn: () => fetchArchived({ machineId }),
    enabled: Boolean(machine) && reachable,
    refetchInterval: 60_000,
  });
  const toggle = useMutation({
    mutationFn: setFeatures,
    onSuccess: next => queryClient.setQueryData(statusKey, next),
  });
  const checkNow = useMutation({
    mutationFn: runChecksNow,
    onSuccess: next => queryClient.setQueryData(statusKey, next),
  });
  const slowAction = useMutation({
    mutationFn: updateSlowLane,
    onSuccess: (next, vars) => {
      queryClient.setQueryData(statusKey, next);
      if (vars.slow && !next.error) {
        setSlowInput("");
        setSlowInputError(null);
      }
    },
  });
  const restore = useMutation({
    mutationFn: restoreAgent,
    onSuccess: next => queryClient.setQueryData(archivedKey, next),
  });

  const pad = layout.compact ? 16 : 24;
  const tapMin = layout.compact ? 44 : 36;
  const styles = useMemo(
    () => ({
      screen: { flex: 1, backgroundColor: theme.colors.surface0 },
      content: { padding: pad, gap: layout.compact ? 16 : 20 },
      title: { color: theme.colors.foreground, fontSize: 20, fontWeight: "600" as const },
      heading: { color: theme.colors.foreground, fontSize: 15, fontWeight: "600" as const },
      text: { color: theme.colors.foreground, fontSize: layout.compact ? 15 : 14 },
      value: { color: theme.colors.foreground, fontSize: layout.compact ? 15 : 14, fontWeight: "600" as const },
      muted: { color: theme.colors.foregroundMuted, fontSize: 13 },
      warning: { color: theme.colors.statusWarning, fontSize: layout.compact ? 15 : 14, fontWeight: "600" as const },
      warningSmall: { color: theme.colors.statusWarning, fontSize: 13 },
      danger: { color: theme.colors.statusDanger, fontSize: 14 },
      dangerValue: { color: theme.colors.statusDanger, fontSize: layout.compact ? 15 : 14, fontWeight: "600" as const },
      success: { color: theme.colors.statusSuccess, fontSize: 18, fontWeight: "700" as const },
      code: { color: theme.colors.foreground, fontSize: 13, fontFamily: "Menlo" },
      section: { gap: 8 },
      sectionHeader: {
        flexDirection: "row" as const,
        justifyContent: "space-between" as const,
        alignItems: "center" as const,
        gap: 12,
      },
      row: { flexDirection: "row" as const, justifyContent: "space-between" as const, alignItems: "center" as const, gap: 12 },
      wrap: { flexDirection: "row" as const, flexWrap: "wrap" as const, gap: 8 },
      card: {
        borderRadius: 10,
        padding: 14,
        gap: 6,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
      },
      group: {
        borderRadius: 10,
        borderWidth: 1,
        borderColor: theme.colors.border,
        backgroundColor: theme.colors.surface1,
        overflow: "hidden" as const,
      },
      groupRow: {
        flexDirection: "row" as const,
        justifyContent: "space-between" as const,
        alignItems: "center" as const,
        gap: 12,
        paddingHorizontal: 14,
        paddingVertical: 12,
      },
      divider: { borderTopWidth: 1, borderTopColor: theme.colors.border },
      input: {
        flex: 1,
        minHeight: tapMin,
        color: theme.colors.foreground,
        backgroundColor: theme.colors.surface1,
        borderWidth: 1,
        borderColor: theme.colors.border,
        borderRadius: 8,
        paddingHorizontal: 10,
        paddingVertical: 8,
        fontSize: layout.compact ? 16 : 14,
      },
      button: {
        minHeight: tapMin,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 8,
        backgroundColor: theme.colors.accent,
        justifyContent: "center" as const,
        alignItems: "center" as const,
      },
      buttonText: { color: theme.colors.accentForeground, fontSize: 13, fontWeight: "600" as const },
      ghost: {
        minHeight: tapMin,
        paddingHorizontal: 14,
        paddingVertical: 8,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: theme.colors.border,
        justifyContent: "center" as const,
        alignItems: "center" as const,
      },
      ghostText: { color: theme.colors.foreground, fontSize: 13, fontWeight: "600" as const },
    }),
    [theme, layout.compact, pad, tapMin],
  );

  const data: PressureStatus | undefined = status.data;
  const busy = toggle.isPending;
  const levelStyle =
    data?.level === "red"
      ? [styles.danger, { fontSize: 18, fontWeight: "700" as const }]
      : data?.level === "yellow"
        ? [styles.warning, { fontSize: 18, fontWeight: "700" as const }]
        : styles.success;

  function submitSlowThread() {
    const trimmed = slowInput.trim();
    if (!trimmed) return;
    if (!AGENT_ID_PREFIX.test(trimmed)) {
      setSlowInputError("Enter at least 4 characters of a thread ID (letters, digits, - or _).");
      return;
    }
    setSlowInputError(null);
    slowAction.mutate({ machineId, id: trimmed, slow: true });
  }

  return (
    <ScrollView style={styles.screen} contentContainerStyle={styles.content} testID="server-pressure-surface">
      <View style={styles.row}>
        <View style={{ flexShrink: 1, gap: 2 }}>
          <Text style={styles.title}>Server Load</Text>
          <Text style={styles.muted}>
            {machine ? `${machineName(machine, host.label)}${machine.mode === "ssh" ? " (over SSH)" : ""}` : " "}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Refresh Server Load"
          style={styles.ghost}
          onPress={() => {
            status.refetch();
            if (reachable) archived.refetch();
          }}
        >
          <Text style={styles.ghostText}>Refresh</Text>
        </Pressable>
      </View>

      {machines.length > 1 ? (
        <View style={styles.wrap} accessibilityRole="tablist">
          {machines.map(m => {
            const active = m.id === machineId;
            return (
              <Pressable
                key={m.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                accessibilityLabel={`Show ${machineName(m, host.label)}`}
                style={active ? styles.button : styles.ghost}
                onPress={() => {
                  setChosenId(m.id);
                  setSlowInput("");
                  setSlowInputError(null);
                }}
              >
                <Text style={active ? styles.buttonText : styles.ghostText}>{machineName(m, host.label)}</Text>
              </Pressable>
            );
          })}
        </View>
      ) : null}
      <Text style={styles.muted}>Add or edit machines in Settings → Plugins → server-load → Server Load.</Text>

      {settings.status === "loading" || status.isPending ? <ActivityIndicator color={theme.colors.accent} /> : null}
      {settings.status === "error" || settings.status === "invalid" ? (
        <Text style={styles.danger}>Settings could not be read: {settings.error}</Text>
      ) : null}

      {data && data.reach === "not-installed" && machine ? <InstallHelp machine={machine} styles={styles} /> : null}
      {data && data.reach === "unreachable" && machine ? (
        <View style={styles.card}>
          <Text style={styles.text}>Can't reach {machine.sshHost} over SSH.</Text>
          <Text selectable style={styles.muted}>{data.error}</Text>
          <Text style={styles.muted}>
            The Paseo daemon connects without a prompt (SSH BatchMode), so this host needs a key that logs in on its own.
            Check it from a terminal on the daemon's Mac:
          </Text>
          <Text selectable style={styles.code}>ssh -o BatchMode=yes {machine.sshHost} true</Text>
        </View>
      ) : null}
      {data && (data.reach === "misconfigured" || data.reach === "failed") ? (
        <Text selectable style={styles.danger}>{data.error}</Text>
      ) : null}
      {reachable && data?.error ? <Text style={styles.danger}>{data.error}</Text> : null}
      {toggle.error ? <Text style={styles.danger}>{String(toggle.error)}</Text> : null}
      {checkNow.error ? <Text style={styles.danger}>{String(checkNow.error)}</Text> : null}
      {slowAction.error ? <Text style={styles.danger}>{String(slowAction.error)}</Text> : null}
      {data?.configErrors.length ? (
        <Text style={styles.danger}>config.json: {data.configErrors.join("; ")}</Text>
      ) : null}

      {reachable && data?.level ? (
        <View style={styles.card} accessible accessibilityLabel={`Level ${data.level}, ${LEVEL_TEXT[data.level]}`}>
          <Text style={levelStyle}>
            {data.level.toUpperCase()} · {LEVEL_TEXT[data.level]}
          </Text>
          {data.reasons.length ? <Text style={styles.muted}>{data.reasons.join("; ")}</Text> : null}
          <Text style={styles.text}>
            Memory available {data.memAvailablePct ?? "?"}% · Swap-in {data.swapinMbs ?? "?"} MB/s
          </Text>
          <Text style={styles.text}>
            Load {data.load1 ?? "?"} on {data.ncpu ?? "?"} cores · {data.agents ?? "?"} agents · {data.heavyJobs ?? "?"} heavy jobs
          </Text>
          {data.paused.length ? (
            <Text style={styles.text}>Paused: {data.paused.map(p => `${p.pid} ${p.cmd.slice(0, 60)}`).join(", ")}</Text>
          ) : null}
          {data.sampledAt ? (
            <Text style={styles.muted}>Sampled {new Date(data.sampledAt).toLocaleTimeString()}</Text>
          ) : null}
        </View>
      ) : null}

      {reachable && data ? (
        <View style={styles.section}>
          <View style={styles.sectionHeader}>
            <Text style={styles.heading}>Health checks</Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Run health checks now"
              disabled={checkNow.isPending}
              style={[styles.ghost, checkNow.isPending ? { opacity: 0.5 } : null]}
              onPress={() => checkNow.mutate({ machineId })}
            >
              <Text style={styles.ghostText}>{checkNow.isPending ? "Checking..." : "Check now"}</Text>
            </Pressable>
          </View>
          {data.checks ? (
            <HealthChecksList checks={data.checks} styles={styles} />
          ) : (
            <Text style={styles.muted}>
              {data.switches.checks ? "No health checks recorded yet." : "Health checks are off."}
            </Text>
          )}
        </View>
      ) : null}

      {reachable && data ? (
        <View style={styles.section}>
          <Text style={styles.heading}>Slow lane</Text>
          <View style={styles.row}>
            <TextInput
              accessibilityLabel="Thread ID or prefix to move into the slow lane"
              style={styles.input}
              autoCapitalize="none"
              autoCorrect={false}
              placeholder="Thread ID or prefix"
              placeholderTextColor={theme.colors.foregroundMuted}
              value={slowInput}
              onChangeText={value => {
                setSlowInput(value);
                if (slowInputError) setSlowInputError(null);
              }}
              onSubmitEditing={submitSlowThread}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Move thread into the slow lane"
              disabled={slowAction.isPending || !slowInput.trim()}
              style={[styles.ghost, slowAction.isPending || !slowInput.trim() ? { opacity: 0.5 } : null]}
              onPress={submitSlowThread}
            >
              <Text style={styles.ghostText}>
                {slowAction.isPending && slowAction.variables?.slow ? "Adding..." : "Slow"}
              </Text>
            </Pressable>
          </View>
          {slowInputError ? <Text style={styles.danger}>{slowInputError}</Text> : null}
          {data.slowLane.length === 0 ? (
            <Text style={styles.muted}>No threads in the slow lane. Threads added here run at background priority.</Text>
          ) : (
            <View style={styles.group}>
              {data.slowLane.map((thread, index) => (
                <View key={thread.id} style={[styles.groupRow, index > 0 ? styles.divider : null]}>
                  <View style={{ flexShrink: 1, gap: 2 }}>
                    <Text style={styles.text}>{thread.title || thread.shortId}</Text>
                    <Text style={styles.muted}>
                      {thread.shortId}
                      {thread.since ? ` · since ${new Date(thread.since).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}` : ""}
                    </Text>
                  </View>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`Take ${thread.title || thread.shortId} out of the slow lane`}
                    disabled={slowAction.isPending}
                    style={[styles.ghost, slowAction.isPending ? { opacity: 0.5 } : null]}
                    onPress={() => slowAction.mutate({ machineId, id: thread.id, slow: false })}
                  >
                    <Text style={styles.ghostText}>
                      {slowAction.isPending && !slowAction.variables?.slow && slowAction.variables?.id === thread.id
                        ? "Updating..."
                        : "Fast"}
                    </Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </View>
      ) : null}

      {reachable && data ? (
        <View style={styles.section}>
          <Text style={styles.heading}>Controls</Text>
          <View style={styles.group}>
            {FEATURES.map((feature, index) => {
              const on = data.switches[feature];
              const text = FEATURE_TEXT[feature];
              return (
                <View key={feature} style={[styles.groupRow, index > 0 ? styles.divider : null]}>
                  <View style={{ flexShrink: 1, gap: 2 }}>
                    <Text style={styles.text}>{text.title}</Text>
                    <Text style={styles.muted}>{text.detail}</Text>
                  </View>
                  <Pressable
                    accessibilityRole="switch"
                    accessibilityState={{ checked: on, disabled: busy }}
                    accessibilityLabel={text.title}
                    disabled={busy}
                    style={on ? styles.button : styles.ghost}
                    onPress={() => toggle.mutate({ machineId, features: [feature], on: !on })}
                  >
                    <Text style={on ? styles.buttonText : styles.ghostText}>{on ? "On" : "Off"}</Text>
                  </Pressable>
                </View>
              );
            })}
          </View>
          <View style={[styles.row, { justifyContent: "flex-start" }]}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Turn every control off"
              disabled={busy}
              style={styles.ghost}
              onPress={() => toggle.mutate({ machineId, features: [...FEATURES], on: false })}
            >
              <Text style={styles.ghostText}>All off</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Turn every control on"
              disabled={busy}
              style={styles.ghost}
              onPress={() => toggle.mutate({ machineId, features: [...FEATURES], on: true })}
            >
              <Text style={styles.ghostText}>All on</Text>
            </Pressable>
          </View>
        </View>
      ) : null}

      {reachable ? (
        <View style={styles.section}>
          <Text style={styles.heading}>Recently archived</Text>
          {archived.data?.error ? <Text style={styles.danger}>{archived.data.error}</Text> : null}
          {restore.error ? <Text style={styles.danger}>{String(restore.error)}</Text> : null}
          {archived.data && archived.data.agents.length === 0 ? (
            <Text style={styles.muted}>Nothing archived yet.</Text>
          ) : null}
          {archived.data && archived.data.agents.length > 0 ? (
            <View style={styles.group}>
              {archived.data.agents.map((agent, index) => (
                <View key={agent.id} style={[styles.groupRow, index > 0 ? styles.divider : null]}>
                  <View style={{ flexShrink: 1, gap: 2 }}>
                    <Text style={styles.text}>{agent.name || agent.shortId}</Text>
                    <Text style={styles.muted}>
                      {agent.shortId} · {new Date(agent.archivedAt).toLocaleString()} · {agent.reason}
                      {agent.cwd ? ` · ${agent.cwd.replace(/^\/(Users|home)\/[^/]+/, "~")}` : ""}
                    </Text>
                  </View>
                  {agent.stillArchived ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Restore ${agent.name || agent.shortId}`}
                      disabled={restore.isPending}
                      style={styles.ghost}
                      onPress={() => restore.mutate({ machineId, id: agent.id })}
                    >
                      <Text style={styles.ghostText}>
                        {restore.isPending && restore.variables?.id === agent.id ? "Restoring..." : "Restore"}
                      </Text>
                    </Pressable>
                  ) : (
                    <Text style={styles.muted}>Restored</Text>
                  )}
                </View>
              ))}
            </View>
          ) : null}
        </View>
      ) : null}
    </ScrollView>
  );
}

type CheckStyles = Record<
  "group" | "groupRow" | "divider" | "text" | "value" | "muted" | "warning" | "warningSmall" | "dangerValue",
  object
>;

function HealthChecksList({ checks, styles }: { checks: HealthChecks; styles: CheckStyles }) {
  const rows: Array<{
    key: string;
    label: string;
    detail?: string;
    detailTone?: "muted" | "warning";
    right: string;
    tone: "normal" | "warning" | "danger";
  }> = [];

  if (checks.slowX !== null) {
    const parts: string[] = [];
    if (checks.spawnMs !== null) parts.push(`Spawn ${checks.spawnMs.toFixed(1)} ms`);
    if (checks.cpuMs !== null) parts.push(`CPU ${Math.round(checks.cpuMs)} ms`);
    rows.push({
      key: "probe",
      label: "Tool speed",
      detail: parts.join(" · ") || undefined,
      right: `${checks.slowX.toFixed(1)}x`,
      tone: checks.slowX >= 8 ? "danger" : checks.slowX >= 3 ? "warning" : "normal",
    });
  }

  if (checks.sgOk !== null) {
    const ms = formatMs(checks.sgMs);
    const state = checks.sgState ?? (checks.sgOk ? "ok" : "down");
    const statusLabel = state === "ok" ? "OK" : state === "degraded" ? "Degraded" : "Down";
    rows.push({
      key: "secret-gate",
      label: "Secret Gate",
      detail: checks.sgErr ?? undefined,
      right: ms ? `${statusLabel} · ${ms}` : statusLabel,
      tone: state === "ok" ? "normal" : state === "degraded" ? "warning" : "danger",
    });
  }

  if (checks.dockerOk !== null) {
    const ms = formatMs(checks.dockerMs);
    const statusLabel = checks.dockerOk ? "OK" : "Down";
    const bigJump = checks.vmJumpS !== null && Math.abs(checks.vmJumpS) >= 5;
    const detail = checks.dockerErr
      ? checks.dockerErr
      : checks.vmJumpS !== null
        ? `VM clock ${formatJump(checks.vmJumpS)}`
        : undefined;
    rows.push({
      key: "docker",
      label: "Docker (Colima)",
      detail,
      detailTone: bigJump ? "warning" : "muted",
      right: ms ? `${statusLabel} · ${ms}` : statusLabel,
      tone: !checks.dockerOk ? "danger" : bigJump ? "warning" : "normal",
    });
  }

  if (checks.sgStuck !== null) {
    rows.push({
      key: "sg-clients",
      label: "Stuck Secret Gate clients",
      detail: checks.sgMcp !== null ? `${checks.sgMcp} MCP active` : undefined,
      right: checks.sgStuck > 0 ? `${checks.sgStuck} stuck` : "0",
      tone: checks.sgStuck > 0 ? "danger" : "normal",
    });
  }

  if (rows.length === 0) return null;

  return (
    <View style={styles.group}>
      {rows.map((row, index) => (
        <View key={row.key} style={[styles.groupRow, index > 0 ? styles.divider : null]}>
          <View style={{ flexShrink: 1, gap: 2 }}>
            <Text style={styles.text}>{row.label}</Text>
            {row.detail ? (
              <Text style={row.detailTone === "warning" ? styles.warningSmall : styles.muted}>{row.detail}</Text>
            ) : null}
          </View>
          <Text
            style={
              row.tone === "danger" ? styles.dangerValue : row.tone === "warning" ? styles.warning : styles.value
            }
          >
            {row.right}
          </Text>
        </View>
      ))}
    </View>
  );
}

type InstallStyles = Record<"card" | "text" | "muted" | "code" | "heading", object>;

/** Shown when the watched Mac does not have the server-pressure tools yet. */
function InstallHelp({ machine, styles }: { machine: Machine; styles: InstallStyles }) {
  const install = `git clone ${REPO_URL} ~/src/paseo-server-load && ~/src/paseo-server-load/tools/install.sh`;
  return (
    <View style={styles.card}>
      <Text style={styles.text}>
        {machine.mode === "ssh" ? `${machine.label || machine.sshHost} needs` : "This Mac needs"} the server-pressure tools before this
        plugin can show or control anything.
      </Text>
      <Text style={styles.muted}>
        The plugin is only the dashboard. The watchdog, the wait gate, and the switches run on the watched Mac, installed
        from the same repository (macOS only, uses the system python3, no other dependencies).
      </Text>
      <Text style={styles.heading}>
        {machine.mode === "ssh" ? `Run on ${machine.label || machine.sshHost}` : "Run in a terminal on this Mac"}
      </Text>
      <Text selectable style={styles.code}>{install}</Text>
      {machine.mode === "ssh" ? (
        <>
          <Text style={styles.heading}>Or from this Mac</Text>
          <Text selectable style={styles.code}>{`ssh ${machine.sshHost} '${install}'`}</Text>
        </>
      ) : null}
      <Text style={styles.muted}>
        It links ~/.local/bin/server-pressure, adds the Oh My Pi extension when omp is installed, and loads a launchd
        job that runs every minute. Press Refresh when it finishes. To undo it later: ~/src/paseo-server-load/tools/install.sh --remove
      </Text>
    </View>
  );
}
