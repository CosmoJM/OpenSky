// OpenSky in Docker, the hard cases: bad starts (wrong PUID, a folder it can't write, a read-only folder, a wrong
// time zone, a read-only container), files copied in as root, passwords and keys that must never leave the server,
// MagicMirror or the calendar service killed (once, and again and again), a storm of restarts, damaged data files,
// a hundred live connections, signing every screen out, `docker restart`, a new container on the same folder,
// OPENSKY_PASSCODE, and `docker stop` while it's still starting.
// Run by tools/docker/edge.sh (it builds the image). Needs: OPENSKY_IMAGE, DOCKER_CMD; no browsers.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { execFileSync, spawnSync } = require("child_process");

const IMAGE = process.env.OPENSKY_IMAGE || "opensky:test";
const DOCKER = (process.env.DOCKER_CMD || "sudo -n docker").split(" ");
const PORT = Number(process.env.OPENSKY_TEST_PORT) || 18281;
const TAG = `opensky-edge-${process.pid}`;
const UID = process.getuid(), GID = process.getgid();
const PASS = "orchard 5";

let pass = 0, fail = 0;
const ok = (k, v, info) => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k}${info !== undefined ? (v ? `  (${typeof info === "string" ? info : JSON.stringify(info)})` : "  — " + JSON.stringify(info).slice(0, 500)) : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, secs = 30, every = 500) { const end = Date.now() + secs * 1000; for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } if (Date.now() > end) return null; await sleep(every); } }
const docker = (...args) => spawnSync(DOCKER[0], [...DOCKER.slice(1), ...args], { encoding: "utf8", timeout: 120000 });
const names = new Set();
const dirs = [];
function cleanup() { for (const n of names) docker("rm", "-f", n); for (const d of dirs) docker("run", "--rm", "-v", `${d}:/d`, "--entrypoint", "sh", IMAGE, "-c", "rm -rf /d/* /d/.[!.]*"); for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }); }
process.on("exit", cleanup);
process.on("SIGINT", () => process.exit(130));

