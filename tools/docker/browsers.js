// OpenSky in Docker, seen through real browsers: Safari's engine (WebKit) on an iPad, Chrome on an Android tablet and a
// Fire tablet, Chrome and Firefox on PCs, a phone for phone setup — all at once, against a real container.
// Run by tools/docker/test.sh (it starts the container and the browsers). Needs, in the environment:
//   OPENSKY_URL        the screen's address as a tablet types it, e.g. http://192.168.1.20:18080
//   OPENSKY_CONTAINER  the container's name (for `docker exec … opensky restart`)
//   PW_SERVER          ws:// address of a Playwright browser server (mcr.microsoft.com/playwright, same version)
//   OPENSKY_OUT        where screenshots go
"use strict";
const path = require("path");
const fs = require("fs");
const { execFileSync } = require("child_process");
const pw = require(path.join(__dirname, "..", "node_modules", "playwright-core"));

const BASE = process.env.OPENSKY_URL;
const CONTAINER = process.env.OPENSKY_CONTAINER || "opensky-test";
const WS = process.env.PW_SERVER || "ws://127.0.0.1:3555/";
const OUT = process.env.OPENSKY_OUT || path.join(__dirname, "..", "out", "docker");
const DOCKER = (process.env.DOCKER_CMD || "sudo -n docker").split(" ");
const PASS1 = "fig-tree 7", PASS2 = "maple 42";
const DATA = process.env.OPENSKY_DATA_DIR;          // the container's /config on this computer (to add web pages)
const WEB = process.env.OPENSKY_WEB_URL;            // a plain page that may be framed (tools/docker/test.sh serves it)
fs.mkdirSync(OUT, { recursive: true });

let pass = 0, fail = 0;
const ok = (k, v, info) => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k}${info !== undefined && !v ? "  — " + JSON.stringify(info).slice(0, 400) : ""}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, secs = 20) { const end = Date.now() + secs * 1000; for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } if (Date.now() > end) return null; await sleep(400); } }
const docker = (...args) => execFileSync(DOCKER[0], [...DOCKER.slice(1), ...args], { encoding: "utf8", timeout: 60000 });

const UA = {
  ipad: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15",   // iPadOS asks for desktop pages
  android: "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  fire: "Mozilla/5.0 (Linux; Android 11; KFTRWI) AppleWebKit/537.36 (KHTML, like Gecko) Silk/130.4.1 like Chrome/130.0.6723.102 Safari/537.36",
  linuxTouch: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
  phone: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1"
};
const SCREENS = [
  { name: "ipad", engine: "webkit", viewport: { width: 1180, height: 820 }, touch: true, ua: UA.ipad },
  { name: "android", engine: "chromium", viewport: { width: 1280, height: 800 }, touch: true, ua: UA.android, scale: 1.5 },
  { name: "fire", engine: "chromium", viewport: { width: 1280, height: 800 }, touch: true, ua: UA.fire, scale: 1.5 },
  { name: "pc-chrome", engine: "chromium", viewport: { width: 1920, height: 1080 }, touch: false },
  { name: "pc-firefox", engine: "firefox", viewport: { width: 1440, height: 900 }, touch: false },
  { name: "ipad-upright", engine: "webkit", viewport: { width: 820, height: 1180 }, touch: true, ua: UA.ipad, scale: 2 }
];

