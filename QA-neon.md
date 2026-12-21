# QA Report: server-pressure and Paseo Server Load Dashboard (Neon)

Branch: `review/neon-pressure`
Base commit: `cddcf1d`
Scope: `tools/server-pressure`, Paseo plugin (`shared/pressure.ts`, `server/pressure.ts`, `index.server.ts`, `client/main.tsx`), `README.md`, and `OVERVIEW.md`.
Live safety: all CLI tests ran with `HOME` pointed at `~/tmp/burst-qa-neon/`. Live state, live switches, launchd jobs, Paseo daemon, and live plugin were untouched.

## Bugs Found and Fixed

### 1. Slow lane could slow the wrong agent (including the lead), missed Codex, and broke with closed threads
- **Severity:** high
- **How to reproduce:**
  Observed directly (read-only) against live Paseo processes on `m1pro-server`:
  ```bash
  # Read-only check on unmodified tools/server-pressure:
  python3 -c '
  import importlib.machinery, importlib.util, json, os
  loader = importlib.machinery.SourceFileLoader("sp", "tools/server-pressure")
  sp = importlib.util.module_from_spec(importlib.util.spec_from_loader("sp", loader))
  loader.exec_module(sp)
  procs = sp.usage_processes()
  kids = {}
  for pid, v in procs.items(): kids.setdefault(v[0], []).append(pid)
  daemons = [p for p, v in procs.items() if v[3].startswith("Paseo Daemon")]
  clis = [p for d in daemons for p in kids.get(d, []) if sp.AGENT_CLI.match(procs[p][3]) and " serve" not in procs[p][3]]
  agents = json.loads(sp.sh(sp.PASEO, "ls", "-g", "--background", "--json", timeout=30))
  files = sp.open_files(clis)
  records = {}
  for pid in clis:
      cwd, opened = files[pid]
      a, c = sp.match_agent(os.path.basename(procs[pid][3].split()[0]), cwd, opened, agents, records)
      print(pid, procs[pid][3][:30], "->", a["id"][:8] if a else None, "cands=", c)
  '
  ```
  Before the fix, `pid=5216` (`agy`, real `PASEO_AGENT_ID=4b28cccd`, idle) and `pid=47646` (`agy`, real `PASEO_AGENT_ID=c6782a32`, running) both lived in `~`, and `match_agent()` returned `c6782a32` for **both PIDs**. Running `server-pressure slow c6782a32` would put `4b28cccd` into the slow lane too. The same happened in a simulated two-`pi` repo (idle lead + running worker): `slow <worker>` matched both PIDs and slowed the lead. Meanwhile `pid=62050` (`codex`, `fa5fde36`) had `cwd=/` in `lsof`, so `match_agent()` returned `None` (`cands=0`). Finally, `paseo ls` returned 105 `closed` agents alongside 9 live ones, so an idle live `pi` agent in any folder with a closed `pi` thread became unmatched.
- **Root cause:** `match_agent()` did not read `PASEO_AGENT_ID` from process env/argv, did not filter out `status == "closed"` agents, did not canonicalize `/tmp` vs `/private/tmp` paths, and applied its `len(running) == 1` fallback independently to every PID in the same `(provider, cwd)` group.
- **Fix commit:** `4a9ea6d` (`match_clis()` reads `PASEO_AGENT_ID` via `ps eww` and cmdline first without logging env, filters out `closed` agents, canonicalizes paths with `os.path.realpath`, matches `nativeHandle` open files, then groups remaining live PIDs by `(provider, cwd)` so two live siblings never map to the same agent; `agent_trees()` also excludes the Paseo daemon, its ancestors, PID 1, and `os.getpid()`). Re-running the live read-only check matched 10/10 live CLIs with `cands=1` and zero duplicates.

