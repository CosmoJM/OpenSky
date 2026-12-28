#!/usr/bin/env node
/* OpenSky's container supervisor — what systemd does on a Pi.
 *
 *  - Finds the family's files in /config (OPENSKY_DATA) and points every part of OpenSky at them.
 *  - Sets the clock's time zone: TZ if the compose file sets one, else the town's (opensky.json → locale.timezone).
 *  - Runs MagicMirror (server only, on 127.0.0.1) and the calendar service, and starts them again when they stop:
 *    right away after "Restart OpenSky" (exit code 75), after a growing pause after a crash.
 *  - Runs the gate (docker/gate.js) on port 8080, the only port the container needs: the family passcode, the first
 *    visit's welcome, phone setup under /setup/, and a "starting…" page while MagicMirror isn't up yet.
 *  - Stops everything cleanly on `docker stop`.
 */
"use strict";
const fs = require("fs");
const path = require("path");
const { spawn } = require("child_process");

const REPO = path.resolve(__dirname, "..");
const DATA = path.resolve(process.env.OPENSKY_DATA || "/config");
const MM = process.env.OPENSKY_MM || "/opt/MagicMirror";
const VENV_PY = process.env.OPENSKY_VENV_PYTHON || "/opt/venv/bin/python";
const PORT = Number(process.env.OPENSKY_LISTEN_PORT) || 8080;   // inside the container; publish it as any port
const MM_PORT = 8081, SETUP_PORT = 8090;
const RESTART_EXIT_CODE = require(path.join(REPO, "lib", "runtime.js")).RESTART_EXIT_CODE;
const say = (m) => console.log(`[OpenSky] ${m}`);
const USER_TZ = process.env.TZ || "";   // what the compose file set (the children get the one worked out below)
const FILES = {
  settings: path.join(DATA, "opensky.json"),
  secrets: path.join(DATA, "secrets.json")
};

/* ---------- the family's folder ---------- */
function prepareData() {
  fs.mkdirSync(DATA, { recursive: true });
  try { fs.accessSync(DATA, fs.constants.W_OK); } catch (e) {
    say(`Can't write to ${DATA} (the settings folder). Give it to user ${process.getuid()}:${process.getgid()} — see docs/docker.md → Permissions.`);
    process.exit(1);
  }
  if (!fs.existsSync(FILES.secrets)) {
    fs.copyFileSync(path.join(REPO, "config", "secrets.example.json"), FILES.secrets);
    say("Created secrets.json (passwords and keys — only OpenSky's server reads it)");
  }
  try { fs.chmodSync(FILES.secrets, 0o600); } catch (e) { /* a folder that doesn't keep permissions (some NAS shares) */ }
}

function readSettings() {
  try { return JSON.parse(fs.readFileSync(FILES.settings, "utf8")); } catch (e) { return null; }
}

/* The time zone: TZ from the compose file wins; else the town's; else UTC (Settings says so). */
function timeZone() {
  const valid = (z) => typeof z === "string" && /^[A-Za-z0-9_+\-/]+$/.test(z) && !z.includes("..") && fs.existsSync(path.join("/usr/share/zoneinfo", z));
  const fromEnv = USER_TZ;
  if (fromEnv) {
    if (valid(fromEnv)) return { tz: fromEnv, from: "compose" };
    say(`TZ=${fromEnv} isn't a time zone (examples: America/New_York, Europe/London) — using the town's instead`);
  }
  const s = readSettings();
  const z = s && s.locale && s.locale.timezone;
  if (valid(z)) return { tz: z, from: "settings" };
  return { tz: "UTC", from: "default" };
}

function language() {
  const s = readSettings();
  const loc = s && s.locale && s.locale.locale;
  return /^[a-z]{2}(-[A-Z]{2})?$/.test(loc || "") ? loc.replace("-", "_") : "en_US";
}

function childEnv() {
  const { tz, from } = timeZone();
  return {
    ...process.env,
    TZ: tz,
    OPENSKY_TZ_FROM: from,            // Settings → System shows where the time zone came from
    LANGUAGE: language(),
    OPENSKY_RUNTIME: "docker",
    OPENSKY_SETTINGS: FILES.settings,
    OPENSKY_SECRETS: FILES.secrets,
    OPENSKY_LOCAL_CALENDAR: path.join(DATA, "local-calendar.json"),
    OPENSKY_LOCAL_LISTS: path.join(DATA, "lists.json"),
    OPENSKY_CALENDAR_CACHE: path.join(DATA, "calendar-cache"),
    OPENSKY_MM: MM,
    OPENSKY_ADDRESS: "127.0.0.1",      // only the gate talks to MagicMirror
    OPENSKY_PORT: String(MM_PORT),
    OPENSKY_SETUP_ADDRESS: "127.0.0.1",
    OPENSKY_SETUP_PORT: String(SETUP_PORT)
  };
}

