// Unit test for the Docker gate (docker/gate.js + lib/access.js): passcode, welcome, proxying, WebSocket, phone setup.
// No Docker needed: the gate runs here in front of a stand-in MagicMirror and a stand-in phone setup server.
// Run: node tools/test-docker-gate.js
"use strict";
const http = require("http");
const net = require("net");
const fs = require("fs");
const os = require("os");
const path = require("path");

let pass = 0, fail = 0;
const ok = (k, v, info = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${typeof info === "string" ? info : JSON.stringify(info)}`); };

const DATA = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-gate-"));
const SETTINGS = path.join(DATA, "opensky.json");
delete process.env.OPENSKY_PASSCODE;
// the town lookup goes to a stand-in too (no internet in tests)
const freePort = () => new Promise((r) => { const s = net.createServer().listen(0, "127.0.0.1", () => { const p = s.address().port; s.close(() => r(p)); }); });

function request(port, { method = "GET", path: p = "/", headers = {}, body } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers }, (res) => {
      const chunks = []; res.on("data", (c) => chunks.push(c));
      res.on("end", () => { const text = Buffer.concat(chunks).toString(); let json = null; try { json = JSON.parse(text); } catch (e) { /* html */ } resolve({ status: res.statusCode, headers: res.headers, text, json }); });
    });
    r.on("error", reject);
    if (body !== undefined) r.end(typeof body === "string" ? body : JSON.stringify(body)); else r.end();
  });
}
const NAV = { Accept: "text/html", "Sec-Fetch-Mode": "navigate" };
const POSTH = { "Content-Type": "application/json", "X-OpenSky": "1" };
const cookieOf = (res) => { const c = [].concat(res.headers["set-cookie"] || [])[0] || ""; return c.split(";")[0]; };

function upgrade(port, cookie, origin) {
  return new Promise((resolve) => {
    const s = net.connect(port, "127.0.0.1", () => {
      s.write(`GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n${cookie ? `Cookie: ${cookie}\r\n` : ""}${origin ? `Origin: ${origin}\r\n` : ""}\r\n`);
    });
    let got = "";
    s.on("data", (d) => { got += d.toString(); if (/\r\n\r\n/.test(got)) { if (/^HTTP\/1.1 101/.test(got)) s.write("ping"); else { s.destroy(); resolve(got.split("\r\n")[0]); } } if (got.includes("pong:ping")) { s.destroy(); resolve("echo"); } });
    s.on("error", () => resolve("error"));
    setTimeout(() => { s.destroy(); resolve(got.split("\r\n")[0] || "timeout"); }, 3000);
  });
}

(async () => {
  const [gatePort, mmPort, setupPort, geoPort] = await Promise.all([freePort(), freePort(), freePort(), freePort()]);
  // stand-in geocoder
  const geo = http.createServer((q, s) => { s.writeHead(200, { "Content-Type": "application/json" }); s.end(JSON.stringify({ results: [{ name: "Boston", admin1: "Massachusetts", country: "United States", country_code: "US", latitude: 42.35843, longitude: -71.05977, timezone: "America/New_York" }] })); }).listen(geoPort, "127.0.0.1");
  process.env.OPENSKY_GEOCODE_URL = `http://127.0.0.1:${geoPort}/search`;
  // stand-in MagicMirror: echoes what it got; a WebSocket upgrade answers 101 and echoes "pong:<data>"
  let lastMM = null;
  let mmPage = false;
  const mm = http.createServer((q, s) => {
    if (q.headers["x-forwarded-for"]) lastMM = { url: q.url, headers: q.headers };   // (not the gate's own "are you up?" checks)
    s.writeHead(200, { "Content-Type": "text/html" });
    s.end(mmPage ? '<!doctype html><html><head><title>MagicMirror²</title><link rel="icon" href="favicon.svg" /></head><body>MM</body></html>' : "<html>MM</html>");
  });
  mm.on("upgrade", (q, sock) => { sock.write("HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n\r\n"); sock.on("data", (d) => sock.write(`pong:${d}`)); });
  let lastSetup = null;
  const setup = http.createServer((q, s) => { lastSetup = { url: q.url, host: q.headers.host }; s.writeHead(200, { "Content-Type": "application/json" }); s.end('{"setup":true}'); });

  const restarts = [];
  const gate = require("../docker/gate.js").create({ data: DATA, port: gatePort, mmPort, setupPort, settingsFile: SETTINGS, restart: (why) => restarts.push(why) });
  await new Promise((r) => gate.listen(r));
  const G = (o) => request(gatePort, o);

  /* ---------- MagicMirror down, nothing chosen yet ---------- */
  let r = await G({ path: "/opensky-gate/health" });
  ok("1 health is 503 while MagicMirror isn't up", r.status === 503, r.status);
  r = await G({ headers: NAV });
  ok("2 first visit → the welcome page", r.status === 303 && r.headers.location === "/opensky-gate/welcome", [r.status, r.headers.location]);
  r = await G({ path: "/config" });
  ok("3 not set up: MagicMirror's files are refused (401, not passed on)", r.status === 401, r.status);
  r = await G({ path: "/opensky-gate/welcome", headers: NAV });
  ok("4 welcome page: family, town, passcode; strict CSP; no-store", r.status === 200 && /id="family"/.test(r.text) && /id="town"/.test(r.text) && /id="passcode2"/.test(r.text) &&
    /default-src 'self'/.test(r.headers["content-security-policy"]) && /no-store/.test(r.headers["cache-control"]) && !/<script>/.test(r.text) && !/ style=/.test(r.text));
  r = await G({ method: "POST", path: "/opensky-gate/welcome", headers: { "Content-Type": "application/json" }, body: { passcode: "1234", passcode2: "1234" } });
  ok("5 welcome POST without our header (another site's form) → 403", r.status === 403, r.status);
  r = await G({ method: "POST", path: "/opensky-gate/welcome", headers: POSTH, body: { passcode: "1234", passcode2: "1243" } });
  ok("6 passcodes that differ → plain error", r.status === 400 && /aren't the same/.test(r.json.error), r.json);
  r = await G({ method: "POST", path: "/opensky-gate/welcome", headers: POSTH, body: { passcode: "12", passcode2: "12" } });
  ok("7 too short → plain error", r.status === 400 && /at least 4/.test(r.json.error), r.json);
  r = await G({ path: "/opensky-gate/place?q=Boston" });
  const place = r.json && r.json.places && r.json.places[0];
  ok("8 town lookup (before setup only)", place && place.label === "Boston, Massachusetts, United States" && place.timezone === "America/New_York", r.json);
  r = await G({ method: "POST", path: "/opensky-gate/welcome", headers: POSTH, body: { family: "  The   Testers ", place, passcode: "fig-tree 7", passcode2: "fig-tree 7" } });
  const c1 = cookieOf(r);
  ok("9 welcome OK: signed-in cookie (HttpOnly, SameSite=Lax, long-lived) + a restart for the new settings", r.status === 200 && r.json.restarting === true && /^opensky_screen=[\w-]+\.\d+\.[\w-]{32}$/.test(c1) &&
    /HttpOnly/.test(r.headers["set-cookie"]) && /SameSite=Lax/.test(r.headers["set-cookie"]) && /Max-Age=34560000/.test(r.headers["set-cookie"]), [r.status, r.headers["set-cookie"]]);
  await new Promise((x) => setTimeout(x, 300));
  ok("10 restart asked once", restarts.length === 1, restarts);
  const S = JSON.parse(fs.readFileSync(SETTINGS, "utf8"));
  ok("11 settings from the welcome: family, town, units, clock, holidays, time zone", S.family.name === "The Testers" && S.location.name === "Boston, MA" && S.locale.units === "imperial" &&
    S.locale.timeFormat === 12 && S.calendar.holidays === "US" && S.locale.timezone === "America/New_York", [S.family, S.location, S.locale]);
  const A = fs.readFileSync(path.join(DATA, "access.json"), "utf8");
  ok("12 access.json is private (600) and never holds the passcode itself", (fs.statSync(path.join(DATA, "access.json")).mode & 0o777) === 0o600 && !A.includes("fig-tree") && /"passcode": "s1\$/.test(A));
  r = await G({ method: "POST", path: "/opensky-gate/welcome", headers: POSTH, body: { open: true } });
  ok("13 welcome can't run twice (409)", r.status === 409, r.status);
  ok("13b the welcome took MagicMirror down for its restart (no screen loads the old one)", gate.state().state === "down");
  r = await G({ path: "/opensky-gate/place?q=Boston" });
  ok("14 town lookup closed after setup", r.status === 403, r.status);

  /* ---------- passcode ---------- */
  await new Promise((x) => mm.listen(mmPort, "127.0.0.1", x));
  r = await G({ path: "/opensky-gate/health" });
  ok("14b MagicMirror answering but not started by the supervisor: still not up", r.status === 503, r.status);
  gate.mmStarting();
  r = await G({ headers: NAV, path: "/?page=2" });
  ok("15 no cookie → passcode page, remembering where it was going", r.status === 303 && r.headers.location === "/opensky-gate/login?next=%2F%3Fpage%3D2", r.headers.location);
  r = await G({ path: "/opensky-gate/login?next=%2F%3Fpage%3D2", headers: NAV });
  ok("16 passcode page shows the family name and carries next", r.status === 200 && /The Testers/.test(r.text) && /data-next="\/\?page=2"/.test(r.text));
  r = await G({ path: "/opensky-gate/login?next=//evil.example/x", headers: NAV });
  ok("17 next can't send anyone to another site", /data-next="\/"/.test(r.text));
  r = await G({ method: "POST", path: "/opensky-gate/login", headers: POSTH, body: { passcode: "wrong" } });
  ok("18 wrong passcode → 401, no cookie", r.status === 401 && !r.headers["set-cookie"] && /not the family passcode/.test(r.json.error), r.status);
  for (let i = 0; i < 4; i++) await G({ method: "POST", path: "/opensky-gate/login", headers: POSTH, body: { passcode: "wrong" + i } });
  r = await G({ method: "POST", path: "/opensky-gate/login", headers: POSTH, body: { passcode: "fig-tree 7" } });
  ok("19 after 5 wrong tries even the right one waits (429 + seconds)", r.status === 429 && r.json.wait > 0, r.json);
  const { Tries } = require("../docker/gate.js");
  const t = new Tries(); for (let i = 0; i < 5; i++) t.fail("a"); const w1 = t.wait("a"); t.fail("a"); const w2 = t.wait("a");
  ok("20 the wait grows with more wrong tries; another device isn't slowed", w1 >= 29 && w2 > w1 && t.wait("b") === 0, [w1, w2]);
  r = await G({ headers: { ...NAV, Cookie: c1 } });
  ok("21 the cookie opens the screen (MagicMirror answers through the gate), and is renewed", r.status === 200 && r.text.includes("MM") && /opensky_screen=/.test(r.headers["set-cookie"] || ""), r.status);
  mmPage = true;
  r = await G({ headers: { ...NAV, Cookie: c1 } });
  const boot = (r.text.match(/data-boot="([\w]+)"/) || [])[1];
  ok("21b the screen's page gets viewport, manifest, icon, the family's title and the watchdog (with the boot id)", /<head>\s*<meta name="viewport"[^>]*viewport-fit=cover/.test(r.text) &&
    /rel="manifest"/.test(r.text) && /apple-touch-icon/.test(r.text) && /<title>The Testers<\/title>/.test(r.text) && boot && /src="\/opensky-gate\/watchdog.js"/.test(r.text) &&
    Number(r.headers["content-length"]) === Buffer.byteLength(r.text) && lastMM.headers["accept-encoding"] === "identity", r.text.slice(0, 400));
  mmPage = false;
  r = await G({ path: "/opensky-gate/health", headers: { Cookie: c1 } });
  ok("21c health tells the boot id and whether this screen is signed in", r.status === 200 && r.json.boot === boot && r.json.signedIn === true, r.json);
  r = await G({ path: "/cors?url=http://169.254.169.254/", headers: { Cookie: c1 } });
  ok("21d MagicMirror's fetch-anything address is closed", r.status === 403 && lastMM.url !== "/cors?url=http://169.254.169.254/", r.status);
  ok("22 MagicMirror is told who asked (X-Forwarded-*)", lastMM && lastMM.headers["x-forwarded-for"] && lastMM.headers["x-forwarded-proto"] === "http", lastMM && lastMM.headers);
  r = await G({ path: "/config", headers: { Cookie: c1 } });
  ok("23 files and /config pass with the cookie", r.status === 200 && lastMM.url === "/config");
  const forged = c1.replace(/\.[\w-]{32}$/, ".AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA");
  r = await G({ path: "/config", headers: { Cookie: forged } });
  ok("24 a forged cookie is refused", r.status === 401, r.status);
  ok("25 the live connection (WebSocket) needs the cookie", (await upgrade(gatePort, "")) === "HTTP/1.1 401 Unauthorized", "no cookie");
  ok("26 … and works with it (both ways)", (await upgrade(gatePort, c1)) === "echo");
  r = await G({ path: "/opensky-gate/screen", headers: { Cookie: c1 } });
  ok("27 a screen learns its own id", r.status === 200 && r.json.id === c1.split("=")[1].split(".")[0] && r.json.open === false, r.json);

  /* ---------- phone setup through the gate ---------- */
  r = await G({ path: "/setup/api/state" });
  ok("28 /setup/ while setup is closed: plain 503", r.status === 503 && /isn't open/.test(r.json.error), r.status);
  r = await G({ path: "/setup/", headers: NAV });
  ok("29 … and a page that says what to do", r.status === 503 && /Settings/.test(r.text));
  await new Promise((x) => setup.listen(setupPort, "127.0.0.1", x));
  r = await G({ path: "/setup/api/state?x=1", headers: { Host: "nas.local:8080" } });
  ok("30 /setup/… reaches phone setup without the passcode (it has its own pairing), path without /setup", r.status === 200 && lastSetup.url === "/api/state?x=1" && lastSetup.host === "nas.local:8080", lastSetup);
  r = await G({ path: "/setup" });
  ok("31 /setup → /setup/", r.status === 303 && r.headers.location === "/setup/");

  /* ---------- sign every screen out ---------- */
  const { Access } = require("../lib/access.js");
  new Access(DATA).signOutAll();
  r = await G({ path: "/config", headers: { Cookie: c1 } });
  ok("32 'sign out every screen' ends old cookies", r.status === 401, r.status);
  const login = await G({ method: "POST", path: "/opensky-gate/login", headers: { ...POSTH, "X-Forwarded-For": "1.2.3.4" }, body: { passcode: "fig-tree 7" } }).catch(() => null);
  // (still waiting from test 19: the same address) — sign in through a fresh Access check instead
  const acc = new Access(DATA);
  ok("33 the passcode still matches after sign-out; a wrong one doesn't", acc.check("fig-tree 7") && !acc.check("fig-tree 8") && !acc.check(""), login && login.status);

  /* ---------- MagicMirror restarting ---------- */
  const c2 = `opensky_screen=${acc.cookieFor(null).value}`;
  mm.close(); mm.closeAllConnections();   // (stops listening at once; upgraded sockets don't hold it)
  r = await G({ headers: { ...NAV, Cookie: c2 } });
  ok("34 MagicMirror down: a 'starting…' page that retries by itself", r.status === 503 && /data-retry/.test(r.text) && r.headers["retry-after"] === "3", r.status);
  r = await G({ path: "/opensky-gate/health" });
  ok("35 health follows MagicMirror", r.status === 503);

  gate.mmStopped();
  r = await G({ headers: { ...NAV, Cookie: c2 } });
  ok("35b while the supervisor restarts it, screens get 'starting…' (never half a page)", r.status === 503 && /data-retry/.test(r.text));
  ok("35c … and the live connection waits", (await upgrade(gatePort, c2)) === "HTTP/1.1 503 Service Unavailable");

  /* ---------- open (no passcode) ---------- */
  acc.choose(null);
  await new Promise((x) => mm.listen(mmPort, "127.0.0.1", x));
  gate.mmStarting();
  r = await G({ path: "/opensky-gate/health" });
  ok("35d back up: a new boot id (the screens' watchdog reloads)", r.status === 200 && r.json.boot && r.json.boot !== boot, [r.json, boot]);
  r = await G({ headers: NAV });
  ok("36 open: no passcode page, the screen comes with an id cookie (no redirect)", r.status === 200 && /opensky_screen=/.test(r.headers["set-cookie"] || ""), [r.status, r.headers.location]);
  r = await G({ path: "/config" });
  ok("37 open: files pass without a cookie", r.status === 200);
  ok("38 open: the live connection works without a cookie", (await upgrade(gatePort, "")) === "echo");
  ok("38b … but never from another site's page (cross-site WebSocket hijacking)", (await upgrade(gatePort, "", "http://evil.example")) === "HTTP/1.1 403 Forbidden");
  r = await G({ path: "/socket.io/?EIO=4&transport=polling", headers: { Origin: "http://evil.example" } });
  ok("38c … nor its fallback (long polling)", r.status === 403, r.status);
  r = await G({ path: "/socket.io/?EIO=4&transport=polling", headers: { Origin: `http://127.0.0.1:${gatePort}`, Host: `127.0.0.1:${gatePort}` } });
  ok("38d OpenSky's own page may", r.status === 200, r.status);
  r = await G({ path: "/opensky-gate/login", headers: NAV });
  ok("39 open: the passcode page just goes on", r.status === 303);

  /* ---------- the passcode from the compose file ---------- */
  process.env.OPENSKY_PASSCODE = "from-compose";
  const env = new Access(DATA);
  let threw = ""; try { env.choose("other1"); } catch (e) { threw = e.message; }
  ok("40 OPENSKY_PASSCODE wins and can't be changed from a screen", env.needsPasscode() && env.check("from-compose") && !env.check("fig-tree 7") && /OPENSKY_PASSCODE/.test(threw), threw);
  process.env.OPENSKY_PASSCODE = "off";
  ok("41 OPENSKY_PASSCODE=off → open", !new Access(DATA).needsPasscode());
  process.env.OPENSKY_PASSCODE = "from-compose-2";
  const env2 = new Access(DATA);
  ok("42 a new OPENSKY_PASSCODE signs every screen out", env2.gen !== env.gen && !env2.read(env.cookieFor(null).value).valid);
  delete process.env.OPENSKY_PASSCODE;

  /* ---------- pages and files ---------- */
  r = await G({ path: "/opensky-gate/manifest.webmanifest" });
  ok("43 web-app manifest: full screen, icons, the family's name", r.status === 200 && r.json.display === "fullscreen" && r.json.icons.length === 2 && /The Testers/.test(r.json.name), r.json && r.json.name);
  r = await G({ path: "/opensky-gate/icon-192.png" });
  ok("44 icons are served (cached a day)", r.status === 200 && r.headers["content-type"] === "image/png" && /max-age=86400/.test(r.headers["cache-control"]));
  fs.writeFileSync(SETTINGS, JSON.stringify({ ...S, locale: { ...S.locale, language: "de" } }));
  acc.choose("fig-tree 7");
  r = await G({ path: "/opensky-gate/login", headers: NAV });
  ok("45 the pages speak the family's language", /Familien-Code/.test(r.text) && /lang="de"/.test(r.text));

  for (const sv of [gate.server, mm, setup, geo]) { sv.close(); sv.closeAllConnections(); }
  fs.rmSync(DATA, { recursive: true, force: true });
  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