### 2. `parse_rfc3339` crashed the entire watchdog on Python 3.9 whenever Docker omitted trailing zeros
- **Severity:** high
- **How to reproduce:**
  ```bash
  mkdir -p ~/tmp/burst-qa-neon/r1/.config/server-pressure
  printf '#!/bin/sh\necho "2026-12-21T18:13:45.12345Z"\n' > ~/tmp/burst-qa-neon/docker-5frac
  chmod +x ~/tmp/burst-qa-neon/docker-5frac
  printf '{"docker":"%s/tmp/burst-qa-neon/docker-5frac","secret_gate_health_url":""}\n' "$HOME" \
    > ~/tmp/burst-qa-neon/r1/.config/server-pressure/config.json
  HOME=~/tmp/burst-qa-neon/r1 /usr/bin/python3 tools/server-pressure checks --now
  ```
  Before the fix: exited 1 with `ValueError: Invalid isoformat string: '2026-12-21T18:13:45.12345+00:00'`.
- **Root cause:** macOS's `/usr/bin/python3` is Python 3.9.6, where `datetime.fromisoformat()` only accepts 0, 3, or 6 fractional digits. Go's `time.RFC3339Nano` (used by `docker info --format '{{.SystemTime}}'`) trims trailing zeros, producing 1, 2, 4, or 5 fractional digits whenever nanoseconds end in zeros. Uncaught `ValueError` aborted the whole watchdog tick before `save_state()`.
- **Fix commit:** `4a9ea6d` (pad fractional seconds to 6 digits and catch `ValueError`).

### 3. `secret_gate_check` crashed on non-dict JSON, allowed trickle hangs past 5 s, and blurred degraded vs down
- **Severity:** high
- **How to reproduce:**
  - Serve `null` or `{"ok":false,"components":["connect"]}` on a local HTTP server and run `HOME=~/tmp/burst-qa-neon/r2 /usr/bin/python3 tools/server-pressure checks --now` -> before fix, exited 1 with `AttributeError: 'NoneType' object has no attribute 'get'` and `'list' object has no attribute 'items'`.
  - Serve HTTP 200 trickling 4 chunks (`{`, `"ok":`, `true`, `}`) 3 seconds apart -> before fix, took **12.77 s** and reported `"sg_ok": true, "sg_ms": 12352` despite `timeout=5`.
  - Serve HTTP 503 with `{"ok":false,"degraded":true,"components":{"telegram":{"ok":false}}}` -> logged `DOWN` and notified `"secret-gate is not answering"` even though it answered with a degraded status, and never logged a later transition from `degraded` to truly unreachable `down`.
- **Root cause:** `json.loads()` output and `components` were not type-checked; `urllib.request.urlopen(..., timeout=5)` sets only per-socket-read timeout (not total deadline) and honors system proxies even for loopback; `log_check_changes()` tracked only a boolean `sg_ok`.
- **Fix commit:** `4a9ea6d` (bypass proxies on loopback, enforce a hard 5 s wall-clock deadline and 64 KB body cap in `read_bounded()`, validate JSON dicts, emit `sg_state` as `"ok" | "degraded" | "down"` while keeping `sg_ok` backwards-compatible, and log/notify degraded vs down accurately). After fix, the trickle server aborted in **5.30 s** with `sg_ok: false, sg_state: "down"`.

### 4. Watchdog tick had sequential 15 s+ hang budget, no overlap lock, and racy `.tmp` writes
- **Severity:** high
- **How to reproduce:**
  ```bash
  # Both mock Secret Gate (sleep 12) and mock docker (sleep 30) hanging:
  HOME=~/tmp/burst-qa-neon/repro2/r10 /usr/bin/python3 tools/server-pressure checks --now --json
  ```
  Before the fix, `checks --now` took **15.46 s** (5 s Secret Gate + 10 s Docker sequentially), or **22 s+** if Secret Gate trickled. `cmd_watchdog()` had no lock file (manual ticks could overlap launchd ticks), used fixed `state.json.tmp` / `slowlane.json.tmp` / `memlog-prev.json.tmp` names, and waited to call `save_state(st)` until after hourly `archive_idle_agents()` (up to 60 s per subagent).
