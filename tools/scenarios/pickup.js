// Curbside pickup set up like the trash day (#30): recycling with glass / cardboard weeks taking turns shows a bottle
// or a box on Home; recycling on its own day; yard waste; a pickup calendar that says "glass" / "cardboard";
// and the screen's Settings panel saving the Recycling / Yard waste rows to opensky.json.
const fs = require("fs"), path = require("path");
const OUT = path.join(__dirname, "..", "out");

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 40) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const settings = () => JSON.parse(fs.readFileSync(path.join(OUT, "opensky.test.json"), "utf8"));
  // the 7 day tiles' icons, and what the schedule engine says for the same days
  const tiles = () => page.evaluate(() => [...document.querySelectorAll(".hd-week .hd-day:not(.hd-nextweek)")].map((t) =>
    ["trash", "recycle", "glass", "box", "yard"].filter((k) => t.querySelector(`.hd-pickup-${k}`)).join("+")));
  const engine = () => page.evaluate(() => [...Array(7)].map((_, i) => {
    const d = new Date(); d.setDate(d.getDate() + i);
    const c = window.OpenSkyPickup.collectionsOn(d, MM.getModules().withClass("MMM-OpenSky-Home")[0].config.pickup);
    return [c.trash && "trash", c.recycling && (c.recyclingKind === "glass" ? "glass" : c.recyclingKind === "mixed" ? "box" : "recycle"), c.yard && "yard"].filter(Boolean).join("+");
  }));
  // set a schedule on the running screen (the same shape config.js builds from opensky.json)
  const use = (pickup) => page.evaluate((p) => { const m = MM.getModules().withClass("MMM-OpenSky-Home")[0]; m.config.pickup = p; m.renderCalendar(); }, pickup);
  const ymdIn = (dd) => { const d = new Date(); d.setDate(d.getDate() + dd); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
  const wd = (dd) => { const d = new Date(); d.setDate(d.getDate() + dd); return ((d.getDay() + 6) % 7) + 1; };   // Mon=1…Sun=7
  // a weekday 1–3 days from now (so it's on this week's tiles), and the trash day another weekday
  let k = 1; while (wd(k) > 5) k++;
  const rDay = wd(k), tDay = rDay === 1 ? 2 : 1;

  await h.sleep(1500);
  await use({ trashDay: tDay, recycling: { every: 1, day: rDay, alternate: true, firstDate: ymdIn(k) }, holidays: [] });
  let t = await tiles(), e = await engine();
  ok("glass week: a bottle on the recycling day (not the recycle arrows), on its own day apart from the trash", t[k] === "glass" && JSON.stringify(t) === JSON.stringify(e), { tiles: t, engine: e });
  await use({ trashDay: tDay, recycling: { every: 1, day: rDay, alternate: true, firstDate: ymdIn(k - 7) }, holidays: [] });
  t = await tiles(); e = await engine();
  ok("the week after: a box (cardboard, tins & plastic)", t[k] === "box" && JSON.stringify(t) === JSON.stringify(e), { tiles: t, engine: e });
  const title = await page.evaluate(() => document.querySelector(".hd-pickup-box")?.getAttribute("title"));
  ok("the box says what it is", title === "Recycling: cardboard, tins & plastic", title);
  await use({ trashDay: rDay, holidays: [] });
  t = await tiles();
  ok("just a trash day (as before): one trash can, recycling with it", t[k] === "trash" && t.filter(Boolean).length === 1, t);
  await use({ trashDay: rDay, recycling: { every: 0 }, yardWaste: { day: "after", every: 1, months: [1, 12] }, holidays: [] });
  t = await tiles(); e = await engine();
  ok("no recycling + yard waste the day after the trash", t[k] === "trash" && t.some((x) => x === "yard") && JSON.stringify(t) === JSON.stringify(e), { tiles: t, engine: e });

  // a pickup calendar that names the kind
  await use(null);
  await page.evaluate(() => {
    const n = new Date(); const at = (dd) => String(new Date(n.getFullYear(), n.getMonth(), n.getDate() + dd).getTime());
    MM.getModules().withClass("MMM-OpenSky-Home")[0].notificationReceived("OPENSKY_PICKUP_EVENTS", [
      { title: "Glass recycling", startDate: at(2), fullDayEvent: true }, { title: "Cardboard & Tins", startDate: at(3), fullDayEvent: true }, { title: "Rubbish", startDate: at(3), fullDayEvent: true }]);
  });
  await h.sleep(500);
  t = await tiles();
  const bx = await page.evaluate(() => { const r = document.querySelectorAll(".hd-week .hd-day")[2].getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width * 2 + 16, height: 90 }; });
  await page.screenshot({ path: path.join(OUT, "pickup-icons.png"), clip: bx });
  ok("from a pickup calendar: 'Glass recycling' → bottle; 'Cardboard & Tins' → box, with 'Rubbish' → trash", t[2] === "glass" && t[3] === "trash+box", t);

  // the screen's Settings panel: Recycling / Yard waste rows next to Trash day
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await until(() => page.evaluate(() => !!document.querySelector('[data-pref="recyclingDay"]')));
  const pickSel = (pref, v) => page.evaluate(([p, val]) => { const s = document.querySelector(`[data-pref="${p}"]`); s.value = val; s.dispatchEvent(new Event("change", { bubbles: true })); }, [pref, v]);
  await pickSel("trashDay", "monday"); await h.sleep(800);
  await pickSel("recyclingDay", "wednesday"); await h.sleep(800);
  await pickSel("yardDay", "after"); await h.sleep(800);
  let S = settings();
  ok("Settings panel: Recycling Wednesday, Yard waste the day after trash → opensky.json", S.pickup.trashDay === "monday" && S.pickup.recycling?.day === "wednesday" && S.pickup.yardWaste?.day === "after" && S.pickup.yardWaste.every === 1, S.pickup);
  await until(() => page.evaluate(() => !!document.querySelector('[data-pref="recyclingDay"]')));
  await pickSel("recyclingDay", "none"); await h.sleep(800);
  await pickSel("yardDay", ""); await h.sleep(800);
  S = settings();
  ok("…No recycling icon, No yard waste", S.pickup.recycling?.every === 0 && !S.pickup.yardWaste, S.pickup);
  await until(() => page.evaluate(() => !!document.querySelector('[data-pref="recyclingDay"]')));
  await pickSel("recyclingDay", "same"); await h.sleep(800);
  await until(() => page.evaluate(() => !!document.querySelector('[data-pref="yardDay"]')));
  await pickSel("yardDay", "after"); await h.sleep(800);
  await h.sleep(300); S = settings();
  ok("…back to 'With the trash': no recycling settings left over", !S.pickup.recycling && S.pickup.yardWaste?.day === "after", S.pickup);
  await page.evaluate(() => document.querySelector('[data-pref="trashDay"]').closest(".ost-row").scrollIntoView({ block: "center" })); await h.sleep(300);
  await h.shot("pickup-settings");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close());

  const f = Object.entries(R).filter(([, v]) => !v).map(([x]) => x);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.patchSettings = (s) => { s.pickup = { trashDay: "monday" }; };