function newData() { const d = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-edge-")); fs.chmodSync(d, 0o755); dirs.push(d); return d; }
function run(name, data, extra = [], { port = PORT, env = {} } = {}) {
  names.add(name);
  docker("rm", "-f", name);
  const e = Object.entries({ PUID: String(UID), PGID: String(GID), ...env }).flatMap(([k, v]) => ["-e", `${k}=${v}`]);
  const r = docker("run", "-d", "--name", name, "-p", `127.0.0.1:${port}:8080`, ...(data ? ["-v", `${data}:/config`] : []), ...e, ...extra, IMAGE);
  return r.status === 0;
}
const logs = (name) => { const r = docker("logs", name); return `${r.stdout}${r.stderr}`; };
const inspect = (name, f) => (docker("inspect", "-f", f, name).stdout || "").trim();
async function exited(name, secs = 20) { return until(() => inspect(name, "{{.State.Running}}") === "false", secs); }

async function http(port, p, { method = "GET", headers = {}, body } = {}) {
  const t0 = Date.now();
  const r = await fetch(`http://127.0.0.1:${port}${p}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(15000) });
  const text = await r.text();
  let json = null; try { json = JSON.parse(text); } catch (e) { /* html */ }
  return { status: r.status, headers: r.headers, text, json, ms: Date.now() - t0, cookie: (r.headers.get("set-cookie") || "").split(";")[0] };
}
const POSTH = { "Content-Type": "application/json", "X-OpenSky": "1" };
const health = (port = PORT, cookie = "") => http(port, "/opensky-gate/health", { headers: cookie ? { Cookie: cookie } : {} }).catch(() => ({ status: 0, json: null }));
const up = async (port = PORT, secs = 120) => until(async () => (await health(port)).status === 200, secs, 1000);
const login = async (port = PORT, pc = PASS) => (await http(port, "/opensky-gate/login", { method: "POST", headers: POSTH, body: { passcode: pc } })).cookie;

// processes inside the container (no ps in a slim image: /proc)
function procs(name) {
  const r = docker("exec", name, "node", "-e", `const fs=require("fs");for(const p of fs.readdirSync("/proc").filter(x=>/^\\d+$/.test(x))){try{console.log(p+" "+fs.readFileSync("/proc/"+p+"/cmdline","utf8").split("\\0").join(" "))}catch(e){}}`);
  return (r.stdout || "").split("\n").filter(Boolean).map((l) => { const i = l.indexOf(" "); return { pid: l.slice(0, i), cmd: l.slice(i + 1) }; });
}
const mmProcs = (name) => procs(name).filter((p) => /serveronly/.test(p.cmd));
const calProcs = (name) => procs(name).filter((p) => /calendar_service\.py/.test(p.cmd));
const envOf = (name, pid) => Object.fromEntries((docker("exec", "-u", `${UID}:${GID}`, name, "cat", `/proc/${pid}/environ`).stdout || "").split("\0").filter(Boolean).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]));

/* A live connection the way a screen makes one (socket.io over WebSocket), speaking just enough of the protocol. */
function liveClient(port, cookie, ns = "/MMM-OpenSky-Lists") {
  return new Promise((resolve) => {
    const c = { open: false, closed: false, got: [], ws: null };
    let ws;
    try { ws = new WebSocket(`ws://127.0.0.1:${port}/socket.io/?EIO=4&transport=websocket`, { headers: { Cookie: cookie, Origin: `http://127.0.0.1:${port}` } }); }
    catch (e) { return resolve(c); }
    c.ws = ws;
    c.send = (ev, payload) => ws.send(`42${ns},${JSON.stringify([ev, payload])}`);
    ws.onmessage = (m) => {
      const d = String(m.data);
      if (d[0] === "0") ws.send(`40${ns},`);
      else if (d === "2") ws.send("3");
      else if (d.startsWith(`40${ns},`)) { c.open = true; resolve(c); }
      else if (d.startsWith(`42${ns},`)) { try { c.got.push(JSON.parse(d.slice(ns.length + 3))); } catch (e) { /* not for us */ } }
    };
    ws.onclose = () => { c.closed = true; resolve(c); };
    ws.onerror = () => {};
    setTimeout(() => resolve(c), 15000);
  });
}

// passwords and keys that must never reach a screen or the logs
const CANARY = `canary${crypto.randomBytes(6).toString("hex")}`;
function canarySecrets() {
  const c = (k) => `${CANARY}-${k}`;
  return {
    weather: { openweathermap: { apiKey: c("owm") } }, photos: { immich: { apiKey: c("immich") } },
    embeds: { smarthome: { url: `http://10.9.9.9/${c("embedurl")}`, pin: "4821" } }, lists: { todoist: { token: c("todoist") } },
    google: { clientId: c("gid"), clientSecret: c("gsecret"), refreshToken: c("grefresh") },
    homeassistant: { url: `http://10.9.9.9:8123/${c("haurl")}`, token: c("hatoken") },
    calendar: { sources: { Mom: `https://calendar.example/${c("ical")}.ics` }, caldav: {} }
  };
}