- **Root cause:** Sequential blocking checks, no `fcntl.flock` on watchdog, non-unique temp filenames, and late state persistence.
- **Fix commit:** `4a9ea6d` (run `secret_gate_check` and `docker_check` concurrently in a 2-thread pool, cutting dual-hang time from **15.46 s to 10.49 s**; add non-blocking `watchdog.lock` so overlapping ticks exit cleanly in 0.22 s; use PID-unique `.tmp` files; call `save_state(st)` right after `pause_resume` before hourly archive/slow-lane/report jobs).

### 5. Stuck-client detection false-positived legitimate long-lived `secret-gate` processes
- **Severity:** med
- **How to reproduce:**
  Tested `secret_gate_clients()` against 1 `secret-gate daemon run`, 1 `secret-gate --json mcp`, 1 `secret-gate request wait tok123 --timeout 15m` (age 300 s), 1 `secret-gate exec ... -- sleep 600` with live child, 1 `secret-gate ssh ...` with live child, and 2 genuinely stuck clients (`item read` and `exec` with no child). Before the fix, it returned `{'sg_mcp': 1, 'sg_stuck': 6}` instead of `{'sg_mcp': 1, 'sg_stuck': 2}` (and the 1 `sg_mcp` was actually `daemon run`, not `--json mcp`).
- **Root cause:** Only `argv[1]` was checked against `("mcp", "daemon", "serve", "server")`, so leading flags (`--json`, `--quiet`), active `exec`/`ssh` child wrappers, `request wait` (which defaults to 15 minutes for Telegram approval), and zombie processes were misclassified.
- **Fix commit:** `4a9ea6d` (skip leading flags before reading subcommand, count only `mcp` in `sg_mcp`, ignore `daemon`/`serve`/`server` and zombies, allow `request wait` up to 20 min, and skip `exec`/`ssh`/`attachment exec`/`otp exec` while a child process exists with `ppid == pid`).

### 6. Probe baseline drifted upward during sustained overload, hiding real slowness
- **Severity:** med
- **How to reproduce:**
  Simulating `b = b * 1.00005` per minute under a constant 3.5x slowdown (which should stay yellow):
  - Day 0: `best cpu_ms = 13.00`, reported `slow_x = 3.50`
  - Day 3: `best cpu_ms = 16.13`, reported `slow_x = 2.82` (dropped below yellow threshold `3.0`)
  - Day 7: `best cpu_ms = 21.52`, reported `slow_x = 2.11`
  - Day 14: `best cpu_ms = 35.62`, reported `slow_x = 1.28`
  Also, setting `"probe_red_x": 0` in `config.json` locked the host in permanent RED (`reasons: ['tools 1.0x slower']`), toggling `checks` off wiped `probe_best`, and waking from long sleep could combine old pre-sleep `probe_hist` entries with one wake tick.
- **Root cause:** `probe()` multiplied `best` by `1.00005` on every call regardless of load or elapsed time, `apply_config()` accepted `>= 0` for probe ratios, and `cmd_watchdog()` did not check tick recency (`dt < 300 s`) for `probe_hist` or preserve `probe_best` when `checks` was off.
- **Fix commit:** `4a9ea6d` (drift `probe_best` only when `raw_level == "green"` and `load1 < ncpu`, scaled by clamped `dt <= 120 s` at 7%/day; reject `probe_*_x <= 1` and `vm_clock_jump_seconds`/`stuck_client_seconds <= 0` in config; reset `probe_hist` on gaps `> 300 s`; preserve `probe_best` when `checks` is toggled off; add `timeout=5` to `/usr/bin/true`).

### 7. `report` crashed on corrupt `checks.jsonl`/logs, produced negative downtime, and truncated fractional `--days`
- **Severity:** med
- **How to reproduce:**
  ```bash
  printf 'not json\nnull\n' > ~/tmp/burst-qa-neon/r4/.local/state/server-pressure/checks.jsonl
  HOME=~/tmp/burst-qa-neon/r4 /usr/bin/python3 tools/server-pressure report
  # Before fix: AttributeError: 'NoneType' object has no attribute 'get'

  printf '{"ts":%d,"level":"green","sg_ok":false}\n' "$(($(date +%s)+3600))" \
    > ~/tmp/burst-qa-neon/r4/.local/state/server-pressure/checks.jsonl
  HOME=~/tmp/burst-qa-neon/r4 /usr/bin/python3 tools/server-pressure report --json
  # Before fix: "secret_gate_down_min": -60

  HOME=~/tmp/burst-qa-neon/r4 /usr/bin/python3 tools/server-pressure report --days 0.5
  # Before fix: "Last 0 days: ..."

  HOME=~/tmp/burst-qa-neon/r4 /usr/bin/python3 tools/server-pressure report --days
  # Before fix: IndexError: list index out of range
  ```
