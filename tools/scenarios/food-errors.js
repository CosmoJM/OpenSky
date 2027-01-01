// Food page when the places service fails: a busy OpenStreetMap (502, seen for real on 2026-12-15) shows a plain-words
// card with "Try again" (and when OpenSky tries by itself), Try again recovers; a setup problem (Google without a key)
// shows "Set up from your phone", which opens the phone pairing card; a failed update over a kept list is one line.
const http = require("http"), fs = require("fs"), path = require("path");
const SETTINGS = path.join(__dirname, "..", "out", "opensky.test.json");   // the harness's writable copy
const PORT = 8088;
const HOME = { lat: 42.3601, lon: -71.0589 };
let status = 502, calls = 0;
const fake = http.createServer((req, res) => {
  req.on("data", () => {});
  req.on("end", () => {
    calls++;
    if (status !== 200) { res.writeHead(status); return res.end("<html>Bad Gateway</html>"); }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ elements: [
      { type: "node", id: 21, lat: HOME.lat + 0.004, lon: HOME.lon, tags: { amenity: "restaurant", name: "Luigi's", opening_hours: "24/7" } },
      { type: "node", id: 22, lat: HOME.lat + 0.01, lon: HOME.lon, tags: { amenity: "cafe", name: "Daily Grind" } }
    ] }));
  });
});
fake.listen(PORT, "127.0.0.1"); fake.unref();

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 60) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const box = () => page.evaluate(() => { const m = document.querySelector(".fd-msg"); return m && !m.hidden ? { big: m.classList.contains("big"), title: m.querySelector(".fd-msg-title")?.textContent || "", text: m.querySelector(".fd-msg-text")?.textContent || "", buttons: [...m.querySelectorAll(".fd-btn")].map((b) => b.textContent.trim()) } : null; });
  await h.tap(".os-page-food");
  await until(async () => (await box())?.big);
  let b = await box();
  ok("OpenStreetMap 502 → 'OpenStreetMap is busy right now', says the setup is fine and when it tries again, with Try again (no bare '502')",
    b && b.title === "OpenStreetMap is busy right now" && /Nothing is wrong with your setup/.test(b.text) && /tries again by itself at \d/.test(b.text) && JSON.stringify(b.buttons) === '["Try again"]' && !/502/.test(b.title + b.text), b);
  await h.shot("food-busy");
  status = 200;
  const before = calls;
  await h.tap(".fd-msg .fd-retry");
  const trying = await page.evaluate(() => document.querySelector(".fd-msg .fd-retry")?.textContent.trim());
  await until(() => page.evaluate(() => document.querySelectorAll(".fd-card").length === 2));
  ok("Try again: 'Trying…', then the places appear and the message goes", (trying === "Trying…" || calls > before) && (await page.evaluate(() => document.querySelectorAll(".fd-card").length)) === 2 && !(await box()), trying);

  // a failed update over the kept list → one line + Try again
  status = 502;
  await h.tap(".fd-msg .fd-retry").catch(() => page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Food")[0].sendSocketNotification("OS_FD_REFRESH")));
  await until(async () => !!(await box()));
  b = await box();
  ok("busy over a kept list: the cards stay, one line 'showing the one from <date>' + Try again", b && !b.big && /^Couldn't update the list — showing the one from /.test(b.text) && b.buttons.includes("Try again")
    && (await page.evaluate(() => document.querySelectorAll(".fd-card").length)) === 2, b);

  // setup problem: Google chosen but no key
  // (in the server's own settings, which are read again after a few seconds: lib/served-config.js ignores what a screen sends)
  const settings = JSON.parse(fs.readFileSync(SETTINGS, "utf8"));
  settings.food = { ...(settings.food || {}), provider: "google" };
  fs.writeFileSync(SETTINGS, JSON.stringify(settings, null, 2));
  await h.sleep(5500);
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Food")[0].sendSocketNotification("OS_FD_INIT"));
  await until(async () => (await box())?.title === "Food needs setting up");
  b = await box();
  ok("Google without a key → 'Food needs setting up', what to do, and 'Set up from your phone' (no Try again)",
    b && b.big && /Google Places API key/.test(b.text) && JSON.stringify(b.buttons) === '["Set up from your phone"]', b);
  await h.shot("food-setup");
  await h.tap(".fd-msg .fd-setup");
  ok("Set up from your phone → the pairing card (QR code) opens", await until(() => page.evaluate(() => !!document.querySelector(".osu-host .osu-card .osu-qr, .osu-host .osu-card svg, .osu-host .osu-newcode"))));
  await page.evaluate(() => document.querySelector(".osu-close")?.click());

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.env = { OPENSKY_OVERPASS_URL: `http://127.0.0.1:${PORT}/interpreter` };
module.exports.patchSettings = (s) => { s.pages = ["home", "calendar", "lists", "food", "timer"]; s.food = { radiusKm: 8 }; };
module.exports.writableSettings = true;
