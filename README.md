# Server Load for Paseo

A Paseo plugin and a small macOS watchdog for a Mac that runs many coding agents at once. When memory runs low:

- new agents and heavy jobs wait instead of piling on,
- the newest heavy jobs pause so the oldest can finish,
- leftover test browsers get closed, and
- idle subagents get archived.

The plugin shows the current level, health checks, and slow-lane threads, and lets you turn each control on or off.

It was built for a 16 GB M1 Pro that runs a Paseo daemon with a dozen or more Oh My Pi, Claude Code, and Codex sessions. The defaults fit that kind of machine, and you can change every limit.

## What's in here

| Path | What it is |
|---|---|
| `tools/server-pressure` | The command. It checks memory, answers the wait gate, runs the watchdog, and turns features on or off. Python 3.9 or later, no extra packages. |
| `tools/install.sh` | Links the command into `~/.local/bin`, adds the Oh My Pi extension if `omp` is installed, and starts the watchdog. `--remove` undoes it. |
| `tools/pressure-gate.ts` | Oh My Pi extension. It checks the gate before starting subagents, before Paseo `create_agent` calls, and before heavy shell commands. |
| everything else | The Paseo plugin: an optional **Server Load** sidebar row (off by default; **Show in sidebar** in its settings), a Command Center action, and a settings screen. |

## Install

Server Load has two parts, and you need both:

1. **The tools**, on every Mac you want to watch. They do the real work.
2. **The plugin**, in every Paseo daemon you want to see it from. It's only the dashboard.

If a Mac is missing the tools, the Server Load screen says so and shows the command to run.

### 1. Tools (on each Mac you want to watch)

You need macOS, the built-in `/usr/bin/python3` (Python 3.9 or later), and `git`.

```bash
git clone https://github.com/nerveband/paseo-server-load.git ~/src/paseo-server-load
~/src/paseo-server-load/tools/install.sh
server-pressure status
```

`install.sh` links `~/.local/bin/server-pressure`, links the Oh My Pi extension into `~/.omp/agent/extensions/` if `omp` is installed, and adds a launchd job (`io.github.nerveband.server-pressure`) that runs the watchdog every minute. It doesn't need `sudo`.

macOS privacy rules stop the built-in Python, when launchd runs it, from reading external disks, so the daily disk snapshot would list folders there as "could not size". To fix that, run the watchdog with a Python that has Full Disk Access (System Settings → Privacy & Security → Full Disk Access): `SERVER_PRESSURE_PYTHON=/path/to/python3 tools/install.sh`. Programs the watchdog starts, like `du`, inherit that access. Re-running `install.sh` without the variable keeps the interpreter already installed. Prefer a Python whose path doesn't change on upgrade (for example a pyenv version): Full Disk Access is tied to the file, so a Homebrew upgrade to a new version folder loses it.

To install on a Mac you reach over SSH, run the same two lines there, or run this from your own Mac:

```bash
ssh <host> 'git clone https://github.com/nerveband/paseo-server-load.git ~/src/paseo-server-load && ~/src/paseo-server-load/tools/install.sh'
```

To update later:

```bash
git -C ~/src/paseo-server-load pull && ~/src/paseo-server-load/tools/install.sh
```

### 2. Plugin (in each Paseo daemon)

```bash
paseo plugin install git:nerveband/paseo-server-load
```

You need Paseo 0.13.0 or later. Open **Server Load** from the Command Center, or turn on **Show in sidebar** in the plugin's settings.

## Watch several Macs

Open **Settings → Plugins**, pick **Server Load** from the server-load menu (or run **Server Load settings** from the Command Center), and add each Mac you want to watch:

- **This Mac** is the Mac the Paseo daemon runs on.
- **Another Mac over SSH** runs `server-pressure` on that Mac through `ssh`. Use an `~/.ssh/config` alias or `user@host`, with a key that logs in without a prompt. The plugin can't answer prompts, so 1Password and other agents that ask for approval won't work. Test it with `ssh -o BatchMode=yes <host> true`.

The Server Load screen has a button for each Mac at the top. Tap one to switch. The first Mac in the list opens by default, and **Move up** changes the order. A common setup: a laptop daemon that watches the laptop and the server, and a server daemon that watches only **This Mac**.

## Levels

`server-pressure` checks the kernel's memory-pressure level, how much memory is free, how fast the Mac is reading back from swap, and the one-minute load average.

| Level | When | What happens |
|---|---|---|
| red | kernel pressure critical, free memory ≤ 10%, swap-in ≥ 40 MB/s, or load ≥ 4 × cores | new agents and heavy jobs wait; newer heavy jobs pause |
| yellow | kernel pressure warn, free memory ≤ 20%, swap-in ≥ 8 MB/s, or load ≥ 2 × cores | one heavy job at a time; new agents wait above 16 running agents |
| green | anything else | new agents wait above 24 running agents |

