#!/usr/bin/env node
/* README / docs screenshots of OpenSky in Docker on an iPad (Safari's engine), sideways and upright, with the same
 * made-up family as tools/demo/screenshots.js. Run that first (it writes the family to tools/out/*.test.json), then:
 *   bash tools/demo/tablet-shots.sh          (uses OPENSKY_IMAGE, default opensky:dev)
 * Writes docs/assets/screenshots/tablet.jpg and tablet-upright.jpg. Not part of the test suite. */
"use strict";
const fs = require("fs"), path = require("path"), { execFileSync } = require("child_process");
const pw = require(path.join(__dirname, "..", "node_modules", "playwright-core"));
const WS = process.env.PW_SERVER || "ws://127.0.0.1:3559/";
const IMAGE = process.env.OPENSKY_IMAGE || "opensky:dev";
const DOCKER = (process.env.DOCKER_CMD || "docker").split(" ");
const PORT = 18098, BASE = `http://127.0.0.1:${PORT}`, PASS = "2468", NAME = "opensky-demo-shots";
const OUT = path.join(__dirname, "..", "out"), DATA = path.join(OUT, "docker-demo"), SHOTS = path.join(__dirname, "..", "..", "docs", "assets", "screenshots");
const PHOTOS = path.join(__dirname, "..", "fixtures", "demo-photos");
const docker = (...a) => execFileSync(DOCKER[0], [...DOCKER.slice(1), ...a], { encoding: "utf8", timeout: 120000 });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, secs = 20) { const end = Date.now() + secs * 1000; for (;;) { try { const v = await fn(); if (v) return v; } catch (e) { /* not yet */ } if (Date.now() > end) return null; await sleep(500); } }
async function http(p, o = {}) {
  const r = await fetch(BASE + p, { method: o.method || "GET", headers: { "Content-Type": "application/json", "X-OpenSky": "1" }, body: o.body && JSON.stringify(o.body), redirect: "manual", signal: AbortSignal.timeout(15000) });
  return { status: r.status, cookie: (r.headers.get("set-cookie") || "").split(";")[0] };
}
const demo = (f) => JSON.parse(fs.readFileSync(path.join(OUT, f), "utf8"));

(async () => {
  const cfgDemo = demo("opensky.test.json");
  try { docker("rm", "-f", NAME); } catch (e) { /* none */ }
  fs.rmSync(DATA, { recursive: true, force: true }); fs.mkdirSync(DATA, { recursive: true });
  docker("run", "-d", "--name", NAME, "-p", `127.0.0.1:${PORT}:8080`, "-v", `${DATA}:/config`, "-v", `${PHOTOS}:/photos:ro`,
    "-e", `PUID=${process.getuid()}`, "-e", `PGID=${process.getgid()}`, "-e", "TZ=America/New_York", IMAGE);
  await until(async () => (await http("/opensky-gate/welcome")).status === 200, 120);
  const loc = cfgDemo.location || {};
  await http("/opensky-gate/welcome", { method: "POST", body: { family: cfgDemo.family.name, passcode: PASS, passcode2: PASS,
    place: { name: loc.name || "Boston, MA", latitude: loc.latitude || 42.36, longitude: loc.longitude || -71.06, country: "US", timezone: "America/New_York" } } });
  await until(async () => (await http("/opensky-gate/health")).status === 200 && fs.existsSync(path.join(DATA, "opensky.json")), 120);
  await sleep(3000);
  const cfg = JSON.parse(fs.readFileSync(path.join(DATA, "opensky.json"), "utf8"));
  for (const k of ["profiles", "pages", "header", "lists", "pickup", "meals", "food", "weather"]) if (cfgDemo[k] !== undefined) cfg[k] = cfgDemo[k];
  cfg.calendar = { ...cfg.calendar, ...cfgDemo.calendar, sources: cfgDemo.calendar.sources.filter((s) => s.type === "local") };
  cfg.photos = { provider: "folder", intervalSeconds: 600 };   // the documented way: a folder mounted on /photos
  fs.writeFileSync(path.join(DATA, "opensky.json"), JSON.stringify(cfg, null, 2));
  for (const [from, to] of [["local-calendar.test.json", "local-calendar.json"], ["lists.test.json", "lists.json"], ["chores.test.json", "chores.json"],
    ["meals.test.json", "meals.json"], ["food-cache.test.json", "food-cache.json"], ["food.test.json", "food.json"]]) {
    if (fs.existsSync(path.join(OUT, from))) fs.copyFileSync(path.join(OUT, from), path.join(DATA, to));
  }
  docker("exec", "-u", `${process.getuid()}:${process.getgid()}`, NAME, "opensky", "restart");
  await sleep(5000);
  await until(async () => (await http("/opensky-gate/health")).status === 200, 120);
  const c = (await http("/opensky-gate/login", { method: "POST", body: { passcode: PASS } })).cookie.split("=");

  const browser = await pw.webkit.connect(WS, { timeout: 60000 });
  const ua = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15";
  for (const [file, w, h] of [["tablet.jpg", 1180, 820], ["tablet-upright.jpg", 820, 1180]]) {
    const ctx = await browser.newContext({ viewport: { width: w, height: h }, hasTouch: true, deviceScaleFactor: 2, userAgent: ua, locale: "en-US", timezoneId: "America/New_York" });
    await ctx.addCookies([{ name: c[0], value: c.slice(1).join("="), url: BASE }]);
    const page = await ctx.newPage();
    await page.goto(BASE + "/");
    await until(() => page.evaluate(() => !!document.querySelector(".hd-day") && document.querySelectorAll(".os-tile").length > 5), 60);
    await sleep(3000);
    await page.evaluate(() => { const b = document.querySelector(".osu-later"); if (b && b.offsetParent) b.click(); });
    await until(() => page.evaluate(() => !!document.querySelector(".hd-ph-layer.shown")), 60);   // the first photo takes a few seconds
    await sleep(2500);   // the photo fades in
    await page.screenshot({ path: path.join(SHOTS, file), type: "jpeg", quality: 82 });
    console.log("wrote", file);
    await ctx.close();
  }
  await browser.close();
  if (!process.env.KEEP) docker("rm", "-f", NAME);
})().catch((e) => { console.error(e); try { docker("rm", "-f", NAME); } catch (x) { /* gone */ } process.exit(1); });
