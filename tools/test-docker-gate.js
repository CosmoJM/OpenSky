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

function request(port, { method = "GET", path: p = "/", headers = {}, body, from } = {}) {
  return new Promise((resolve, reject) => {
    const r = http.request({ host: "127.0.0.1", port, method, path: p, headers, ...(from ? { localAddress: from } : {}) }, (res) => {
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

  /* ---------- edge cases: odd and hostile requests ---------- */
  // (each from its own loopback address: 127.0.0.1 is still waiting after test 19)
  const E = (o, from) => request(gatePort, { ...o, from });
  const L = (passcode, from, extra = {}) => E({ method: "POST", path: "/opensky-gate/login", headers: { ...POSTH, ...extra }, body: { passcode } }, from);
  r = await L("fig-tree 7", "127.0.0.2");
  const c3 = cookieOf(r);
  ok("E1 the right passcode from another device signs in", r.status === 200 && /^opensky_screen=/.test(c3), r.status);
  // a flood of guesses at once: the gate keeps answering everyone else
  const t0 = Date.now();
  const flood = Promise.all(Array.from({ length: 60 }, (_, i) => L(`guess-${i}`, "127.0.0.3").catch(() => ({ status: 0 }))));
  await new Promise((x) => setTimeout(x, 30));
  const h0 = Date.now(); r = await E({ path: "/opensky-gate/health", headers: { Cookie: c3 } }, "127.0.0.4"); const hMs = Date.now() - h0;
  const fl = await flood;
  const by = fl.reduce((m, x) => ((m[x.status] = (m[x.status] || 0) + 1), m), {});
  ok("E2 60 guesses at once: only one checked at a time for that device, the rest wait (429)", (by[401] || 0) <= 2 && by[429] >= 58, by);
  ok("E3 … and meanwhile other screens get answers quickly (under 300 ms)", r.status === 200 && hMs < 300, `${hMs} ms`);
  ok("E3b … and the whole flood is turned away quickly (no queue of slow checks)", Date.now() - t0 < 3000, `${Date.now() - t0} ms`);
  r = await E({ method: "POST", path: "/opensky-gate/login", headers: POSTH, body: "x".repeat(100000) }, "127.0.0.5").catch((e) => ({ status: e.code }));
  ok("E4 a huge body → 400, the gate goes on", r.status === 400, r.status);
  r = await E({ method: "POST", path: "/opensky-gate/login", headers: POSTH, body: "{not json" }, "127.0.0.5");
  ok("E5 broken JSON → 400", r.status === 400, r.status);
  const odd = [];
  for (const v of [12345678, ["fig-tree 7"], { a: 1 }, null, true, ""]) odd.push((await L(v, "127.0.0.6")).status);
  r = await E({ method: "POST", path: "/opensky-gate/login", headers: POSTH, body: "null" }, "127.0.0.6");
  odd.push(r.status);
  ok("E6 a passcode that isn't text (number, list, object, null, empty, a body of null) → refused, never a crash", odd.every((x) => x === 401 || x === 429), odd);
  const t1 = Date.now(); r = await L("x".repeat(10000), "127.0.0.7");
  ok("E7 a 10,000-character passcode is refused without being checked", r.status === 401 && Date.now() - t1 < 500, [r.status, Date.now() - t1]);
  r = await E({ path: "/opensky-gate/health", headers: { Cookie: c3 } }, "127.0.0.4");
  ok("E8 the gate is still fine after all that", r.status === 200 && r.json.signedIn === true, r.json);

  // passcodes with accents, emoji, spaces
  const uni = new Access(DATA);
  uni.choose("café 1");
  ok("E9 an accented passcode matches however the keyboard writes 'é' (one character or e + accent)", uni.check("café 1") && uni.check("café 1") && !uni.check("cafe 1"));
  uni.choose("🍎🍊🍋🍉");
  ok("E10 emoji passcodes work (async check too)", uni.check("🍎🍊🍋🍉") && (await uni.checkAsync("🍎🍊🍋🍉")) && !(await uni.checkAsync("🍎🍊🍋🍋")));
  let probs = ["    ", "   1", "x".repeat(65)].map((x) => { try { uni.choose(x); return "accepted"; } catch (e) { return "refused"; } });
  ok("E11 only spaces, too short with spaces, or over 64 characters → refused", probs.every((x) => x === "refused"), probs);
  uni.choose("fig-tree 7");
  r = await L("fig-tree 7", "127.0.0.8");
  const c4 = cookieOf(r);

  // cookies
  const [cid, cgen, csig] = c4.split("=")[1].split(".");
  const cookieCases = {
    "an older generation": `opensky_screen=${cid}.${Number(cgen) - 1}.${csig}`,
    "another screen's id with this signature": `opensky_screen=${"Z".repeat(cid.length)}.${cgen}.${csig}`,
    "an id that's too long": `opensky_screen=${"a".repeat(40)}.${cgen}.${csig}`,
    "nothing after the =": "opensky_screen=",
    "junk": "opensky_screen=%00%0d%0a<script>",
    "a bad cookie followed by a good one (the first counts)": `opensky_screen=${cid}.${cgen}.${"B".repeat(32)}; ${c4}`
  };
  const cookieRes = {};
  for (const [k, v] of Object.entries(cookieCases)) cookieRes[k] = (await G({ path: "/config", headers: { Cookie: v } })).status;
  ok("E12 tampered cookies are refused (older generation, swapped id, long id, empty, junk, a bad one first)", Object.values(cookieRes).every((x) => x === 401), cookieRes);
  r = await G({ path: "/config", headers: { Cookie: `a=1; ${"x".repeat(3000)}=2; ${c4}; b=3` } });
  ok("E13 the cookie among many other (long) cookies still works", r.status === 200, r.status);
  r = await G({ path: "/config", headers: { Cookie: "x=" + "y".repeat(20000) } });
  ok("E14 an enormous header → refused by the server (431), the gate goes on", r.status === 431 && (await G({ path: "/opensky-gate/health" })).status === 200, r.status);

  // where the passcode page may send a browser afterwards
  const nexts = ["/\\evil.example", "/%5Cevil.example", "%2F%2Fevil.example", "https://evil.example/", "javascript:alert(1)", "/%09/evil.example", "/opensky-gate/login", "\t//evil.example"];
  const gotNext = [];
  for (const n of nexts) { r = await G({ path: `/opensky-gate/login?next=${encodeURIComponent(n)}`, headers: NAV }); gotNext.push((r.text.match(/data-next="([^"]*)"/) || [])[1]); }
  ok("E15 'next' never leads to another site or back to the gate (8 tricks)", gotNext.every((x) => x === "/" || (x && x.startsWith("/") && !x.startsWith("//") && !x.includes("\\") && !/^\/[\t]/.test(x))), gotNext);

  // sneaking past the passcode by the path
  const sneak = {};
  for (const p of ["/setup/../config", "/setup/%2e%2e/config", "/opensky-gate/../config", "/opensky-gate/%2e%2e/config", "//config", "/./config", "/CONFIG", "/config%00", "/cors%3Furl=x"]) {
    lastMM = null; r = await G({ path: p });
    sneak[p] = r.status + (lastMM ? " (reached MagicMirror!)" : "");
  }
  ok("E16 no path trick reaches MagicMirror without the passcode", Object.values(sneak).every((x) => !/reached/.test(x) && x !== "200"), sneak);
  r = await new Promise((resolve) => {
    const s = net.connect(gatePort, "127.0.0.1", () => s.write("GET http://evil.example/config HTTP/1.1\r\nHost: evil.example\r\n\r\n"));
    let got = ""; s.on("data", (d) => { got += d; }); s.on("end", () => resolve(got.split("\r\n")[0])); setTimeout(() => { s.destroy(); resolve(got.split("\r\n")[0]); }, 2000);
  });
  ok("E17 an absolute address in the request line (another site's name) doesn't skip the passcode", /401|421/.test(r), r);
  r = await new Promise((resolve) => {
    const s = net.connect(gatePort, "127.0.0.1", () => s.write("GET /%%%zz HTTP/1.1\r\nHost: x\r\nAccept: text/html\r\n\r\n"));
    let got = ""; s.on("data", (d) => { got += d; }); setTimeout(() => { s.destroy(); resolve(got.split("\r\n")[0]); }, 800);
  });
  ok("E18 a broken address gets an answer, not a crash", /^HTTP\/1.1 (303|400|401)/.test(r), r);
  ok("E18b WebSocket to the gate's own pages or phone setup → 404", (await new Promise((resolve) => {
    const s = net.connect(gatePort, "127.0.0.1", () => s.write(`GET /opensky-gate/health HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nCookie: ${c4}\r\n\r\n`));
    let got = ""; s.on("data", (d) => { got += d; }); setTimeout(() => { s.destroy(); resolve(got.split("\r\n")[0]); }, 800);
  })) === "HTTP/1.1 404 Not Found");
  r = await G({ method: "HEAD", path: "/", headers: { Cookie: c4 } });
  ok("E19 HEAD and OPTIONS don't upset it", r.status === 200 && [200, 204, 404, 405].includes((await G({ method: "OPTIONS", path: "/config", headers: { Cookie: c4 } })).status), r.status);

  // a family name that's really HTML
  const evil = `<img src=x onerror=alert(1)>"'</title><script>alert(2)</script>`;
  fs.writeFileSync(SETTINGS, JSON.stringify({ ...S, family: { name: evil } }));
  r = await G({ path: "/opensky-gate/login", headers: NAV }, "127.0.0.9");
  const loginHtml = r.text;
  mmPage = true; r = await G({ headers: { ...NAV, Cookie: c4 } }); mmPage = false;
  const man = await G({ path: "/opensky-gate/manifest.webmanifest" });
  ok("E20 a family name with HTML in it is shown as text everywhere (passcode page, the screen's title, the app name)", !loginHtml.includes("<img src=x") && !loginHtml.includes("<script>alert") &&
    !r.text.includes("<script>alert(2)") && /<title>&lt;img/.test(r.text) && man.json && man.json.name.includes(evil), [loginHtml.match(/<h1>.*<\/h1>/), (r.text.match(/<title>.*?<\/title>/) || [])[0]]);
  fs.writeFileSync(SETTINGS, "{ broken json");
  r = await G({ path: "/opensky-gate/login", headers: { ...NAV, "Accept-Language": "*;q=0.5, zz-ZZ, ,;;" } }, "127.0.0.9");
  ok("E21 an unreadable settings file and an odd language header: the passcode page still comes, in English", r.status === 200 && /lang="en"/.test(r.text) && /Family passcode/.test(r.text), r.status);
  fs.writeFileSync(SETTINGS, JSON.stringify(S));

  // live connections end when the screen is signed out
  function liveSocket(cookie) {
    return new Promise((resolve) => {
      const s = net.connect(gatePort, "127.0.0.1", () => s.write(`GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: x\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\nCookie: ${cookie}\r\n\r\n`));
      const st = { open: false, closedAt: 0, s };
      st.closed = new Promise((c) => s.on("close", () => { st.closedAt = Date.now(); c(); }));
      s.on("error", () => {});
      s.on("data", (d) => { if (/^HTTP\/1.1 101/.test(String(d))) { st.open = true; resolve(st); } });
      setTimeout(() => resolve(st), 2000);
    });
  }
  ok("E21b earlier live connections the clients closed are all gone from the gate (none half-open)", gate.liveCount() === 0, gate.liveCount());
  const c5 = cookieOf(await L("fig-tree 7", "127.0.0.10"));
  const keep = await liveSocket(c4), other = await liveSocket(c5);
  ok("E22 two screens' live connections are open", keep.open && other.open && gate.liveCount() === 2, gate.liveCount());
  // "sign out every other screen" from the screen of c4, through Settings (the gate's own address)
  const noCur = await G({ method: "POST", path: "/opensky-gate/access", headers: { ...POSTH, Cookie: c4 }, body: { action: "off" } });
  const badCur = await G({ method: "POST", path: "/opensky-gate/access", headers: { ...POSTH, Cookie: c4 }, body: { action: "set", passcode: "kid wins", passcode2: "kid wins", current: "guess 1" } });
  ok("E22b a signed-in screen can't turn the passcode off or change it without typing the current one", noCur.status === 401 && /current passcode/.test(noCur.json.error) && badCur.status === 401 && new Access(DATA).fresh().needsPasscode() && new Access(DATA).check("fig-tree 7"), [noCur.status, badCur.status]);
  r = await G({ method: "POST", path: "/opensky-gate/access", headers: { ...POSTH, Cookie: c4 }, body: { action: "signout", current: "fig-tree 7" } });
  const c4b = cookieOf(r);
  await Promise.race([other.closed, new Promise((x) => setTimeout(x, 1500))]);
  ok("E23 'sign out every other screen': their live connection ends at once (not when they next reconnect)", r.status === 200 && other.closedAt > 0, [r.status, other.closedAt]);
  const keep2 = await liveSocket(c4b);
  ok("E24 the screen that asked carries on with its new cookie", keep2.open, keep2.open);
  keep.s.destroy();
  // a change made outside the gate (opensky passcode in the container): within a few seconds
  const t2 = Date.now();
  new Access(DATA).signOutAll();
  await Promise.race([keep2.closed, new Promise((x) => setTimeout(x, 7000))]);
  ok("E25 a sign-out made outside the gate (the opensky command) also ends live connections, within 6 s", keep2.closedAt > 0 && keep2.closedAt - t2 < 6500, keep2.closedAt ? `${keep2.closedAt - t2} ms` : "still open");
  ok("E26 nothing left behind", gate.liveCount() === 0, gate.liveCount());

  // DNS rebinding: OpenSky only answers to names nobody outside the home can own (docker/gate.js hostAllowed)
  const { hostAllowed, Tries: T2 } = require("../docker/gate.js");
  const good = ["192.168.1.20:8080", "[fd00::5]:8080", "localhost:8080", "nas:8080", "nas.local", "pi.lan:8080", "x.tail1.ts.net", "a.home.arpa"];
  const bad = ["rebind.attacker.test", "evil.com:8080", "nas.local.evil.com", "", "a b"];
  ok("H1 the names OpenSky answers to: addresses, one-word and home names; not other sites' names", good.every(hostAllowed) && !bad.some(hostAllowed), [good.filter((h) => !hostAllowed(h)), bad.filter(hostAllowed)]);
  r = await G({ path: "/", headers: { ...NAV, Host: "rebind.attacker.test", Cookie: c4b } });
  ok("H2 a page asked for by another name is refused (421), even with a cookie", r.status === 421 && /OPENSKY_PUBLIC_URL/.test(r.text), r.status);
  const wsByName = await new Promise((resolve) => {
    const sk = net.connect(gatePort, "127.0.0.1", () => sk.write("GET /socket.io/?EIO=4&transport=websocket HTTP/1.1\r\nHost: rebind.attacker.test:8080\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\nSec-WebSocket-Version: 13\r\n\r\n"));
    let got = ""; sk.on("data", (d) => { got += d; if (/\r\n\r\n/.test(got)) { sk.destroy(); resolve(got.split("\r\n")[0]); } }); sk.on("error", () => resolve("error"));
    setTimeout(() => { sk.destroy(); resolve(got || "timeout"); }, 3000);
  });
  ok("H3 … and so is the live connection", /^HTTP\/1.1 421/.test(wsByName), wsByName);
  {
    const D3 = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-gate3-")), p3 = await freePort();
    const g3 = require("../docker/gate.js").create({ data: D3, port: p3, mmPort, setupPort, settingsFile: path.join(D3, "opensky.json"), restart: () => {} });
    await new Promise((x) => g3.listen(x));
    const w = await request(p3, { method: "POST", path: "/opensky-gate/welcome", headers: { ...POSTH, Host: "rebind.attacker.test" }, body: { family: "x", passcode: "1234", passcode2: "1234" } });
    ok("H4 before the welcome, a page from another site can't claim OpenSky by a name of its own", w.status === 421 && new Access(D3).fresh().needsChoice(), w.status);
    const w2 = await request(p3, { method: "POST", path: "/opensky-gate/welcome", headers: { ...POSTH, Host: "nas.local" }, body: { family: "x", passcode: "4321", passcode2: "4321" } });
    ok("H5 … by a home name it works", w2.status === 200, w2.status);
    // behind a reverse proxy every visitor comes from one address: one person's wrong tries don't lock out the others
    for (let i = 0; i < 6; i++) await request(p3, { method: "POST", path: "/opensky-gate/login", headers: { ...POSTH, Host: "nas.local", "X-Forwarded-For": "10.0.0.7" }, body: { passcode: "nope" + i } });
    const other = await request(p3, { method: "POST", path: "/opensky-gate/login", headers: { ...POSTH, Host: "nas.local", "X-Forwarded-For": "10.0.0.8" }, body: { passcode: "4321" } });
    const same = await request(p3, { method: "POST", path: "/opensky-gate/login", headers: { ...POSTH, Host: "nas.local", "X-Forwarded-For": "10.0.0.7" }, body: { passcode: "4321" } });
    ok("H6 behind a proxy: the device that guessed waits, another device signs in", other.status === 200 && same.status === 429, [other.status, same.status]);
    g3.server.close(); g3.server.closeAllConnections(); g3.close();
    fs.rmSync(D3, { recursive: true, force: true });
  }
  {
    const t3 = new T2();
    const realNow = Date.now;
    let fake = realNow();
    Date.now = () => fake;
    for (let i = 0; i < 200; i++) { t3.fail(`dev${i}`); fake += 61000 / 25; }   // 200 wrong tries in ~8 hours, from 200 "devices"
    const waitAll = t3.wait("new-device");
    Date.now = realNow;
    ok("H7 200 wrong tries a day from any number of devices: new sign-ins wait hours (4 digits would take weeks)", waitAll > 3600, waitAll);
  }
  const { parseCookies } = require("../lib/access.js");
  ok("H8 two cookies with one name: the first counts (as lib/screens.js reads it)", parseCookies("opensky_screen=first; opensky_screen=second").opensky_screen === "first");

  // a second, fresh OpenSky: five tablets send the welcome at the same moment
  const DATA2 = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-gate2-"));
  const SET2 = path.join(DATA2, "opensky.json");
  fs.writeFileSync(SET2, "{ \"family\": { \"name\": \"typo\" ");   // a hand-made file with a typo
  const restarts2 = [];
  const g2port = await freePort();
  const g2 = require("../docker/gate.js").create({ data: DATA2, port: g2port, mmPort, setupPort, settingsFile: SET2, restart: (why) => restarts2.push(why) });
  await new Promise((x) => g2.listen(x));
  const racers = await Promise.all(["one 111", "two 222", "three 333", "four 444", "five 555"].map((pc) =>
    request(g2port, { method: "POST", path: "/opensky-gate/welcome", headers: POSTH, body: { family: pc, passcode: pc, passcode2: pc, timezone: "../../etc/passwd" } }).then((x) => ({ pc, status: x.status }))));
  await new Promise((x) => setTimeout(x, 400));
  const winners = racers.filter((x) => x.status === 200);
  const A2 = new Access(DATA2);
  const S2 = JSON.parse(fs.readFileSync(SET2, "utf8"));
  ok("E27 five welcomes at once: exactly one wins, the others are told it's set up already (409)", winners.length === 1 && racers.filter((x) => x.status === 409).length === 4, racers);
  ok("E28 … the winner's passcode is the one kept, with its family name, and one restart", winners[0] && A2.check(winners[0].pc) && S2.family.name === winners[0].pc && restarts2.length === 1, [S2.family, restarts2]);
  ok("E29 the welcome's time zone must be a real zone name (../../etc/passwd ignored)", !S2.locale.timezone || !S2.locale.timezone.includes(".."), S2.locale);
  ok("E30 the settings file with a typo was kept beside the new one, not lost", fs.readdirSync(DATA2).some((f) => /^opensky\.json\.broken-/.test(f)), fs.readdirSync(DATA2));
  g2.server.close(); g2.server.closeAllConnections(); g2.close();
  fs.rmSync(DATA2, { recursive: true, force: true });

  for (const sv of [gate.server, mm, setup, geo]) { sv.close(); sv.closeAllConnections(); }
  gate.close();
  fs.rmSync(DATA, { recursive: true, force: true });
  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