- **Root cause:** `report()` assumed every JSON line was a well-formed dict with valid `ts`, `level`, and numeric fields; did not clamp negative timestamp gaps; formatted `days` with `%d`; only printed the shared-services line when `tools_slow_x` was non-empty; and CLI flag parsing lacked bounds checks.
- **Fix commit:** `4a9ea6d` (type-guard every field and timestamp in `report()`, clamp gaps to `[0, 120]`, format `Last %g days`, print shared services whenever `check_ticks > 0`, and add `opt_val()` for clean exit-2 usage errors across `--days`, `--kind`, `--max-wait`, and `--limit`).

### 8. Slow lane wildcard injection, undeletable deleted/archived entries, and corrupt state crash
- **Severity:** med
- **How to reproduce:**
  ```bash
  # With one agent JSON in ~/.paseo/agents/proj/aaaaaaaa-*.json:
  HOME=~/tmp/burst-qa-neon/r5 /usr/bin/python3 tools/server-pressure slow '*'
  # Before fix: matched and added aaaaaaaa!

  rm ~/tmp/burst-qa-neon/r5/.paseo/agents/proj/aaaaaaaa-*.json
  HOME=~/tmp/burst-qa-neon/r5 /usr/bin/python3 tools/server-pressure fast aaaaaaaa
  # Before fix: exit 2 "aaaaaaaa: no such thread" (stuck in slowlane.json)

  printf '[]' > ~/tmp/burst-qa-neon/r5/.local/state/server-pressure/slowlane.json
  HOME=~/tmp/burst-qa-neon/r5 /usr/bin/python3 tools/server-pressure slow
  # Before fix: AttributeError: 'list' object has no attribute 'items'
  ```
  Also, `slowlane_tick()` checked only `if not agent_record(i)`, so archived threads (whose Paseo JSON stays on disk with `"archivedAt"` set) remained in `slowlane.json` forever.
- **Root cause:** Unescaped `glob.glob()`, `fast` not checking `slowlane.json` keys, `load_json()` returning non-dict JSON, and no `archivedAt` check in `slowlane_tick()`.
- **Fix commit:** `4a9ea6d` (strict prefix regex + `glob.escape()`, `fast` resolves against `slowlane.json` too, `slowlane_tick()` drops archived threads, `load_json()` enforces dict, and `taskpolicy` has `timeout=5`).

### 9. Missing Docker binary printed `None ms`, and sleep gaps caused false VM clock jumps
- **Severity:** med
- **How to reproduce:**
  ```bash
  HOME=~/tmp/burst-qa-neon/r3 /usr/bin/python3 tools/server-pressure checks --now
  # Before fix: docker DOWN (/nonexistent/docker not runnable) None ms
  ```
  And calling `docker_check()` after a long sleep compared `vm_skew_s` against a pre-sleep tick.
- **Root cause:** `OSError` path omitted `docker_ms` while `checks_line()` unconditionally formatted `%s ms`; `docker_check()` never checked whether `prev_chk` was recent.
- **Fix commit:** `4a9ea6d` (omit `ms` in `checks_line()` when `None`; only compute `vm_jump_s` when `0 < dt < 300`).

### 10. Plugin server discarded CLI stdout errors and lacked `checks` in `featureSchema`
- **Severity:** med
- **How to reproduce:**
  `shared/pressure.ts` had `featureSchema = z.enum(["gate", "pause", "reap", "archive"])` (missing `"checks"`), and `server/pressure.ts` read only `e.stderr || e.message` on non-zero exits even though `server-pressure` prints exit-2 errors (like ambiguous thread prefixes) to `stdout`.