/* ---------- children ---------- */
let stopping = false;
const BACKOFF = [1, 2, 5, 10, 30];

class Child {
  constructor(name, cmd, args, cwd) { Object.assign(this, { name, cmd, args, cwd, proc: null, crashes: 0, timer: null, startedAt: 0, onExit: null, onState: () => {} }); }
  start() {
    if (stopping || this.proc) return;
    clearTimeout(this.timer);
    this.startedAt = Date.now();
    this.proc = spawn(this.cmd, this.args, { cwd: this.cwd, env: childEnv(), stdio: "inherit" });
    this.onState("starting");
    this.proc.on("error", (e) => say(`${this.name} couldn't start: ${e.message}`));
    this.proc.on("exit", (code, signal) => {
      this.proc = null;
      this.onState("stopped");
      if (stopping || this.planned) { this.planned = false; return; }   // (stopped on purpose: whoever stopped it starts it)
      if (this.onExit && this.onExit(code)) return;
      if (Date.now() - this.startedAt > 120000) this.crashes = 0;   // it ran a while: not a crash loop
      const wait = BACKOFF[Math.min(this.crashes, BACKOFF.length - 1)];
      this.crashes++;
      say(`${this.name} stopped (${signal || `exit ${code}`}) — starting it again in ${wait} s`);
      this.timer = setTimeout(() => this.start(), wait * 1000);
    });
  }
  stop() {
    clearTimeout(this.timer);
    const p = this.proc;
    if (!p) return Promise.resolve();
    this.planned = true;
    return new Promise((resolve) => {
      const kill = setTimeout(() => { try { p.kill("SIGKILL"); } catch (e) { /* gone */ } }, 7000);
      p.once("exit", () => { clearTimeout(kill); resolve(); });
      try { p.kill("SIGTERM"); } catch (e) { resolve(); }
    });
  }
  async restart() { this.crashes = 0; await this.stop(); this.start(); }
}

const mm = new Child("MagicMirror", process.execPath, ["serveronly"], MM);
const cal = new Child("Calendar service", VENV_PY, [path.join(REPO, "services", "calendar-service", "calendar_service.py")], DATA);

async function restartAll(why) {
  if (stopping) return;
  say(`restarting OpenSky${why ? ` (${why})` : ""}`);
  mm.onState("stopped");   // at once: no screen loads a page from the one that's stopping
  await Promise.all([mm.stop(), cal.stop()]);
  mm.crashes = 0; cal.crashes = 0;
  cal.start(); mm.start();
}

// "Restart OpenSky" (Settings, phone setup's Finish): MagicMirror exits with 75 → both start again with fresh settings
mm.onExit = (code) => {
  if (code !== RESTART_EXIT_CODE) return false;
  restartAll("asked from the screen");
  return true;
};

/* ---------- start ---------- */
prepareData();
const { tz, from } = timeZone();
say(`OpenSky ${process.env.OPENSKY_VERSION || ""} in Docker · settings in ${DATA} · time zone ${tz}${from === "default" ? " (set TZ, or pick your town)" : ""}`);

const gate = require("./gate.js").create({
  data: DATA, port: PORT, mmPort: MM_PORT, setupPort: SETUP_PORT, settingsFile: FILES.settings,
  restart: (why) => restartAll(why)
});
mm.onState = (st) => (st === "starting" ? gate.mmStarting() : gate.mmStopped());
gate.listen(() => {
  say(`Open http://<this computer>:${process.env.OPENSKY_PUBLISHED_PORT || PORT} on each screen`);
  cal.start();
  mm.start();
});

async function shutdown(sig) {
  if (stopping) return;
  stopping = true;
  say(`stopping (${sig})`);
  gate.close();
  await Promise.all([mm.stop(), cal.stop()]);
  process.exit(0);
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
// `opensky restart` inside the container (docker/opensky), or `docker kill -s HUP opensky`
process.on("SIGHUP", () => restartAll("opensky restart"));
try { fs.writeFileSync("/tmp/opensky-supervisor.pid", String(process.pid)); } catch (e) { /* (the command then says it can't) */ }
process.on("SIGINT", () => shutdown("SIGINT"));
