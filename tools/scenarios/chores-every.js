// Chores every 2–4 weeks (a viewer's question: "make chores repeat once every 2 weeks?"). Its own chores file: one chore
// every 2 weeks from this week, one from next week. The Chores page shows only this week's, with "Every 2 weeks" under
// it; a week ahead it's the other way round. The editor: Repeats + Starts (this week / next week / in N weeks), shown
// for an existing chore as saved, changed and saved again; a new chore every 3 weeks starting in 2 weeks.
const fs = require("fs"), path = require("path");
const FILE = path.join(__dirname, "..", "out", "chores-every.test.json");
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
// the first day of the week k weeks from now (the fixture's weeks start on firstDay)
const weekOf = (k, firstDay) => { const w = new Date(); w.setHours(12, 0, 0, 0); w.setDate(w.getDate() - ((w.getDay() - firstDay + 7) % 7) + 7 * k); return ymd(w); };
// the screen's week start isn't known before the app starts: a day in the middle of this week / next week works for both
const mid = (k) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + 7 * k); return ymd(d); };
fs.mkdirSync(path.dirname(FILE), { recursive: true });
fs.writeFileSync(FILE, JSON.stringify({ version: 1, chores: [
  { id: "c-bins-0001", name: "Wash the bins", who: "Mom", icon: "trash", days: [], time: "", stars: 2, every: 2, from: mid(0) },
  { id: "c-sheet-001", name: "Change sheets", who: "Kid", icon: "bed", days: [], weekly: true, time: "", stars: 3, every: 2, from: mid(1) },
  { id: "c-bed-00001", name: "Make the bed", who: "Kid", icon: "bed", days: [], time: "morning", stars: 1 }
], done: {}, rewards: {} }));

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 30) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const items = () => page.evaluate(() => [...document.querySelectorAll(".ch-item")].map((i) => ({ name: i.querySelector(".ch-name b").textContent, note: i.querySelector(".ch-name small").textContent })));
  const names = async () => (await items()).map((x) => x.name);
  const saved = () => JSON.parse(fs.readFileSync(FILE, "utf8")).chores;
  const chip = (t) => page.evaluate((t) => [...document.querySelectorAll(".ch-pop .os-chip")].find((b) => b.textContent === t).click(), t);
  const onChips = () => page.evaluate(() => [...document.querySelectorAll(".ch-pop .os-chip.on")].map((b) => b.textContent));
  const first = await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Chores")[0].config.firstDayOfWeek === 1 ? 1 : 0);

  await h.tap(".os-page-chores"); await until(() => page.evaluate(() => document.querySelectorAll(".ch-col").length > 0)); await h.sleep(500);
  const now = await items();
  const bins = now.find((x) => x.name === "Wash the bins");
  ok("this week: the chore from this week shows, with 'Every 2 weeks' under it; the one from next week doesn't", bins && /Every 2 weeks/.test(bins.note) && !now.some((x) => x.name === "Change sheets") && now.some((x) => x.name === "Make the bed"), now);
  await h.shot("chores-every-this-week");

  for (let i = 0; i < 7; i++) { await h.tap(".ch-next"); await h.sleep(150); }
  await until(async () => (await names()).includes("Change sheets"));
  const next = await items();
  const sheets = next.find((x) => x.name === "Change sheets");
  ok("a week ahead: the other way round (and the every-2-weeks once-a-week chore says both)", sheets && /Every 2 weeks/.test(sheets.note) && /Once this week/.test(sheets.note) && !next.some((x) => x.name === "Wash the bins"), next);

  // the editor shows it as saved: every 2 weeks, starting next week
  await h.tap(".ch-edit");
  await page.evaluate(() => [...document.querySelectorAll(".ch-item")].find((i) => i.textContent.includes("Change sheets")).click());
  await until(async () => (await onChips()).includes("Next week"));
  const shown = await onChips();
  ok("editing it: Repeats 'Every 2 weeks', Starts 'Next week'", shown.includes("Every 2 weeks") && shown.includes("Next week") && shown.includes("Once a week"), shown);
  await h.shot("chores-every-editor");
  await chip("This week");
  await page.evaluate(() => [...document.querySelectorAll(".ch-pop .os-pop-btn")].find((b) => b.textContent === "Save").click());
  await until(async () => !(await names()).includes("Change sheets"));
  const s1 = saved().find((x) => x.id === "c-sheet-001");
  ok("Starts → This week, saved: counted from this week's first day, gone from next week's list", s1.every === 2 && s1.from === weekOf(0, first) && !(await names()).includes("Change sheets"), s1);

  // a new chore: every 3 weeks, starting in 2 weeks
  await h.tap(".ch-add"); await until(() => page.evaluate(() => !!document.querySelector(".ch-pop .os-pop-input")));
  await page.evaluate(() => { document.querySelector(".ch-pop .os-pop-input").value = "Clean the fridge"; });
  ok("a new chore: Repeats 'Every week', no Starts", await page.evaluate(() => { const on = [...document.querySelectorAll(".ch-pop .os-chip.on")].map((b) => b.textContent); return on.includes("Every week") && !on.includes("This week"); }));
  await chip("Every 3 weeks");
  const starts = await page.evaluate(() => [...document.querySelectorAll(".ch-pop .os-chip")].map((b) => b.textContent).filter((t) => /week/.test(t) && !/^Every|^Once/.test(t)));
  await chip("In 2 weeks");
  await page.evaluate(() => [...document.querySelectorAll(".ch-pop .os-pop-btn")].find((b) => b.textContent === "Add").click());
  await until(() => saved().some((x) => x.name === "Clean the fridge"));
  const fr = saved().find((x) => x.name === "Clean the fridge");
  ok("Every 3 weeks → Starts offers this week, next week, in 2 weeks; saved every 3 from the week after next", JSON.stringify(starts) === '["This week","Next week","In 2 weeks"]' && fr && fr.every === 3 && fr.from === weekOf(2, first), { starts, fr });
  ok("…not on next week's list", !(await names()).includes("Clean the fridge"));

  // back to every week: the repeat fields go
  await page.evaluate(() => [...document.querySelectorAll(".ch-item")].find((i) => i.textContent.includes("Make the bed")).click());
  await until(() => page.evaluate(() => !!document.querySelector(".ch-pop .os-pop-input")));
  await h.sleep(600);
  await chip("Every 2 weeks"); await chip("Every week");
  await page.evaluate(() => [...document.querySelectorAll(".ch-pop .os-pop-btn")].find((b) => b.textContent === "Save").click());
  await until(async () => !(await page.evaluate(() => !!document.querySelector(".ch-pop"))));
  await h.sleep(800);
  const bed = saved().find((x) => x.id === "c-bed-00001");
  ok("Every 2 weeks then back to Every week: saved without a repeat", bed && !("every" in bed) && !("from" in bed), bed);
  await h.tap(".ch-edit");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET")); await h.sleep(800);

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.env = { OPENSKY_CHORES: FILE };
module.exports.patchSettings = (s) => { s.pages = ["home", "calendar", "lists", "chores", "timer"]; };