When the **checks** switch is on, the level also follows how slow tools feel: if the tool probe (below) runs 3 or more times slower than its best across at least two of the last three ticks (the median of the last three), the level is at least yellow; 8 or more times slower makes it red.

The level leaves red only after two calm checks in a row, so it doesn't flip back and forth.

## Commands

```text
server-pressure status [--json]
server-pressure gate [--kind spawn|heavy] [--max-wait SEC] [--json]   exit 0 = go, 75 = still blocked
server-pressure off [all|gate|pause|reap|archive|checks|memlog ...]
server-pressure on  [all|gate|pause|reap|archive|checks|memlog ...]
server-pressure checks [--json] [--now]
server-pressure report [--days N] [--json]
server-pressure slow [--json] [<agent-id> ...]
server-pressure fast <agent-id> ...
server-pressure memlog [--json]
server-pressure disklog [--json] [--snapshot]
server-pressure archived [--json] [--limit N]
server-pressure restore <agent-id>
server-pressure config
```

Other agents can follow the same rule. Run `server-pressure gate --kind spawn` before starting agents and `server-pressure gate --kind heavy` before builds, renders, or test suites. If it exits with 75, stop and report.

## Settings

### Plugin machines (Settings → Plugins → server-load → Server Load, in each daemon)

| Field | Default | Meaning |
|---|---|---|
| This Mac / Another Mac over SSH | This Mac | Where `server-pressure` runs. |
| SSH host | empty | `~/.ssh/config` alias or `user@host`. Letters, numbers, `.`, `_`, `@`, and `-` only. |
| Name | hostname or SSH host | The label on the Mac's button. |
| server-pressure command | `~/.local/bin/server-pressure` | Where the command is on that Mac. |

### Watchdog (`~/.config/server-pressure/config.json` on each watched Mac)

Every setting is optional. Unknown settings or bad values are skipped, and the plugin and `server-pressure config` show a warning.

```json
{
  "red_mem_available_pct": 10,
  "yellow_mem_available_pct": 20,
  "red_swapin_mb_per_s": 40,
  "yellow_swapin_mb_per_s": 8,
  "red_load_per_cpu": 4,
  "yellow_load_per_cpu": 2,
  "spawn_cap_green": 24,
  "spawn_cap_yellow": 16,
  "max_pause_minutes": 20,
  "archive_subagent_idle_hours": 6,
  "orphan_min_age_hours": 2,
  "devserver_min_age_hours": 48,
  "vm_clock_jump_seconds": 5,
  "stuck_client_seconds": 120,
  "probe_yellow_x": 3,
  "probe_red_x": 8,
  "secret_gate_health_url": "http://127.0.0.1:18080/health",
  "docker_context": "colima",
  "docker": "/opt/homebrew/bin/docker",
  "paseo": "~/.local/bin/paseo",
  "disk_groups": {"projects": ["~/src/client/*"], "agent data": ["~/.paseo", "~/.omp"]}
}
```

An empty `secret_gate_health_url` or `docker_context` turns that check off. `probe_yellow_x` and `probe_red_x` must be greater than 1; `vm_clock_jump_seconds` and `stuck_client_seconds` must be greater than 0.

`spawn_cap_*` counts agent programs (omp, claude, codex, pi, opencode, antigravity, agy) that the Paseo daemon started.

`disk_groups` replaces the folders the disk snapshot sizes: group name → list of globs, one row per match. A match that contains another match in the same group is dropped, so `~/src/*` plus `~/src/client/*` lists each client project once instead of `~/src/client` as a whole. The default covers projects under `~/src`, `~/worktrees`, private folders (`~/.local/share/*-private/*` and `/Volumes/*/wavedepth-private/*`), agent data (Paseo, omp, Codex, Gemini, Claude, pi, Aside), caches, and `~/state`, `~/tmp`, Dropbox, Downloads, and Movies.

## What each switch does

