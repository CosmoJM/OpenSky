// Long run (not part of test-all; run by hand): OpenSky left running for SOAK_MINUTES (default 120) while it goes
// round every page, opens and closes popups, the photo frame comes and goes, the look switches light / dark, in Spanish.
// Every few minutes it notes the page's memory, the number of elements and the MagicMirror process's memory; at the end
// it fails if memory or elements keep growing (a leak), or if a page error appeared.
//   node tools/harness.js tools/long/soak.js       (SOAK_MINUTES=30 for a shorter run)
const fs = require("fs"), path = require("path");
const MIN = Number(process.env.SOAK_MINUTES) || 120;

module.exports = async (page, h, app) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e.message || e).slice(0, 200)));
  const pid = app.process().pid;
  const rss = () => { try { return Math.round(Number(fs.readFileSync(`/proc/${pid}/status`, "utf8").match(/VmRSS:\s+(\d+)/)[1]) / 1024); } catch (e) { return null; } };
  const sample = async () => ({ t: Math.round((Date.now() - t0) / 60000), heap: await page.evaluate(() => Math.round(performance.memory.usedJSHeapSize / 1048576)), nodes: await page.evaluate(() => document.getElementsByTagName("*").length), rss: rss() });
  const pages = ["home", "calendar", "lists", "chores", "meals", "timer", "wordgame", "home"];
  const t0 = Date.now(), samples = [];
  await h.sleep(8000);
  samples.push(await sample());
  let round = 0;
  while (Date.now() - t0 < MIN * 60000) {
    round++;
    for (const p of pages) { await page.evaluate((c) => document.querySelector(c)?.click(), `.os-page-${p}`); await h.sleep(4000); }
    await page.evaluate(() => document.querySelector(".hd-add")?.click()); await h.sleep(1500);
    await page.evaluate(() => { const ed = MM.getModules().withClass("MMM-OpenSky-EventEditor")[0]; if (ed.mode) ed.closeModal(); });
    await page.evaluate(() => document.querySelector(".os-page-calendar")?.click()); await h.sleep(2000);
    await page.evaluate(() => document.querySelector(".os-view-agenda")?.click()); await h.sleep(2000);
    await page.evaluate(() => document.querySelector(".os-view-month")?.click()); await h.sleep(1000);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_LOOK", { theme: Math.random() < 0.5 ? "dark" : "light" }));
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_FRAME_MINUTES", 0.05));
    await h.sleep(20000);   // the frame comes on…
    await page.mouse.click(600, 500); await h.sleep(1000);   // …and a touch ends it
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_FRAME_MINUTES", 0));
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN")); await h.sleep(2000);
    await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close());
    if (round % 3 === 0) { const s = await sample(); samples.push(s); h.log(`sample ${JSON.stringify(s)}`); }
  }
  samples.push(await sample());
  h.log(`samples ${JSON.stringify(samples)}`);
  // growth: compare the average of the last third with the first third (after the first warm-up sample)
  const third = Math.max(1, Math.floor(samples.length / 3)), avg = (a, k) => a.reduce((x, s) => x + s[k], 0) / a.length;
  const early = samples.slice(1, 1 + third), late = samples.slice(-third);
  const g = (k) => (early.length && late.length ? avg(late, k) / avg(early, k) : 1);
  ok(`${MIN} min, ${round} rounds: page memory steady (late/early ${g("heap").toFixed(2)} < 1.5)`, g("heap") < 1.5, { early: avg(early, "heap"), late: avg(late, "heap") });
  ok(`elements steady (late/early ${g("nodes").toFixed(2)} < 1.2)`, g("nodes") < 1.2, { early: avg(early, "nodes"), late: avg(late, "nodes") });
  ok(`process memory steady (late/early ${g("rss").toFixed(2)} < 1.4)`, !samples[0].rss || g("rss") < 1.4, { early: avg(early, "rss"), late: avg(late, "rss") });
  ok("no page errors", !errors.length, errors.slice(0, 10));
  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.patchSettings = (s) => { s.pages = ["home", "calendar", "lists", "chores", "meals", "wordgame", "timer"]; s.locale = { ...(s.locale || {}), language: "es", locale: "es-ES" }; };
