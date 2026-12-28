// OpenSky in Docker through real browsers, the hard cases: no password or key from secrets.json ever reaches a screen
// (every answer and every live message is checked), HTML hidden in list items and event titles stays text, 300-item
// lists and very long words, the Wi-Fi dropping, the server gone and back, a browser that refuses cookies, two tabs
// of one screen, a phone, and restarts one after another while a screen is open.
// Run by tools/docker/edge.sh. Needs: OPENSKY_IMAGE, PW_SERVER, OPENSKY_OUT, DOCKER_CMD, OPENSKY_TEST_IP.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const crypto = require("crypto");
const { spawnSync } = require("child_process");
const pw = require(path.join(__dirname, "..", "node_modules", "playwright-core"));

const IMAGE = process.env.OPENSKY_IMAGE || "opensky:test";
const DOCKER = (process.env.DOCKER_CMD || "sudo -n docker").split(" ");
const WS = process.env.PW_SERVER || "ws://127.0.0.1:3555/";
const OUT = process.env.OPENSKY_OUT || path.join(__dirname, "..", "out", "docker-edge");
const IP = process.env.OPENSKY_TEST_IP || "127.0.0.1";
const PORT = Number(process.env.OPENSKY_TEST_PORT) || 18381;
const BASE = `http://${IP}:${PORT}`;
const NAME = `opensky-edgeb-${process.pid}`;
const PASS = "harbor 3";
fs.mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const ok = (k, v, info) => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k}${info !== undefined ? (v ? `  (${typeof info === "string" ? info : JSON.stringify(info)})` : "  — " + JSON.stringify(info).slice(0, 500)) : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, secs = 30, every = 400) { const end = Date.now() + secs * 1000; for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } if (Date.now() > end) return null; await sleep(every); } }
const docker = (...args) => spawnSync(DOCKER[0], [...DOCKER.slice(1), ...args], { encoding: "utf8", timeout: 120000 });
const shot = (name, page) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});

const D = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-edgeb-"));
fs.chmodSync(D, 0o755);
process.on("exit", () => { docker("rm", "-f", NAME); docker("run", "--rm", "-v", `${D}:/d`, "--entrypoint", "sh", IMAGE, "-c", "rm -rf /d/* /d/.[!.]*"); fs.rmSync(D, { recursive: true, force: true }); });

/* ---------- the family's data: canaries, odd list items, odd events ---------- */
const CANARY = `canary${crypto.randomBytes(6).toString("hex")}`;
const c = (k) => `${CANARY}-${k}`;
fs.writeFileSync(path.join(D, "secrets.json"), JSON.stringify({
  weather: { openweathermap: { apiKey: c("owm") } }, photos: { immich: { apiKey: c("immich") } },
  embeds: { smarthome: { url: `http://10.9.9.9/${c("embedurl")}`, pin: "4821" } }, lists: { todoist: { token: c("todoist") } },
  google: { clientId: c("gid"), clientSecret: c("gsecret"), refreshToken: c("grefresh") },
  homeassistant: { url: `http://10.9.9.9:8123/${c("haurl")}`, token: c("hatoken") },
  calendar: { sources: { Mom: `https://calendar.example/${c("ical")}.ics` }, caldav: {} }
}, null, 2));
const XSS = `<img src=x onerror="window.__xss=(window.__xss||0)+1">`;
const LONG = "Supercalifragilistic".repeat(60);   // 1200 letters, no space to break at
const items = [
  { text: XSS }, { text: `<script>window.__xss=1</script>Milk` }, { text: LONG }, { text: "🍎🥦🧀 snacks for the trip" },
  { text: "حليب وخبز" }, { text: "Ｆｕｌｌ ｗｉｄｔｈ 全角テキスト" }, { text: "Zero​width​spaces" },
  ...Array.from({ length: 300 }, (_, i) => ({ text: `Item number ${i + 1}` }))
].map((x, i) => ({ id: `seed-${i}`, created: new Date().toISOString(), ...x }));
fs.writeFileSync(path.join(D, "lists.json"), JSON.stringify({ lists: { "To-Dos": items, Groceries: [] } }));
const today = new Date(); const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const at = (h) => { const d = new Date(today); d.setHours(h, 0, 0, 0); return d.toISOString(); };
fs.writeFileSync(path.join(D, "local-calendar.json"), JSON.stringify({ events: [
  { uid: "x1", calendar: "Family", title: `${XSS}Soccer`, start: at(9), end: at(10), allDay: false, description: XSS, location: `<b onmouseover="window.__xss=1">Field</b>` },
  { uid: "x2", calendar: "Family", title: `Dentist ${"very ".repeat(60)}long title`, start: at(11), end: at(12), allDay: false },
  { uid: "x3", calendar: "Family", title: "</div></div><h1>Broken layout?</h1>", start: ymd(today), end: ymd(today), allDay: true }
] }));

