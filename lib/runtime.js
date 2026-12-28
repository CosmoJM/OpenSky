/* Where OpenSky runs, and the few things that differ because of it.
 *
 *   pi      — the Pi install (install.sh): Electron on the Pi's own screen, systemd user services. The default.
 *   docker  — the container (Dockerfile): MagicMirror as a web server, any number of browsers (tablets, PCs) as
 *             screens, docker/supervisor.js keeps MagicMirror and the calendar service running.
 *
 * Every feature exists in both; only the way some of them work differs (docs/development/architecture.md →
 * "Pi and Docker"). Code asks this module instead of reading OPENSKY_RUNTIME itself, so the switch has one meaning.
 */
"use strict";

const RUNTIME = process.env.OPENSKY_RUNTIME === "docker" ? "docker" : "pi";
const DOCKER = RUNTIME === "docker";
const DRY = process.env.OPENSKY_DRY_RUN === "1";

// The supervisor in the container restarts MagicMirror when it exits with this code (any other exit is a crash:
// restarted too, with a growing pause). Kept in step with docker/supervisor.js.
const RESTART_EXIT_CODE = 75;

/* Can "Restart OpenSky" work here? (Pi: only when running as the systemd service; Docker: always.) */
function canRestart() {
  if (DRY) return true;
  return DOCKER || !!process.env.INVOCATION_ID;
}

/* Restart OpenSky. Pi: the given systemd user units (default MagicMirror + the calendar service). Docker: this process
 * exits shortly after (so the caller can still answer the screen) and the supervisor restarts both.
 * Returns { ok, message }. */
function restart(execFile, { delayMs = 400, units = ["opensky-calendar.service", "opensky.service"] } = {}) {
  if (DRY) { console.log("[OpenSky] restart (dry run — nothing done)"); return { ok: true, message: "Done (test mode)" }; }
  if (DOCKER) {
    console.log("[OpenSky] restarting (the container's supervisor starts OpenSky again)");
    setTimeout(() => process.exit(RESTART_EXIT_CODE), delayMs);
    return { ok: true, message: "Restarting…" };
  }
  if (!process.env.INVOCATION_ID) return { ok: false, message: "OpenSky isn't running as a service here — use Reload instead" };
  execFile("systemctl", ["--user", "--no-block", "restart", ...units], () => {});
  return { ok: true, message: "Restarting…" };
}

module.exports = { RUNTIME, DOCKER, DRY, RESTART_EXIT_CODE, canRestart, restart };