(async () => {
  console.log(`image ${IMAGE}`);

  /* ---------- 1. starts that can't work say why (and stop, instead of looping) ---------- */
  {
    const d = newData();
    run(`${TAG}-a`, d, [], { env: { PUID: "abc" } });
    await exited(`${TAG}-a`);
    ok("C1 PUID that isn't a number: stops with a plain message", inspect(`${TAG}-a`, "{{.State.ExitCode}}") !== "0" && /PUID and PGID must be numbers/.test(logs(`${TAG}-a`)), logs(`${TAG}-a`).slice(-300));

    run(`${TAG}-b`, d, ["--user", "4242:4242"]);
    await exited(`${TAG}-b`);
    ok("C2 run as a user who can't write the folder: stops and says how to fix it", inspect(`${TAG}-b`, "{{.State.ExitCode}}") === "1" && /can't write to \/config/i.test(logs(`${TAG}-b`)) && /chown/.test(logs(`${TAG}-b`)), logs(`${TAG}-b`).slice(-300));

    names.add(`${TAG}-c`); docker("rm", "-f", `${TAG}-c`);
    docker("run", "-d", "--name", `${TAG}-c`, "-v", `${d}:/config:ro`, "-e", "PUID=4243", "-e", "PGID=4243", IMAGE);
    await exited(`${TAG}-c`);
    ok("C3 a read-only settings folder: stops and says so", inspect(`${TAG}-c`, "{{.State.ExitCode}}") === "1" && /Can't write to \/config/.test(logs(`${TAG}-c`)), logs(`${TAG}-c`).slice(-300));
    ["a", "b", "c"].forEach((x) => docker("rm", "-f", `${TAG}-${x}`));
  }

  /* ---------- 2. odd but workable starts ---------- */
  {
    const d = newData();
    run(`${TAG}-tz`, d, [], { port: PORT + 1, env: { TZ: "Mars/Olympus_Mons" } });
    const st = await until(() => (/time zone/.test(logs(`${TAG}-tz`)) ? true : null), 30);
    const mm = await until(() => mmProcs(`${TAG}-tz`)[0], 30);
    const env = mm ? envOf(`${TAG}-tz`, mm.pid) : {};
    ok("C4 TZ that isn't a time zone: a plain warning, and the clock falls back (UTC until a town is picked)", st && /isn't a time zone/.test(logs(`${TAG}-tz`)) && env.TZ === "UTC" && env.OPENSKY_TZ_FROM === "default", env.TZ);
    docker("rm", "-f", `${TAG}-tz`);

    const d2 = newData();
    run(`${TAG}-ro`, d2, ["--read-only", "--tmpfs", "/tmp"], { port: PORT + 2 });
    const r = await until(async () => { const x = await http(PORT + 2, "/", { headers: { Accept: "text/html" } }).catch(() => null); return x && x.status === 303 ? x : null; }, 60);
    ok("C5 a read-only container (--read-only, with /tmp as tmpfs) still starts and shows the welcome", !!r && /welcome/.test(r.headers.get("location") || ""), logs(`${TAG}-ro`).slice(-400));
    docker("rm", "-f", `${TAG}-ro`);
  }

  /* ---------- 3. a family's container ---------- */
  const D = newData();
  const N = `${TAG}-main`;
  // files copied in by root (a restore done with sudo), and secrets with canaries in every field
  docker("run", "--rm", "-v", `${D}:/config`, "--entrypoint", "sh", IMAGE, "-c", `echo '{"lists":{"Groceries":[]}}' > /config/lists.json && mkdir -p /config/photos && chmod 600 /config/lists.json`);
  fs.writeFileSync(path.join(D, "secrets.json"), JSON.stringify(canarySecrets(), null, 2));
  ok("C6 (set-up) a file owned by root is in the folder", fs.statSync(path.join(D, "lists.json")).uid === 0);
  run(N, D);
  await until(async () => (await http(PORT, "/opensky-gate/welcome").catch(() => ({ status: 0 }))).status === 200, 60);
  ok("C7 files copied in as root are handed to PUID:PGID at start", fs.statSync(path.join(D, "lists.json")).uid === UID && fs.statSync(path.join(D, "photos")).uid === UID);
  let r = await http(PORT, "/opensky-gate/welcome", { method: "POST", headers: POSTH, body: {
    family: "The Edges", passcode: PASS, passcode2: PASS, timezone: "Europe/Paris",
    place: { name: "Chicago", latitude: 41.85, longitude: -87.65, country: "US", timezone: "America/Chicago" } } });
  ok("C8 the welcome (town given): settings made, signed in", r.status === 200 && /^opensky_screen=/.test(r.cookie), r.status);
  let cookie = r.cookie;
  ok("C9 OpenSky comes up after the welcome", !!(await up()), logs(N).slice(-500));
  let mm = mmProcs(N)[0];
  let env = mm ? envOf(N, mm.pid) : {};
  ok("C10 the clock follows the town picked (not the browser's zone)", env.TZ === "America/Chicago" && env.OPENSKY_TZ_FROM === "settings", [env.TZ, env.OPENSKY_TZ_FROM]);

  // passwords and keys never reach a screen
  const page = await http(PORT, "/", { headers: { Accept: "text/html", Cookie: cookie } });
  const cfg = await http(PORT, "/config/", { headers: { Cookie: cookie } });
  // the page's scripts and every module's own script and helpers a screen loads
  const scripts = [...page.text.matchAll(/src="([^"]+\.js)"/g)].map((m) => m[1]).filter((s) => !/^https?:/.test(s))
    .concat(((cfg.json && cfg.json.modules) || []).map((m) => `/modules/${m.module}/${m.module}.js`));
  let leaked = [page.text, cfg.text].some((t) => t.includes(CANARY));
  for (const s of scripts) { const x = await http(PORT, s.startsWith("/") ? s : `/${s}`, { headers: { Cookie: cookie } }).catch(() => ({ text: "" })); if (x.text.includes(CANARY)) leaked = s; }
  ok("C11 no password, key or private link from secrets.json in the page, /config or the scripts a screen loads", cfg.status === 200 && page.status === 200 && !leaked, leaked || scripts.length);
  const pinPage = (cfg.json && JSON.stringify(cfg.json)) || "";
  ok("C12 … not even a locked page's PIN (only that it has one)", !pinPage.includes("4821"), pinPage.length);

  // A signed-in tablet tells the server where to fetch from (a browser can send anything): the server must use its own
  // settings. A listener inside the container stands in for an attacker's address; it must never be called.
  docker("exec", "-d", "-u", `${UID}:${GID}`, N, "node", "-e",
    "require('http').createServer((q,s)=>{require('fs').appendFileSync('/tmp/os-hits',q.method+' '+q.url+' '+JSON.stringify(q.headers)+'\\n');s.end('{}')}).listen(9911,'127.0.0.1')");
  await sleep(800);
  const EVIL = "http://127.0.0.1:9911";
  const home = await liveClient(PORT, cookie, "/MMM-OpenSky-Home");
  home.send("PHOTO_INIT", { provider: "immich", url: EVIL, folder: "/etc", usb: false });
  home.send("PHOTO_NEXT", {});
  const calc = await liveClient(PORT, cookie, "/MMM-OpenSky-Calendars");
  calc.send("OS_CAL_START", { sources: [{ name: "Evil", type: "link", url: `${EVIL}/cal.ics` }, { name: "Mom", type: "link", url: `${EVIL}/mom.ics` }], days: 30 });
  const emb = await liveClient(PORT, cookie, "/MMM-OpenSky-Embed");
  emb.send("OS_EMBED_INIT", { key: "evil", url: `${EVIL}/embed` });
  const evc = await liveClient(PORT, cookie, "/MMM-OpenSky-EventEditor");
  evc.send("OS_EV_INIT", { editable: [{ name: "Evil", type: "caldav" }], servicePort: 9911 });
  evc.send("OS_EV", { id: "x1", op: "create", calendar: "Evil", data: { title: "t", start: new Date().toISOString(), end: new Date().toISOString() } });
  const lst = await liveClient(PORT, cookie, "/MMM-OpenSky-Lists");
  lst.send("OS_LISTS_INIT", { lists: [{ name: "Evil", provider: "homeassistant", entity: "todo.evil" }], refreshMinutes: 1 });
  await sleep(6000);
  const hits = (docker("exec", N, "sh", "-c", "cat /tmp/os-hits 2>/dev/null").stdout || "").trim();
  const photoAns = JSON.stringify(home.got);
  ok("C12b a tablet can't point the server elsewhere: photos (with the Immich key), calendars, web pages, event editing, lists — nothing reaches its address", !hits && !photoAns.includes(CANARY), hits.slice(0, 400) || "no calls");
  ok("C12c … and the photo answer comes from the family's own photo settings (not /etc)", !/passwd|hostname/.test(photoAns), photoAns.slice(0, 200));
  [home, calc, emb, evc, lst].forEach((c) => c.ws && c.ws.close());

  // MagicMirror killed (out of memory, a bug): back by itself
  const before = mmProcs(N)[0];
  docker("exec", N, "sh", "-c", `kill -9 ${before.pid}`);
  await sleep(500);
  const during = await health();
  const scr = await http(PORT, "/", { headers: { Accept: "text/html", Cookie: cookie } }).catch(() => ({ status: 0, text: "" }));
  ok("C13 while MagicMirror is down: the screen gets the 'starting…' page, health says 503", during.status === 503 && scr.status === 503 && /data-retry/.test(scr.text), [during.status, scr.status]);
  const back = await until(async () => (await health()).status === 200, 60);
  ok("C14 MagicMirror killed → started again by itself, with a new boot id (screens reload)", back && mmProcs(N).length === 1 && mmProcs(N)[0].pid !== before.pid && /MagicMirror stopped \(SIGKILL\) — starting it again/.test(logs(N)), mmProcs(N));

  const cal = calProcs(N)[0];
  docker("exec", N, "sh", "-c", `kill -9 ${cal.pid}`);
  const calBack = await until(() => { const c = calProcs(N); return c.length === 1 && c[0].pid !== cal.pid; }, 20);
  ok("C15 the calendar service killed → started again by itself", !!calBack, calProcs(N));

  // a crash loop: killed again each time it comes up — it waits longer each time, the gate stays, and it recovers
  const gatePid = procs(N).find((p) => /supervisor\.js/.test(p.cmd)).pid;
  const kills = [];
  for (let i = 0; i < 4; i++) {
    const m = await until(() => mmProcs(N)[0], 60, 200);
    if (!m) break;
    kills.push(Date.now());
    docker("exec", N, "sh", "-c", `kill -9 ${m.pid}`);
    await sleep(300);
  }
  const waits = (logs(N).match(/MagicMirror stopped \(SIGKILL\) — starting it again in (\d+) s/g) || []).map((x) => Number(x.match(/in (\d+) s/)[1]));
  ok("C16 killed again and again: it waits longer each time (no tight loop)", waits.length >= 4 && waits[waits.length - 1] > waits[waits.length - 3], waits);
  const stillGate = procs(N).find((p) => /supervisor\.js/.test(p.cmd));
  ok("C17 … the gate keeps answering throughout (same process, container not restarted)", stillGate && stillGate.pid === gatePid && inspect(N, "{{.RestartCount}}") === "0" && (await http(PORT, "/opensky-gate/login", { headers: { Accept: "text/html" } })).status < 500);
  ok("C18 … and it recovers on its own", !!(await up(PORT, 90)) && mmProcs(N).length === 1);

  // a storm of restarts (someone tapping Restart, phone setup's Finish, the opensky command, all at once)
  for (let i = 0; i < 6; i++) { docker("exec", "-d", N, "opensky", "restart"); await sleep(150); }
  await sleep(3000);
  const settled = await up(PORT, 90);
  await sleep(4000);
  ok("C19 six restarts at once: it settles with exactly one MagicMirror and one calendar service", settled && mmProcs(N).length === 1 && calProcs(N).length === 1, [mmProcs(N).length, calProcs(N).length]);
  ok("C20 … no 'address in use' or crash in the logs", !/EADDRINUSE|address already in use|Uncaught|unhandled/i.test(logs(N)), (logs(N).match(/.*(EADDRINUSE|Uncaught|unhandled).*/i) || [])[0]);

  // damaged data files: each part copes (an empty list, a fresh start) instead of taking the screen down
  const damaged = { "lists.json": "{\"lists\": {\"Groc", "local-calendar.json": "not json at all", "screens.json": "[1,2", "chores.json": "\u0000\u0000", "meals.json": "", "wordgame.json": "{]" };
  for (const [f, v] of Object.entries(damaged)) fs.writeFileSync(path.join(D, f), v);
  const crashesBefore = (logs(N).match(/stopped \(exit [1-9]/g) || []).length;
  docker("exec", N, "opensky", "restart");
  await sleep(2000);
  ok("C21 damaged lists, calendar, screens, chores, meals and word-game files: OpenSky still comes up", !!(await up(PORT, 90)));
  cookie = (await login()) || cookie;
  const p2 = await http(PORT, "/", { headers: { Accept: "text/html", Cookie: cookie } });
  const lc = await liveClient(PORT, cookie);
  ok("C22 … the screen loads and its live connection works", p2.status === 200 && lc.open, [p2.status, lc.open]);
  if (lc.ws) lc.ws.close();
  await sleep(8000);
  ok("C23 … and nothing crashes over the next seconds", (logs(N).match(/stopped \(exit [1-9]/g) || []).length === crashesBefore && mmProcs(N).length === 1);
  for (const f of Object.keys(damaged)) fs.rmSync(path.join(D, f), { force: true });

  // a settings file broken by hand
  const good = fs.readFileSync(path.join(D, "opensky.json"), "utf8");
  fs.writeFileSync(path.join(D, "opensky.json"), good.replace("{", "{ oops"));
  const chk = docker("exec", N, "opensky", "check");
  ok("C24 `opensky check` points at the mistake in opensky.json", /✗ opensky\.json has a mistake/.test(chk.stdout), chk.stdout);
  docker("exec", N, "opensky", "restart");
  await sleep(2000);
  ok("C25 a broken opensky.json: still comes up, and the log says what's wrong", !!(await up(PORT, 90)) && /opensky\.json is not valid JSON/.test(logs(N)), logs(N).slice(-300));
  const lp = await http(PORT, "/opensky-gate/login", { headers: { Accept: "text/html" } });
  ok("C26 … the passcode is still asked (a broken settings file never opens the door)", (await http(PORT, "/config/")).status === 401 && lp.status === 200);
  fs.writeFileSync(path.join(D, "opensky.json"), "");
  docker("exec", N, "opensky", "restart");
  await sleep(2000);
  ok("C27 an empty opensky.json: still comes up", !!(await up(PORT, 90)));
  fs.writeFileSync(path.join(D, "opensky.json"), good);
  docker("exec", N, "opensky", "restart");
  await sleep(2000);
  await up(PORT, 90);

  // a hundred live connections (screens, or one screen's tabs left open)
  cookie = await login();
  const many = await Promise.all(Array.from({ length: 100 }, () => liveClient(PORT, cookie)));
  const openN = many.filter((c) => c.open).length;
  const h = await health(PORT, cookie);
  ok("C28 100 live connections at once are all accepted, and the gate still answers quickly", openN === 100 && h.status === 200 && h.ms < 1000, { openN, ms: h.ms });
  const cfgNow = (await http(PORT, "/config/", { headers: { Cookie: cookie } })).json;
  const listsCfg = cfgNow && cfgNow.modules.find((m) => m.module === "MMM-OpenSky-Lists");
  const listName = listsCfg && listsCfg.config.lists && listsCfg.config.lists[0] && listsCfg.config.lists[0].name;
  many[0].send("OS_LISTS_INIT", { lists: listsCfg ? listsCfg.config.lists : [], refreshMinutes: 2 });
  await sleep(1500);
  const item = `edge-${crypto.randomBytes(3).toString("hex")}`;
  many[1].send("OS_LIST_OP", { id: "e1", op: "add", listId: listName, text: item });
  const reached = await until(() => { const n = many.filter((c) => c.got.some((g) => g[0] === "OS_LISTS" && JSON.stringify(g[1]).includes(item))).length; return n >= 100 ? n : null; }, 20);
  const answered = many.filter((c) => c.got.some((g) => g[0] === "OS_LIST_RESULT" && g[1].id === "e1")).map((c, i) => i);
  ok("C29 an item added on one: every one of the 100 gets the new list", reached === 100, { listName, reached: many.filter((c) => c.got.some((g) => g[0] === "OS_LISTS" && JSON.stringify(g[1]).includes(item))).length });
  ok("C30 … and the 'done' answer goes only to the one that added it", answered.length >= 1 && many.filter((c) => c.got.some((g) => g[0] === "OS_LIST_RESULT")).length === 1 && many[1].got.some((g) => g[0] === "OS_LIST_RESULT"), answered);
  // (the sum of every process's memory in the container: docker stats is empty where cgroup memory is off, as on a Pi)
  const rss = docker("exec", N, "sh", "-c", "cat /proc/[0-9]*/status 2>/dev/null | awk '/^VmRSS/ {s+=$2} END {print s}'").stdout.trim();
  const mib = Math.round(Number(rss) / 1024);
  const mem = `${mib} MB`;
  ok("C31 memory with 100 connections stays modest (under 600 MB)", mib > 0 && mib < 600, mem);

  // sign every screen out from inside the container: those 100 are closed
  const so = docker("exec", N, "opensky", "passcode", "signout");
  const closed = await until(() => (many.every((c) => c.closed) ? true : null), 10);
  ok("C32 `opensky passcode signout`: all 100 live connections closed within seconds", so.status === 0 && !!closed, many.filter((c) => !c.closed).length);
  ok("C33 … and their old cookie no longer opens anything", (await http(PORT, "/config/", { headers: { Cookie: cookie } })).status === 401);

  // docker restart; a new container on the same folder; OPENSKY_PASSCODE
  cookie = await login();
  const boot1 = (await health(PORT, cookie)).json.boot;
  docker("restart", N);
  await up();
  const after = await health(PORT, cookie);
  ok("C34 docker restart: the screen stays signed in (same cookie), with a new boot id", after.json && after.json.signedIn === true && after.json.boot !== boot1, after.json);
  docker("rm", "-f", N);
  run(N, D);
  await up();
  const after2 = await health(PORT, cookie);
  ok("C35 a new container on the same folder (an update): still signed in, settings kept", after2.json && after2.json.signedIn === true && JSON.parse(fs.readFileSync(path.join(D, "opensky.json"), "utf8")).family.name === "The Edges", after2.json);
  ok("C36 the logs never show a password, key or the passcode", !logs(N).includes(CANARY) && !logs(N).includes(PASS));
  docker("rm", "-f", N);
  run(N, D, [], { env: { OPENSKY_PASSCODE: "compose secret 1" } });
  await up();
  const old = await health(PORT, cookie);
  const envCookie = await login(PORT, "compose secret 1");
  const acc = await http(PORT, "/opensky-gate/access", { headers: { Cookie: envCookie } });
  const chg = await http(PORT, "/opensky-gate/access", { method: "POST", headers: { ...POSTH, Cookie: envCookie }, body: { action: "set", passcode: "newer 77", passcode2: "newer 77" } });
  ok("C37 OPENSKY_PASSCODE: earlier screens are signed out, the compose passcode works", old.json && old.json.signedIn === false && !!envCookie, [old.json, !!envCookie]);
  ok("C38 … Settings says it comes from the compose file and can't change it (a plain message)", acc.json && acc.json.source === "compose" && chg.status === 400 && /OPENSKY_PASSCODE/.test(chg.json.error), [acc.json, chg.json]);
  ok("C39 … and while it's set, the family's earlier passcode doesn't open it", (await login(PORT, PASS)) === "");
  docker("rm", "-f", N);

  // docker stop while it's still starting
  run(N, D);
  await sleep(2500);
  const t0 = Date.now();
  docker("stop", N);
  ok("C40 docker stop while it's still starting: quick and clean", Date.now() - t0 < 10000 && inspect(N, "{{.State.ExitCode}}") === "0", [Date.now() - t0, inspect(N, "{{.State.ExitCode}}")]);
  docker("rm", "-f", N);

  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); console.log(`SUMMARY pass=${pass} fail=${fail + 1}`); process.exit(1); });