- **gate**: affects only the command. When it's off, `server-pressure gate` always says go.
- **pause**: pauses (`SIGSTOP`) and later resumes (`SIGCONT`) ffmpeg, rembg, whisper, demucs, and hyperframes or remotion renders. The oldest one keeps running. Paused jobs resume one per minute once the level drops, and always after `max_pause_minutes`. Turning pause off resumes everything at once. A paused job can still hit its own timeout.
- **reap**: stops (`SIGTERM`) leftover processes that launchd adopted but doesn't manage, if they match a Go test script, a Playwright or Oh My Pi test browser, or (after `devserver_min_age_hours`) an `astro`, `vite`, `next`, `nuxt`, `remix`, or `wrangler` dev server.
- **archive**: archives Paseo subagents (agents with a parent-agent label) when both the subagent and its parent have been idle for `archive_subagent_idle_hours`. It never archives an agent you started. Each archive is logged to `~/.local/state/server-pressure/archived.jsonl`. `restore`, or the plugin's **Restore** button, runs `paseo agent reload`, which brings the agent back with its history and sends no prompt.
- **memlog**: off by default and not included in `all`. While on, every watchdog tick appends one line to `~/.local/state/server-pressure/memlog.jsonl` for each Paseo agent's process tree (matched to its thread by provider and working folder, then open session file, then running status): resident memory, CPU cores used since the last tick, and share of GPU time. It also records the biggest other process trees by memory, CPU, and GPU, the whole machine's busy cores, and the GPU's utilization. `server-pressure memlog` summarizes it: each agent's peak memory and cores, CPU and GPU minutes, how many agents passed 1, 2, and 4 GB or 1, 2, and 4 cores, and whole-machine CPU and GPU percentiles. Memory is RSS, so shared libraries count once per process. Per-agent CPU counts processes alive at a sample; jobs that start and finish between samples only show in the whole-machine CPU (from the kernel's CPU ticks), which the summary reports as short-job core-minutes. GPU time per process comes from the GPU driver's per-client counters (`ioreg`), so no root is needed. GPU utilization is a point sample each minute. Once a day while memlog is on, the watchdog also starts a low-priority disk snapshot (`du` over the `disk_groups` folders, a few minutes) that appends to `~/.local/state/server-pressure/disklog.jsonl`: size of each folder, how many Paseo threads ran in it (all time and the last 30 days), and free space on every mounted volume. `server-pressure disklog` shows the latest sizes, GB per thread, and which folders grew most since the first snapshot; `disklog --snapshot` takes one now.

- **checks**: on by default and part of `all`. Every watchdog tick runs four quick checks (about 0.2 s together; Secret Gate and Docker run in parallel so the worst case when both hang is 10 s) and appends them to `~/.local/state/server-pressure/checks.jsonl` (rotated at 20 MB):
  - **Tool probe**: three process spawns and a fixed CPU loop, timed against the best time seen. The best drifts up about 7% per calm day (when the level is green and load is below the core count) so one unusually fast tick does not set the bar forever, and pauses drift under load so a long overload cannot hide slowness. `slow_x` is how many times slower tools are right now. A 12-second test with 30 busy processes measured about 6×.
  - **Secret Gate**: `GET secret_gate_health_url` with a hard 5-second total deadline (bypassing proxies for localhost). HTTP 503, `"ok": false`, `"degraded": true`, or unhealthy components count as degraded; connection errors, timeouts, or other non-200 replies count as down.
  - **Docker**: `docker --context colima info` with a 10-second timeout, plus the VM's clock against the Mac's across consecutive recent ticks. A starved VM's clock stops and then jumps when it catches up; a jump of `vm_clock_jump_seconds` or more is logged as a VM freeze.
  - **Stuck secret-gate clients**: one-shot `secret-gate` commands running longer than `stuck_client_seconds`. Long-lived MCP servers (`mcp`, even with leading flags like `--json`), the cache daemon (`daemon`), active `request wait` approval waits (up to 20 minutes), and `exec`/`ssh` wrappers that have already started their child command do not count as stuck.

  Secret Gate or Docker going down, becoming degraded, or recovering, VM freezes, and stuck clients are logged as `health ...` lines, and degraded or down states also post a notification. `server-pressure checks` shows the last tick (`--now` runs them now). `server-pressure report` sums up the last 7 days: time in each level, red spells, tool slowdown by level, and minutes each shared service was down. Once a week the watchdog writes that summary to the log and to `~/.local/state/server-pressure/report-latest.txt`, and posts a notification.

## Slow lane

`server-pressure slow <agent-id>` gives a Paseo thread and every process it starts macOS background priority (`taskpolicy -b`): it runs on the efficiency cores, behind everything else, with throttled disk access. Model time runs in the cloud and is not affected. A fixed CPU loop ran 6× slower in the slow lane on an idle Mac. The watchdog reapplies it every minute so new child processes join, and drops threads that are archived or no longer exist. `server-pressure fast <agent-id>` takes a thread out right away (and can also remove a deleted thread's entry). `server-pressure slow` with no ids lists the slow lane (`--json` for JSON). You can also view, add, and remove slow-lane threads from the Server Load screen in Paseo.

Threads are matched to live CLI processes by `PASEO_AGENT_ID` when present (Antigravity, Codex, Oh My Pi, Claude), then by open session file, then by unique open agent in that folder. If multiple live processes share a folder and cannot be told apart, the slow lane skips them rather than risk slowing the wrong thread.

Every action is logged to `~/Library/Logs/server-pressure.log`.

## Uninstall

```bash
~/src/paseo-server-load/tools/install.sh --remove
paseo plugin remove server-load
```

## Work on the code

```bash
npm install
npm run typecheck
npm test
```

## License

MIT