(async () => {
  const browsers = {};
  for (const e of ["chromium", "webkit", "firefox"]) browsers[e] = await pw[e].connect(WS, { timeout: 60000 });
  const S = {};   // name → { ctx, page, errors }

  async function open(sc) {
    const ctx = await browsers[sc.engine].newContext({ viewport: sc.viewport, hasTouch: sc.touch, isMobile: false, deviceScaleFactor: sc.scale || 1, ...(sc.ua ? { userAgent: sc.ua } : {}),
      locale: "en-US", timezoneId: "America/New_York" });
    const page = await ctx.newPage();
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.message));
    S[sc.name] = { ...sc, ctx, page, errors };
    return S[sc.name];
  }
  // the screen is up — and phone setup's one-time welcome card ("Set up on my phone / Not now") answered, if it shows
  const loaded = async (page) => {
    const up = await until(() => page.evaluate(() => !!document.querySelector(".hd-day") && !!document.querySelector(".os-tile")), 60);
    await sleep(800);
    await page.evaluate(() => { const b = document.querySelector(".osu-later"); if (b && b.offsetParent) b.click(); }).catch(() => {});
    return up;
  };
  const shot = (name, page) => page.screenshot({ path: path.join(OUT, `${name}.png`) }).catch(() => {});
  const tap = async (s, sel) => { const el = await s.page.waitForSelector(sel, { timeout: 15000 }); if (s.touch) await el.tap(); else await el.click(); };

  /* ---------- 1. the first visit (iPad, Safari's engine) ---------- */
  const ipad = await open(SCREENS[0]);
  await ipad.page.goto(BASE);
  ok("1 first visit → the welcome page (family, town, passcode)", /\/opensky-gate\/welcome$/.test(ipad.page.url()) && !!(await ipad.page.$("#family")), ipad.page.url());
  await shot("01-welcome-ipad", ipad.page);
  await ipad.page.fill("#family", "The Testers");
  await ipad.page.fill("#passcode", PASS1);
  await ipad.page.fill("#passcode2", PASS1);
  await tap(ipad, "button[type=submit]");
  ok("2 after the welcome the screen opens by itself (through the restart)", !!(await loaded(ipad.page)), ipad.page.url());
  ok("3 the family name is on the screen", await until(() => ipad.page.evaluate(() => /The Testers/.test(document.body.innerText))));
  await shot("02-home-ipad", ipad.page);

  /* ---------- 2. every other screen signs in once ---------- */
  for (const sc of SCREENS.slice(1)) {
    const s = await open(sc);
    await s.page.goto(BASE);
    const atLogin = /\/opensky-gate\/login/.test(s.page.url());
    await s.page.fill("#passcode", "wrong one");
    await tap(s, "button[type=submit]");
    const wrong = await until(() => s.page.evaluate(() => { const e = document.getElementById("error"); return e && !e.hidden && /not the family passcode/.test(e.textContent); }), 10);
    await s.page.fill("#passcode", PASS1);
    await tap(s, "button[type=submit]");
    ok(`4 ${sc.name}: the passcode page, a wrong passcode says so, the right one opens the screen`, atLogin && !!wrong && !!(await loaded(s.page)), { atLogin, wrong, url: s.page.url() });
  }

  /* ---------- 3. every screen looks right ---------- */
  for (const s of Object.values(S)) {
    const m = await s.page.evaluate(() => ({
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
      sidebar: !!document.querySelector(".os-tile.os-settings"),
      days: document.querySelectorAll(".hd-day").length,
      viewport: (document.querySelector('meta[name="viewport"]') || {}).content || "",
      manifest: !!document.querySelector('link[rel="manifest"]')
    }));
    ok(`5 ${s.name}: fits the screen (no sideways scroll), sidebar, the week, viewport + manifest`, m.overflowX <= 1 && m.sidebar && m.days >= 7 && /width=device-width/.test(m.viewport) && m.manifest, m);
    const lay = await s.page.evaluate(() => ({ portrait: document.body.classList.contains("os-portrait"), zoom: Number(document.body.style.zoom || 1) }));
    const wantPortrait = s.viewport.height > s.viewport.width, wantBigger = s.touch;
    // tablets: laid out bigger (1366×768, or 800 wide upright); computers: the 1920×1080 design
    const expect = wantPortrait ? s.viewport.width / 800 : wantBigger ? Math.min(s.viewport.width / 1366, s.viewport.height / 768) : Math.min(s.viewport.width / 1920, s.viewport.height / 1080);
    ok(`5b ${s.name}: ${wantPortrait ? "upright layout" : wantBigger ? "the bigger tablet layout" : "the computer layout"}`, lay.portrait === wantPortrait && Math.abs(lay.zoom - Math.max(0.5, expect)) < 0.02, { lay, expect });
    if (!s.touch) ok(`5c ${s.name}: the mouse pointer shows`, await s.page.evaluate(() => getComputedStyle(document.documentElement).cursor !== "none"));
    ok(`6 ${s.name}: no page errors`, s.errors.length === 0, s.errors);
    await shot(`03-home-${s.name}`, s.page);
  }

  /* ---------- 3b. the word game fits every screen (upright tablets had the board and keyboard spill out of its card),
     and no sidebar label breaks mid-word ---------- */
  for (const s of Object.values(S)) {
    await s.page.evaluate(() => [...document.querySelectorAll(".os-tile")].find((t) => t.textContent.trim() === "Word Game")?.click());
    await until(() => s.page.evaluate(() => document.querySelectorAll(".wg-key").length > 20), 15);
    await sleep(600);
    const wg = await s.page.evaluate(() => {
      const card = document.querySelector(".wg-play"); if (!card) return { card: false };
      const c = card.getBoundingClientRect();
      const out = [...document.querySelectorAll(".wg-tile, .wg-key")].filter((e) => { const r = e.getBoundingClientRect(); return r.left < c.left - 1 || r.right > c.right + 1 || r.top < c.top - 1 || r.bottom > c.bottom + 1; }).length;
      const tile = document.querySelector(".wg-tile").getBoundingClientRect().width;
      return { card: true, out, tile: Math.round(tile), long: [...document.querySelectorAll(".os-label-long")].map((l) => l.textContent) };
    });
    ok(`5c ${s.name}: the word game's board and keyboard fit inside its card; no label breaks mid-word`, wg.card && wg.out === 0 && wg.tile >= 24 && !wg.long.length, wg);
    await s.page.evaluate(() => document.querySelector(".os-tile.os-page-home")?.click());
    await sleep(800);
  }

  /* ---------- 4. lists are shared: added on one tablet, seen on the others ---------- */
  const android = S.android, fire = S.fire;
  await tap(android, ".lc-add-item");
  await android.page.waitForSelector(".osl-input", { timeout: 10000 });
  await android.page.fill(".osl-input", "Milk from the tablet");
  await tap(android, ".osl-btn.osl-primary");
  ok("7 an item added on the Android tablet appears on the iPad and the PC by itself",
    !!(await until(() => ipad.page.evaluate(() => /Milk from the tablet/.test(document.body.innerText)), 30)) &&
    !!(await until(() => S["pc-firefox"].page.evaluate(() => /Milk from the tablet/.test(document.body.innerText)), 30)));

  /* ---------- 5. Settings: each screen its own ---------- */
  await tap(ipad, ".os-tile.os-settings");
  await ipad.page.waitForSelector(".ost-panel", { timeout: 15000 });
  const panel = await ipad.page.evaluate(() => ({
    piButtons: [...document.querySelectorAll(".ost-btn")].map((b) => b.textContent).filter((t) => /Restart Pi|Shut down/.test(t)),
    access: !!document.querySelector(".ost-access h3"), name: !!document.querySelector(".ost-screen-name"),
    screenOff: !!document.querySelector("[data-screenoff]"), address: [...document.querySelectorAll(".ost-stat")].map((r) => r.textContent).join(" | ")
  }));
  await until(() => ipad.page.evaluate(() => /Time zone/.test(document.querySelector(".ost-status").textContent)), 15);
  const status = await ipad.page.evaluate(() => document.querySelector(".ost-status").textContent);
  ok("8 Settings in Docker: no Restart Pi / Shut down, no 'Sleep turns off by'; the passcode, this screen's name", !panel.piButtons.length && panel.access && panel.name && !panel.screenOff, panel);
  ok("9 System shows the address the screen uses and the time zone", status.includes(BASE) && /Time zone/.test(status), status);
  await shot("04-settings-ipad", ipad.page);
  // brightness: the iPad dims, the Android tablet doesn't
  await ipad.page.evaluate(() => { const s = document.querySelector('.ost-slider[data-id="brightness"]'); s.value = "40"; s.dispatchEvent(new Event("change")); });
  const dimIpad = await until(() => ipad.page.evaluate(() => { const d = document.querySelector(".ost-dim"); return d && Number(getComputedStyle(d).opacity) > 0.5 ? Number(getComputedStyle(d).opacity) : null; }), 10);
  await sleep(1500);
  const dimAndroid = await android.page.evaluate(() => { const d = document.querySelector(".ost-dim"); return d ? Number(getComputedStyle(d).opacity) : 0; });
  ok("10 brightness is per screen: the iPad dims, the Android tablet stays bright", !!dimIpad && dimAndroid < 0.05, { dimIpad, dimAndroid });
  // the name is kept for that screen
  await ipad.page.fill(".ost-screen-name", "Kitchen iPad");
  await tap(ipad, ".ost-name-save");
  await sleep(800);

  /* ---------- 6. the keyboard: a tablet uses its own; a touch PC without one gets OpenSky's ---------- */
  await ipad.page.focus(".ost-screen-name");
  await sleep(600);
  const kbIpad = await ipad.page.evaluate(() => { const k = document.querySelector(".okb"); return !!(k && !k.hidden); });
  ok("11 iPad: OpenSky's keyboard stays away (the iPad's own comes up)", !kbIpad);
  const kiosk = await open({ name: "touch-pc", engine: "chromium", viewport: { width: 1920, height: 1080 }, touch: true, ua: UA.linuxTouch });
  await kiosk.page.goto(BASE); await kiosk.page.fill("#passcode", PASS1); await tap(kiosk, "button[type=submit]"); await loaded(kiosk.page);
  await tap(kiosk, ".os-tile.os-settings"); await kiosk.page.waitForSelector(".ost-screen-name", { timeout: 15000 });
  await kiosk.page.focus(".ost-screen-name");
  ok("12 a touchscreen PC without a keyboard: OpenSky's keyboard comes up", !!(await until(() => kiosk.page.evaluate(() => { const k = document.querySelector(".okb"); return !!(k && !k.hidden); }), 8)));
  await kiosk.ctx.close(); delete S["touch-pc"];

  /* ---------- 7. phone setup: the card on the screen that opened it, the phone through /setup/ ---------- */
  await ipad.page.evaluate(() => document.querySelector(".ost-x").click());
  await tap(android, ".os-tile.os-settings");
  await tap(android, '.ost-btn[data-act="phone"]');
  const card = await until(() => android.page.evaluate(() => { const u = document.querySelector(".osu-url"); const c = document.querySelector(".osu-code"); return u && c && c.textContent.trim().length === 6 ? { url: u.textContent, code: c.textContent.trim() } : null; }), 20);
  await sleep(1000);
  const cardOnIpad = await ipad.page.evaluate(() => !!document.querySelector(".osu-code"));
  ok("13 phone setup's card shows on the tablet that opened it, with this address + /setup/ — not on the iPad", !!card && card.url === `${BASE.replace(/^http:\/\//, "")}/setup/` && !cardOnIpad, { card, cardOnIpad });
  await shot("05-setup-card-android", android.page);
  if (card) {
    const phone = await browsers.webkit.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, userAgent: UA.phone, deviceScaleFactor: 3 });
    const pp = await phone.newPage();
    await pp.goto(`${BASE}/setup/`);
    await pp.waitForSelector(".code-input", { timeout: 15000 });
    await pp.fill(".code-input", card.code);
    ok("14 the phone pairs through the gate (no passcode needed there) and sees the settings", !!(await until(() => pp.evaluate(() => /The Testers|Family/.test(document.body.innerText) && !document.querySelector(".code-input")), 20)));
    await pp.screenshot({ path: path.join(OUT, "06-phone-setup.png") }).catch(() => {});
    ok("15 the tablet's card says a phone connected", !!(await until(() => android.page.evaluate(() => /connected/i.test((document.querySelector(".osu-card, .osu") || document.body).innerText)), 10)));
    await phone.close();
  }
  await android.page.keyboard.press("Escape").catch(() => {});

  /* ---------- web pages for after the restart: one with a PIN that may be framed, one that refuses frames ---------- */
  if (DATA && WEB) {
    const f = path.join(DATA, "opensky.json"), st = JSON.parse(fs.readFileSync(f, "utf8"));
    st.embeds = { ...(st.embeds || {}), family: { title: "Family site", icon: "globe" }, blocked: { title: "Blocked", icon: "globe", url: `${BASE}/opensky-gate/login` } };
    st.pages = [...st.pages.filter((p) => !["family", "blocked"].includes(p)), "family", "blocked"];
    fs.writeFileSync(f, JSON.stringify(st, null, 2));
    const sf = path.join(DATA, "secrets.json"), sec = JSON.parse(fs.readFileSync(sf, "utf8"));
    sec.embeds = { ...(sec.embeds || {}), family: { url: `${WEB}/family.html`, pin: "4321" } };
    fs.writeFileSync(sf, JSON.stringify(sec, null, 2), { mode: 0o600 });
  }

  /* ---------- 8. OpenSky restarts: every screen comes back by itself ---------- */
  for (const s of Object.values(S)) await s.page.evaluate(() => { window.__beforeRestart = 1; });
  docker("exec", CONTAINER, "opensky", "restart");
  for (const s of Object.values(S)) {
    const back = await until(() => s.page.evaluate(() => !window.__beforeRestart && !!document.querySelector(".hd-day") && !!document.querySelector(".os-tile")), 75);
    ok(`16 ${s.name}: after a restart the screen reloads and is back on its own`, !!back);
  }
  const dimAfter = await until(() => ipad.page.evaluate(() => { const d = document.querySelector(".ost-dim"); return d && Number(getComputedStyle(d).opacity) > 0.5; }), 15);
  ok("17 the iPad's own brightness is kept on the server (still dimmed after the restart)", !!dimAfter);

  /* ---------- web pages: a PIN unlocks one screen only; a site that refuses frames is explained ---------- */
  if (DATA && WEB) {
    for (const s of [android, ipad]) await tap(s, ".os-tile.os-page-family");
    await android.page.waitForSelector(".oe-pad", { timeout: 15000 });
    for (const k of "4321") await tap(android, `.oe-key[data-k="${k}"]`);
    const framed = await until(() => android.page.evaluate(() => { const f = document.querySelector("iframe.oe-iframe"); return f && /family\.html$/.test(f.src); }), 15);
    const inFrame = framed && await until(async () => { const fr = android.page.frames().find((x) => /family\.html$/.test(x.url())); return fr && /Family site works/.test(await fr.textContent("body")); }, 10);
    await sleep(1500);
    const ipadLocked = await ipad.page.evaluate(() => !!document.querySelector(".oe-pad") && !document.querySelector("iframe.oe-iframe"));
    ok("21 a PIN page: the right PIN on the Android tablet shows the site in a frame there — the iPad stays locked", !!framed && !!inFrame && ipadLocked, { framed, inFrame, ipadLocked });
    await shot("07-webpage-android", android.page);
    await tap(android, ".os-tile.os-page-blocked");
    const card = await until(() => android.page.evaluate(() => { const c = document.querySelector(".MMM-OpenSky-Embed .oe-error, .oe-error"); return c && c.offsetParent && /doesn't let other pages show it/.test(c.textContent) && !!c.querySelector(".oe-newtab"); }), 15);
    ok("22 a site that refuses frames: a plain explanation and 'Open in a new tab', not a blank box", !!card);
    await shot("08-refused-android", android.page);
    for (const s of [android, ipad]) await tap(s, ".os-tile.os-page-home").catch(() => {});
  }

  /* ---------- Sleep: only the screen that was put to sleep goes dark ---------- */
  await tap(fire, ".os-tile.os-sleep");
  const fireAsleep = await until(() => fire.page.evaluate(() => { const c = document.querySelector(".os-sleep-cover"); return c && !c.hidden; }), 8);
  await sleep(1500);
  const othersAwake = await android.page.evaluate(() => { const c = document.querySelector(".os-sleep-cover"); return !c || c.hidden; });
  await fire.page.touchscreen.tap(600, 400);
  const fireAwake = await until(() => fire.page.evaluate(() => { const c = document.querySelector(".os-sleep-cover"); return !c || c.hidden; }), 8);
  ok("23 Sleep: the Fire tablet goes dark, the Android tablet doesn't; a touch wakes it", !!fireAsleep && othersAwake && !!fireAwake, { fireAsleep, othersAwake, fireAwake });

  /* ---------- 9. a new passcode: the other screens ask again, this one stays ---------- */
  await tap(ipad, ".os-tile.os-settings");
  await ipad.page.waitForSelector(".ost-access .ost-pc", { timeout: 15000 });
  await ipad.page.fill(".ost-access .ost-pc-cur", PASS1);   // (the current passcode is asked first)
  await ipad.page.fill(".ost-access .ost-pc", PASS2);
  await ipad.page.fill(".ost-access .ost-pc2", PASS2);
  await tap(ipad, ".ost-access .ost-pc-set");
  const toast = await until(() => ipad.page.evaluate(() => /Passcode changed/.test(document.body.innerText)), 10);
  const otherToLogin = await until(() => S["pc-chrome"].page.evaluate(() => /\/opensky-gate\/login/.test(location.pathname)), 40);
  await sleep(12000);   // (more than one watchdog round: the iPad must still be on its screen)
  const ipadStays = await ipad.page.evaluate(() => !/opensky-gate/.test(location.pathname) && !!document.querySelector(".hd-day"));
  ok("18 a new passcode from Settings: the PC goes back to the passcode page, the iPad stays signed in", !!toast && !!otherToLogin && ipadStays, { toast, otherToLogin, ipadStays });
  await S["pc-chrome"].page.fill("#passcode", PASS1);
  await tap(S["pc-chrome"], "button[type=submit]");
  const oldRefused = await until(() => S["pc-chrome"].page.evaluate(() => { const e = document.getElementById("error"); return e && !e.hidden; }), 10);
  await S["pc-chrome"].page.fill("#passcode", PASS2);
  await tap(S["pc-chrome"], "button[type=submit]");
  ok("19 … the old passcode no longer works, the new one does", !!oldRefused && !!(await loaded(S["pc-chrome"].page)));

  /* ---------- the end: no page errors anywhere ---------- */
  for (const s of Object.values(S)) ok(`20 ${s.name}: no page errors over the whole run`, s.errors.length === 0, s.errors);
  for (const s of Object.values(S)) await shot(`99-end-${s.name}`, s.page);
  for (const b of Object.values(browsers)) await b.close().catch(() => {});
  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); console.log(`SUMMARY pass=${pass} fail=${fail + 1}`); process.exit(1); });