/* ---------- a live connection like a screen's (to change a list from "another screen") ---------- */
function liveClient(cookie, ns = "/MMM-OpenSky-Lists") {
  return new Promise((resolve) => {
    const cl = { open: false };
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/socket.io/?EIO=4&transport=websocket`, { headers: { Cookie: cookie, Origin: `http://127.0.0.1:${PORT}` } });
    cl.ws = ws;
    cl.send = (ev, p) => ws.send(`42${ns},${JSON.stringify([ev, p])}`);
    ws.onmessage = (m) => { const d = String(m.data); if (d[0] === "0") ws.send(`40${ns},`); else if (d === "2") ws.send("3"); else if (d.startsWith(`40${ns},`)) { cl.open = true; resolve(cl); } };
    ws.onerror = () => {}; ws.onclose = () => resolve(cl);
    setTimeout(() => resolve(cl), 10000);
  });
}
async function http(p, { method = "GET", headers = {}, body } = {}) {
  const r = await fetch(`http://127.0.0.1:${PORT}${p}`, { method, headers, body: body && JSON.stringify(body), redirect: "manual", signal: AbortSignal.timeout(15000) });
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0], json: await r.json().catch(() => null) };
}
const up = (secs = 120) => until(async () => (await http("/opensky-gate/health").catch(() => ({ status: 0 }))).status === 200, secs, 1000);
async function addItem(text) {
  const cookie = (await http("/opensky-gate/login", { method: "POST", headers: { "Content-Type": "application/json", "X-OpenSky": "1" }, body: { passcode: PASS } })).cookie;
  const cl = await liveClient(cookie);
  cl.send("OS_LISTS_INIT", { lists: [{ name: "To-Dos", provider: "local" }, { name: "Groceries", provider: "local" }], refreshMinutes: 2 });
  await sleep(800);
  cl.send("OS_LIST_OP", { id: `t${Date.now()}`, op: "add", listId: "To-Dos", text });
  await sleep(1500);
  cl.ws.close();
}

