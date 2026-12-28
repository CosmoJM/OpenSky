// Meals page: the week (Dinner + Lunch here), plan a meal by typing or from a saved meal, "remember" one with its
// ingredients, put the ingredients on Groceries (skips what's already there), move a meal (swap), clear it, edit saved
// meals, other weeks, today's dinner on Home's tile, the idle reset. Its own meals file, written before the app starts.
const fs = require("fs"), path = require("path");
const FILE = path.join(__dirname, "..", "out", "meals-scenario.test.json");
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return ymd(d); };
const T = at(0);
fs.writeFileSync(FILE, JSON.stringify({ version: 1, plan: { [T]: { dinner: { name: "Spaghetti", mealId: "m-spag-01" } } },
  saved: [{ id: "m-spag-01", name: "Spaghetti", ingredients: ["Pasta", "Tomato sauce", "Milk"] }, { id: "m-taco-01", name: "Tacos", ingredients: ["Tortillas", "Beef"] }] }));

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 30) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const cdp = await page.context().newCDPSession(page);
  const finger = async (sel, text) => {
    const c = await page.evaluate(([s, t]) => { const e = [...document.querySelectorAll(s)].find((x) => !t || x.textContent.trim() === t || x.textContent.includes(t)); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, [sel, text]);
    if (!c) throw new Error(`not found: ${sel} ${text || ""}`);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [c] }); await h.sleep(120);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await h.sleep(500);
  };
  const cell = (day, slot) => page.evaluate(([d, s]) => { const c = document.querySelector(`.ml-cell[data-day="${d}"][data-slot="${s}"]`); return c ? { set: c.classList.contains("set"), name: c.querySelector(".ml-name").textContent, ing: (c.querySelector(".ml-ing") || {}).textContent || "" } : null; }, [day, slot]);
  const saved = () => JSON.parse(fs.readFileSync(FILE, "utf8"));
  const groceries = () => page.evaluate(() => { const c = [...document.querySelectorAll(".hd-lists .lc-list")].find((x) => x.querySelector(".lc-list-title").textContent === "Groceries"); return c ? [...c.querySelectorAll(".lc-item-text")].map((x) => x.textContent) : null; });
  const tapCell = (day, slot) => finger(`.ml-cell[data-day="${day}"][data-slot="${slot}"]`);

  // Home: today's dinner on today's tile
  ok("Home: today's dinner on today's tile", await until(() => page.evaluate(() => /Spaghetti/.test((document.querySelector(".hd-day.hd-is-today .hd-meal") || {}).textContent || ""))));
  const g0 = await groceries();

  await h.tap(".os-page-meals"); await until(() => page.evaluate(() => document.querySelectorAll(".ml-day").length === 7)); await h.sleep(400);
  const g = await page.evaluate(() => ({ days: document.querySelectorAll(".ml-day").length, today: (document.querySelector(".ml-today .ml-day-head b") || {}).textContent, rows: [...document.querySelector(".ml-day").querySelectorAll(".ml-cell")].map((c) => c.dataset.slot) }));
  ok("the week: 7 days, today marked, Lunch and Dinner rows (in meal order)", g.days === 7 && g.today === "Today" && JSON.stringify(g.rows) === '["lunch","dinner"]', g);
  ok("a planned dinner shows its name and ingredient count", JSON.stringify(await cell(T, "dinner")) === '{"set":true,"name":"Spaghetti","ing":"3 ingredients"}', await cell(T, "dinner"));

  // type a new meal for tomorrow's dinner and remember it with ingredients
  // other days of the week on screen (tomorrow and the day after, or the days before when the week ends sooner)
  const shown = await page.evaluate(() => [...document.querySelectorAll('.ml-cell[data-slot="dinner"]')].map((c) => c.dataset.day));
  const near = (n) => (shown.includes(at(n)) ? at(n) : at(-n));
  const TOM = near(1);
  await tapCell(TOM, "dinner");
  await until(() => page.evaluate(() => !!document.querySelector(".ml-pop .os-pop-input")));
  ok("an empty slot: the meal box opens the keyboard", await until(() => page.evaluate(() => document.body.classList.contains("kb-open")), 12));
  await page.evaluate(() => { const i = document.querySelector(".ml-pop .os-pop-input"); i.value = "Chicken curry"; i.dispatchEvent(new Event("input")); });
  await finger(".ml-pop .ml-remember");
  await page.evaluate(() => { document.querySelector(".ml-pop .ml-ing-box").value = "Chicken\nCurry paste\nRice"; });
  await finger(".ml-pop .os-pop-btn", "Save");
  await until(async () => ((await cell(TOM, "dinner")) || {}).set);
  const s1 = saved();
  ok("typed + remembered: planned, and a saved meal with its 3 ingredients", (await cell(TOM, "dinner")).name === "Chicken curry" && s1.saved.some((m) => m.name === "Chicken curry" && m.ingredients.length === 3) && !(await page.evaluate(() => !!document.querySelector(".ml-pop"))), s1.saved.map((m) => m.name));

  // pick a saved meal for a lunch (typing narrows the list)
  const D2 = near(2);
  await tapCell(D2, "lunch");
  await until(() => page.evaluate(() => document.querySelectorAll(".ml-pop .ml-saved-chips .os-chip").length > 0));
  const allChips = await page.evaluate(() => [...document.querySelectorAll(".ml-saved-chips .os-chip")].map((b) => b.textContent));
  await page.evaluate(() => { const i = document.querySelector(".ml-pop .os-pop-input"); i.value = "ta"; i.dispatchEvent(new Event("input")); });
  const narrowed = await page.evaluate(() => [...document.querySelectorAll(".ml-saved-chips .os-chip")].map((b) => b.textContent));
  await finger(".ml-saved-chips .os-chip", "Tacos");
  await finger(".ml-pop .os-pop-btn", "Save");
  await until(async () => ((await cell(D2, "lunch")) || {}).set);
  ok("saved meals as one-tap chips; typing narrows them; picked → planned with its ingredients", allChips.length === 3 && JSON.stringify(narrowed) === '["Tacos"]' && (await cell(D2, "lunch")).ing === "2 ingredients", { allChips, narrowed });

  // ingredients → Groceries (Milk is already there)
  await tapCell(T, "dinner");
  await until(() => page.evaluate(() => [...document.querySelectorAll(".ml-pop .os-pop-btn")].some((b) => /Add to Groceries/.test(b.textContent))));
  await finger(".ml-pop .os-pop-btn", "Add to Groceries");
  const toast = await until(() => page.evaluate(() => { const t = document.querySelector(".os-toast.show"); return t && t.textContent; }), 40);
  const g1 = await until(async () => { const x = await groceries(); return x && x.includes("Tomato sauce") ? x : null; }, 40);
  ok("'Add to Groceries': the missing ingredients are added, what's already there is skipped", /2 added to Groceries \(1 already there\)/.test(toast || "") && g1 && g1.filter((x) => /milk/i.test(x)).length === 1 && g1.includes("Pasta"), { toast, before: g0, after: g1 });

  // move today's dinner to tomorrow: swaps
  await tapCell(T, "dinner");
  await until(() => page.evaluate(() => !!document.querySelector(".ml-pop .os-chip")));
  const tomShort = new Date(`${TOM}T12:00`).toLocaleDateString("en-US", { weekday: "short" });
  await finger(".ml-pop .os-chip", `${tomShort} (swap)`);
  await until(async () => (await cell(T, "dinner")).name === "Chicken curry");
  ok("Move to another day swaps the two dinners", (await cell(T, "dinner")).name === "Chicken curry" && (await cell(TOM, "dinner")).name === "Spaghetti");

  // clear
  await tapCell(D2, "lunch"); await until(() => page.evaluate(() => !!document.querySelector(".ml-pop")));
  await finger(".ml-pop .os-pop-btn", "Clear");
  await until(async () => !(await cell(D2, "lunch")).set);
  ok("Clear empties the slot (the saved meal stays)", !(await cell(D2, "lunch")).set && saved().saved.some((m) => m.name === "Tacos"));

  // an empty name isn't saved
  await tapCell(D2, "lunch"); await until(() => page.evaluate(() => !!document.querySelector(".ml-pop")));
  await finger(".ml-pop .os-pop-btn", "Save");
  ok("no name → a message, still open", await page.evaluate(() => /Type a meal/.test(document.querySelector(".ml-pop .os-pop-error").textContent) && !!document.querySelector(".ml-pop")));
  await finger(".ml-pop .os-pop-btn", "Cancel");

  // Saved meals: rename Tacos → Fish tacos (planned days follow); delete Chicken curry (its planned day keeps the name)
  await finger(".ml-saved"); await until(() => page.evaluate(() => document.querySelectorAll(".ml-saved-row").length === 3));
  await finger(".ml-saved-row", "Tacos");
  await until(() => page.evaluate(() => (document.querySelector(".ml-pop .os-pop-title") || {}).textContent === "Tacos"));
  await page.evaluate(() => { document.querySelector(".ml-pop .os-pop-input").value = "Fish tacos"; });
  await finger(".ml-pop .os-pop-btn", "Save");
  await until(() => page.evaluate(() => [...document.querySelectorAll(".ml-saved-row b")].some((b) => b.textContent === "Fish tacos")));
  await finger(".ml-saved-row", "Chicken curry");
  await until(() => page.evaluate(() => (document.querySelector(".ml-pop .os-pop-title") || {}).textContent === "Chicken curry"));
  await finger(".ml-pop .os-pop-btn", "Delete");
  await until(() => page.evaluate(() => document.querySelectorAll(".ml-saved-row").length === 2));
  const s2 = saved();
  ok("saved meals: rename, delete (the planned day keeps its name)", s2.saved.map((m) => m.name).sort().join() === "Fish tacos,Spaghetti" && (await cell(T, "dinner")).name === "Chicken curry", s2.saved.map((m) => m.name));
  await finger(".ml-pop .os-pop-btn", "Close");

  await h.shot("meals");
  // next week, then the idle reset
  await finger(".ml-next");
  await until(() => page.evaluate(() => !document.querySelector(".ml-today")));
  const nextWeek = await page.evaluate(() => !document.querySelector(".ml-this").classList.contains("on"));
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET")); await h.sleep(800);
  ok("next week, and the auto-return goes back to this week", nextWeek && await page.evaluate(() => !!document.querySelector(".ml-today") && document.querySelector(".ml-this").classList.contains("on")));

  // Home follows
  await h.tap(".os-page-home"); await h.sleep(800);
  // (Home shows today onward: Spaghetti's day is on it only when the test used a day after today — not on a week's last day)
  const spagOnHome = TOM > T;
  ok(`Home's tile follows (today: Chicken curry${spagOnHome ? ", and Spaghetti's day" : ""})`, await until(() => page.evaluate((both) => /Chicken curry/.test((document.querySelector(".hd-day.hd-is-today .hd-meal") || {}).textContent || "") &&
    (!both || [...document.querySelectorAll(".hd-day .hd-meal")].some((m) => /Spaghetti/.test(m.textContent))), spagOnHome)));
  await h.shot("meals-home");

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.env = { OPENSKY_MEALS: FILE };
module.exports.patchSettings = (s) => { s.pages = ["home", "calendar", "lists", "meals", "timer"]; s.meals = { slots: ["dinner", "lunch"], list: "groceries" }; };