- **Root cause:** Plugin schema and error extractor had not been updated for `checks` and `slow`/`fast`.
- **Fix commit:** `13c476b` (added `"checks"` to `featureSchema`, added `checks` and `slowLane` to `pressureStatusSchema`, added `runHealthChecks` and `setSlowLane` RPCs, and fell back to `lastLine(e.stdout)` when `stderr` is empty).

### 11. `notify()` AppleScript escaping, weekly report `STATE_DIR` assumption, and README inaccuracies
- **Severity:** low
- **How to reproduce:**
  - A notification containing a backslash `\` breaks `"..."` in `osascript -e`.
  - Writing `report-latest.txt` assumed `STATE_DIR` already existed before `save_state(st)` ran.
  - `tools/server-pressure` docstring omitted `checks` from `on`/`off`.
  - `README.md` contradicted itself on the sidebar row (default off vs "shows up in the sidebar"), claimed `probe_level` needed "three ticks in a row" (median of 3 actually fires on 2 of 3 ticks), and omitted `agy` from the `spawn_cap_*` CLI list.
- **Root cause:** String interpolation in `notify()`, missing `makedirs`/atomic write, and stale docs.
- **Fix commits:** `4a9ea6d`, `8752aae`.

## Analysis Notes

### Watchdog Tick Time Budget and Overlap
- **Normal tick:** ~0.2 s for checks + ~0.2 s for `ps`/`vm_stat`/`sysctl` (+ ~0.3 s if `memlog` is on) = under 1 s total.
- **Worst case when both Secret Gate and Docker hang:** dropped from **15.46 s** (or 22 s+ on HTTP trickle) to **10.49 s** (parallel `max(5 s, 10 s)`).
- **Periodic heavy ticks:** once per hour `archive_idle_agents()` runs (`paseo ls` up to 60 s + `paseo archive` up to 60 s per subagent). Because `save_state(st)` now runs right after `pause_resume()`, `state.json` stays fresh even if an hourly archive run is slow.
- **Overlap:** launchd `StartInterval=60` skips launching a second instance while the LaunchAgent is still running, and the new non-blocking `watchdog.lock` guarantees manual and scheduled ticks cannot overlap or corrupt `state.json`.

### `probe_level` Interaction with Gate, Pause, and Flapping
- Median-of-3 filters single-tick spikes: 1 slow tick does nothing; 2 of 3 ticks `>= 3x` raise green to yellow, and `>= 8x` raise to red.
- Exiting red requires the median to drop below 8x AND `EXIT_RED_SAMPLES=2` consecutive non-red ticks (so 2 to 3 calm minutes after a spike), which prevents rapid red flapping.
- With the baseline drift fix (paused under load), `probe_red_x > 1` validation, and stale `probe_hist` reset across sleep gaps, `probe_level` will not lock up on misconfiguration or wake-up spikes.

### `checks.jsonl` Growth, Rotation, and Weekly Report
- Each line is ~240 bytes (~345 KB/day, ~10 MB/month). Rotation at 20 MB (`checks.jsonl` -> `checks.jsonl.1`) bounds disk use to ~40 MB (~4 months of history), and `report()` reads both `.1` and active files.
- Weekly report starts 7 days after first watchdog tick (`last_report`), writes atomically to `report-latest.txt`, logs a one-line summary, and sends a macOS notification.

## UX Changes Made

### CLI (`4a9ea6d`)
- `server-pressure status --json` now includes `slow_lane` entries so the plugin gets level, health checks, and slow lane in one call (important over SSH).
- `server-pressure slow --json` outputs JSON rows.
- Ambiguous prefixes in `slow`/`fast` now show up to 5 matching short IDs (`ambiguous (2 matches: aaaaaaaa, aaaaabbb)`).
- When two live CLI processes share a folder without a distinguishable ID, `slow` explicitly explains why it skipped them instead of printing a misleading `(no live process)`.
- `server-pressure checks` tells you when `checks` is switched off instead of saying `"no checks yet"`.

### Paseo Plugin Dashboard (`13c476b`)
What the **Server Load** screen looks like now (top to bottom) and why:
1. **Header and machine picker:** Screen title, active machine subtitle, `Refresh` button, and machine tabs when multiple Macs are configured.
2. **Pressure summary card:** Current level (`GREEN · Normal`, `YELLOW · Elevated`, `RED · Overloaded`) colored with `theme.colors.statusSuccess` / `statusWarning` / `statusDanger`, reasons (only when present), memory/swap/load/agent/heavy counts, paused jobs (only when present), and sample time.
3. **Health checks section (new):** Sentence-case heading (`Health checks`) with a `Check now` button (`server-pressure.checks-now` RPC). Shows one grouped `surface1` container with `theme.colors.border` hairline dividers (no nested card-inside-card chrome) and up to four quiet rows: **Tool speed** (`1.2x` with `Spawn ... · CPU ...`), **Secret Gate** (`OK · 17 ms`, `Degraded`, or `Down` with error detail only when unhealthy), **Docker (Colima)** (`OK · 160 ms` or `Down`, plus `VM clock +0.0 s`, highlighted in `statusWarning` only if `|jump| >= 5 s`), and **Stuck Secret Gate clients** (`0` or `N stuck` in `statusDanger`, with active MCP count). Normal states use plain text with no pulsing dots or perpetual green pills (`clean-copy`).
4. **Slow lane section (new):** Sentence-case heading (`Slow lane`), a compact single-row `TextInput` (`Thread ID or prefix`) + `Slow` button (with client-side prefix check before calling `server-pressure.slow`), and a grouped list of slow-lane threads showing title, short ID, start time, and a `Fast` button to restore normal priority immediately. When empty, shows one plain line explaining what happens when a thread is added.
5. **Controls section (updated):** All five toggles (`gate`, `pause`, `reap`, `archive`, and now **`checks`**) in one clean grouped container with hairline dividers, plus `All off` / `All on`.
6. **Recently archived section:** Grouped list with hairline dividers and one-click `Restore`.

All UI code uses React Native primitives only (`rg` audit on `client/`: 0 hits), takes every color from `theme.colors`, keeps `>= 44 px` touch targets on `layout.compact`, keeps zero cross-boundary imports, passes `npm run typecheck` (`tsc --noEmit`) with 0 errors, and passed end-to-end Node execution of compiled `server/pressure.ts` handlers against isolated `tools/server-pressure` (including legacy CLI backwards-compatibility).

## Open Ideas Not Implemented
1. **Rotate `memlog.jsonl`:** `memlog.jsonl` on `m1pro-server` is already 32.6 MB with no rotation; reusing `append_jsonl()` there would cap its disk footprint. Left untouched to stay within the `checks`/slow-lane scope.
2. **Thread picker for Slow lane on local Mac:** On local machines, the plugin could list active Paseo agents via `usePaseo()` so you can tap a thread instead of typing a 4+ char prefix. Kept as a uniform ID input for now because the plugin watches remote SSH Macs too, where `usePaseo()` reflects the local daemon rather than the selected SSH machine.
3. **Optional `probe_can_red` cap:** If a short host CPU burst ever triggers `probe_red_x` (`8x`) while memory is healthy and causes `pause` to SIGSTOP a render unnecessarily, a config flag limiting `probe_level` to `yellow` (unless load/memory is also red) could be added later. Current thresholds (`8x` median of 3 ticks) look well-calibrated from live logs (`slow_x` stays `1.0x` to `1.2x` at normal load).
4. **`pi` process attribution when two `pi` sessions share one folder:** Because Node's `process.title = "pi"` hides `ps eww` env vars on macOS and `pi` does not hold its `.jsonl` transcript file open, two simultaneous live `pi` processes in the exact same directory cannot be told apart reliably from outside. Today we safely skip them rather than slow the wrong thread; if Paseo or `pi` writes a pidfile or stops overwriting argv0, `match_clis()` will automatically match them 1-to-1.