(async () => {
  docker("rm", "-f", NAME);
  docker("run", "-d", "--name", NAME, "-p", `${PORT}:8080`, "-v", `${D}:/config`, "-e", `PUID=${process.getuid()}`, "-e", `PGID=${process.getgid()}`, IMAGE);
  await until(async () => (await http("/opensky-gate/welcome").catch(() => ({ status: 0 }))).status === 200, 60);
  await http("/opensky-gate/welcome", { method: "POST", headers: { "Content-Type": "application/json", "X-OpenSky": "1" },
    body: { family: "The Hard Cases", passcode: PASS, passcode2: PASS, place: { name: "Chicago", latitude: 41.85, longitude: -87.65, country: "US", timezone: "America/Chicago" } } });
  await up();

  const B = {};
  for (const e of ["chromium", "webkit"]) B[e] = await pw[e].connect(WS, { timeout: 60000 });
  const loaded = async (page, secs = 60) => {
    const r = await until(() => page.evaluate(() => !!document.querySelector(".hd-day") && !!document.querySelector(".os-tile")), secs);
    await sleep(600);
    await page.evaluate(() => { const b = document.querySelector(".osu-later"); if (b && b.offsetParent) b.click(); }).catch(() => {});
    return r;
  };
  async function screen(engine, opts = {}) {
    const ctx = await B[engine].newContext({ viewport: { width: 1180, height: 820 }, hasTouch: true, locale: "en-US", timezoneId: "America/Chicago", ...opts });
    const page = await ctx.newPage();
    const s = { ctx, page, errors: [], frames: [], bodies: [], loads: 0 };
    page.on("pageerror", (e) => s.errors.push(e.message));
    page.on("load", () => { s.loads++; });
    page.on("websocket", (ws) => { ws.on("framereceived", (f) => s.frames.push(String(f.payload))); ws.on("framesent", (f) => s.frames.push(String(f.payload))); });
    page.on("response", async (r) => { try { if (/text|json|javascript|css|html/.test(r.headers()["content-type"] || "")) s.bodies.push(await r.text()); } catch (e) { /* gone */ } });
    return s;
  }
  async function signIn(s) {
    await s.page.goto(BASE);
    await s.page.waitForSelector("#passcode", { timeout: 20000 });
    await s.page.fill("#passcode", PASS);
    await s.page.click("button[type=submit]");
    return loaded(s.page);
  }

  /* ---------- an iPad: every page, every answer and live message checked ---------- */
  const ipad = await screen("webkit");
  ok("B1 the iPad signs in and the screen opens", !!(await signIn(ipad)));
  const tiles = await ipad.page.$$eval(".os-tile", (els) => els.map((e) => e.dataset.key || e.className));
  for (let i = 0; i < tiles.length; i++) {
    await ipad.page.evaluate((n) => { const t = document.querySelectorAll(".os-tile")[n]; if (t) t.click(); }, i);
    await sleep(1800);
    await shot(`edge-page-${i}`, ipad.page);
    await ipad.page.evaluate(() => { const x = document.querySelector(".os-modal .os-close, .os-sheet .os-close, [data-close]"); if (x) x.click(); document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" })); }).catch(() => {});
  }
  await ipad.page.evaluate(() => { const t = document.querySelector(".os-tile"); if (t) t.click(); });
  await sleep(1000);
  const leakIn = [...ipad.frames, ...ipad.bodies].filter((t) => t.includes(CANARY) || /"pin"\s*:\s*"4821"/.test(t));
  ok("B2 every page visited: no password, key, private link or PIN in any answer or live message", leakIn.length === 0 && ipad.frames.length > 20, { leaks: leakIn.map((x) => x.slice(0, 200)), frames: ipad.frames.length, bodies: ipad.bodies.length, pages: tiles.length });

  // HTML in list items and event titles is text
  const listsTile = await ipad.page.$$eval(".os-tile", (els) => els.findIndex((e) => /lists/i.test(e.dataset.key || "") || /Lists/.test(e.textContent)));
  await ipad.page.evaluate((n) => document.querySelectorAll(".os-tile")[n].click(), listsTile);
  const shown = await until(() => ipad.page.evaluate(() => /Item number 300/.test(document.body.innerText) && document.body.innerText), 20);
  await shot("edge-lists", ipad.page);
  const lay = await ipad.page.evaluate(() => {
    const page = document.querySelector(".lp-root");
    const r = page && page.getBoundingClientRect();
    const longEl = [...document.querySelectorAll(".lp-root *")].find((e) => e.children.length === 0 && /Supercalifragilistic/.test(e.textContent));
    const lr = longEl && longEl.getBoundingClientRect();
    return { docW: document.documentElement.scrollWidth, winW: innerWidth, pageRight: r && r.right, longRight: lr && Math.round(lr.right), longVisible: !!longEl };
  });
  ok("B3 a 307-item list shows, with HTML items as plain text and emoji, Arabic and full-width text", !!shown && shown.includes("<img src=x") && shown.includes("<script>") && shown.includes("حليب") && shown.includes("🍎") && shown.includes("全角"), shown && shown.slice(0, 200));
  ok("B4 … a 1,200-letter word with no spaces stays inside the screen (no sideways scroll)", lay.docW <= lay.winW + 1 && (!lay.longVisible || lay.longRight <= lay.winW + 1), lay);
  const scrolled = await ipad.page.evaluate(() => { const sc = [...document.querySelectorAll(".lp-root *")].find((e) => e.scrollHeight > e.clientHeight + 50 && /auto|scroll/.test(getComputedStyle(e).overflowY)); if (!sc) return null; sc.scrollTop = sc.scrollHeight; return sc.scrollTop > 0; });
  ok("B5 … and the long list scrolls to its end", scrolled === true, scrolled);

  const calTile = await ipad.page.$$eval(".os-tile", (els) => els.findIndex((e) => /calendar/i.test(e.dataset.key || "")));
  await ipad.page.evaluate((n) => document.querySelectorAll(".os-tile")[n].click(), calTile);
  const evText = await until(() => ipad.page.evaluate(() => /Soccer/.test(document.body.innerText) && document.body.innerText), 20);
  await shot("edge-calendar", ipad.page);
  // tap the event: its details open (a popup that shows the title, place and notes)
  await ipad.page.evaluate(() => { const e = [...document.querySelectorAll(".event, .eventTitle, [data-title]")].find((x) => /Soccer/.test(x.textContent)); if (e) (e.closest(".event") || e).click(); });
  await sleep(1500);
  await shot("edge-event-open", ipad.page);
  const xss = await ipad.page.evaluate(() => window.__xss || 0);
  const injected = await ipad.page.evaluate(() => [...document.querySelectorAll("h1")].some((h) => h.textContent === "Broken layout?"));
  ok("B6 event titles, places and notes with HTML: shown as text, nothing runs (calendar, event details, lists, Home)", !!evText && evText.includes("<img src=x") && xss === 0 && !injected, { xss, injected, has: !!evText });
  ok("B7 no page errors on the iPad so far", ipad.errors.length === 0, ipad.errors.slice(0, 5));

  /* ---------- the Wi-Fi drops (Android tablet) ---------- */
  const tab = await screen("chromium", { viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1.5 });
  ok("B8 the Android tablet signs in", !!(await signIn(tab)));
  await tab.ctx.setOffline(true);
  const note = await until(() => tab.page.evaluate(() => { const n = document.querySelector(".opensky-reconnecting"); return n && n.style.display !== "none"; }), 40);
  await shot("edge-offline", tab.page);
  ok("B9 Wi-Fi gone: 'Reconnecting…' shows, the screen keeps what it had", !!note && (await tab.page.evaluate(() => !!document.querySelector(".hd-day"))));
  await sleep(20000);
  await tab.ctx.setOffline(false);
  const gone = await until(() => tab.page.evaluate(() => { const n = document.querySelector(".opensky-reconnecting"); return !n || n.style.display === "none"; }), 30);
  ok("B10 Wi-Fi back: the note goes away by itself (the screen reloads, fresh)", !!gone && !!(await loaded(tab.page)));
  await tab.page.evaluate(() => { const t = [...document.querySelectorAll(".os-tile")].find((e) => /lists/i.test(e.dataset.key || "")); if (t) t.click(); });
  const word = `after-wifi-${crypto.randomBytes(2).toString("hex")}`;
  await addItem(word);
  ok("B11 … and it gets live changes again (an item added elsewhere appears)", !!(await until(() => tab.page.evaluate((w) => document.body.innerText.includes(w), word), 30)), word);

  /* ---------- two tabs of one screen, a phone ---------- */
  const tab2 = await tab.ctx.newPage();
  tab2.on("pageerror", (e) => tab.errors.push(`tab2: ${e.message}`));
  await tab2.goto(BASE);
  ok("B12 a second tab of the same browser opens without asking again", !!(await loaded(tab2)));
  await tab2.evaluate(() => { const t = [...document.querySelectorAll(".os-tile")].find((e) => /lists/i.test(e.dataset.key || "")); if (t) t.click(); });
  const w2 = `two-tabs-${crypto.randomBytes(2).toString("hex")}`;
  await addItem(w2);
  const both = await until(async () => (await tab.page.evaluate((w) => document.body.innerText.includes(w), w2)) && (await tab2.evaluate((w) => document.body.innerText.includes(w), w2)), 30);
  ok("B13 … both tabs get live changes", !!both);
  await tab2.close();
  const phone = await screen("webkit", { viewport: { width: 390, height: 844 }, isMobile: true, deviceScaleFactor: 3,
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1" });
  ok("B14 a phone can open the screen too (small, but it works)", !!(await signIn(phone)));
  await shot("edge-phone", phone.page);
  ok("B15 … without page errors", phone.errors.length === 0, phone.errors.slice(0, 3));
  await phone.ctx.close();

  /* ---------- a browser that refuses cookies ---------- */
  const nock = await screen("chromium");
  // (the passcode is accepted, but the browser keeps no cookie: what Private Browsing or "block all cookies" does)
  await nock.page.route("**/opensky-gate/login", (route) => (route.request().method() !== "POST" ? route.continue()
    : route.fulfill({ status: 200, contentType: "application/json", body: '{"ok":true}' })));
  await nock.page.goto(BASE);
  await nock.page.fill("#passcode", PASS);
  await nock.page.click("button[type=submit]");
  const msg = await until(() => nock.page.evaluate(() => { const e = document.getElementById("error"); return e && !e.hidden && e.textContent; }), 15);
  await shot("edge-no-cookies", nock.page);
  ok("B16 a browser that refuses cookies is told why it keeps asking (not a silent loop)", !!msg && /cookies/i.test(msg), msg);
  await nock.ctx.close();

  /* ---------- the server gone, and restarts one after another ---------- */
  const loads0 = ipad.loads;
  docker("stop", NAME);
  const note2 = await until(() => ipad.page.evaluate(() => { const n = document.querySelector(".opensky-reconnecting"); return n && n.style.display !== "none"; }), 40);
  ok("B17 the server stopped: the iPad says 'Reconnecting…' and keeps its picture", !!note2);
  await sleep(10000);
  docker("start", NAME);
  const back = await until(async () => ipad.loads > loads0 && (await ipad.page.evaluate(() => !!document.querySelector(".hd-day"))), 150, 1000);
  ok("B18 the server back: the iPad reloads by itself and shows the screen", !!back, { loads: ipad.loads - loads0 });
  await up();
  const loads1 = ipad.loads;
  for (let i = 0; i < 3; i++) { docker("exec", NAME, "opensky", "restart"); await sleep(4000); }
  await up();
  const settled = await until(async () => (await ipad.page.evaluate(() => !!document.querySelector(".hd-day"))) && ipad.loads > loads1, 120, 1000);
  await sleep(25000);   // (a watchdog round or two)
  const fine = await ipad.page.evaluate(() => !!document.querySelector(".hd-day") && !document.querySelector(".starting"));
  ok("B19 three restarts in a row with the screen open: it ends on the screen, after a few reloads (no reload loop)", !!settled && fine && ipad.loads - loads1 <= 4, { reloads: ipad.loads - loads1 });
  ok("B20 no page errors on any screen over the whole run", ipad.errors.length === 0 && tab.errors.length === 0, [...ipad.errors, ...tab.errors].slice(0, 5));
  const leakAll = [...ipad.frames, ...ipad.bodies, ...tab.frames, ...tab.bodies].filter((t) => t.includes(CANARY));
  ok("B21 over the whole run, still nothing from secrets.json reached a screen", leakAll.length === 0, leakAll.length);

  /* ---------- a tablet set to another time zone than the family's ---------- */
  const tz = await screen("chromium", { timezoneId: "Asia/Tokyo" });
  await signIn(tz);
  const clock = await tz.page.evaluate(() => { const e = document.querySelector(".hb-time"); return e ? e.textContent.trim() : null; });
  await tz.page.evaluate(() => document.querySelector(".os-tile.os-settings").click());
  const row = await until(() => tz.page.evaluate(() => { const st = document.querySelector(".ost-status"); return st && /Time zone/.test(st.textContent) && st.textContent; }), 20);
  console.log(`INFO  a tablet set to Tokyo shows its own clock "${clock}" (the family's, Chicago: ${new Date().toLocaleTimeString("en-US", { timeZone: "America/Chicago", hour: "numeric", minute: "2-digit" })})`);
  ok("B22 a tablet set to another time zone than the family's: Settings → System says so and what to set", !!row && /This screen's clock/.test(row) && /Asia\/Tokyo/.test(row) && /America\/Chicago/.test(row), row);
  await ipad.page.evaluate(() => document.querySelector(".os-tile.os-settings").click());
  const rowOk = await until(() => ipad.page.evaluate(() => { const st = document.querySelector(".ost-status"); return st && /Time zone/.test(st.textContent) && st.textContent; }), 20);
  ok("B23 … and a tablet that matches doesn't get the note", !!rowOk && !/This screen's clock/.test(rowOk), rowOk);
  await tz.ctx.close();

  for (const b of Object.values(B)) await b.close().catch(() => {});
  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); console.log(`SUMMARY pass=${pass} fail=${fail + 1}`); process.exit(1); });
