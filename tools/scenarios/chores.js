// Chores page: a column per person (fixture profiles Mom + Kid) and "Anyone"; tick off with a finger (stars), tap
// again to undo, an "anyone" chore asks who did it, a reward reached celebrates, Edit adds / changes / deletes chores
// and sets rewards, other days, and the idle reset. Its own chores file, written before the app starts.
const fs = require("fs"), path = require("path");
const FILE = path.join(__dirname, "..", "out", "chores-scenario.test.json");
const today = new Date().getDay(), other = (today + 3) % 7;
fs.writeFileSync(FILE, JSON.stringify({ version: 1, chores: [
  { id: "c-bed-0001", name: "Make the bed", who: "Kid", icon: "bed", days: [], time: "morning", stars: 2 },
  { id: "c-teeth-001", name: "Brush teeth", who: "Kid", icon: "teeth", days: [], time: "evening", stars: 1 },
  { id: "c-trash-001", name: "Trash out", who: "Mom", icon: "trash", days: [today], time: "", stars: 1 },
  { id: "c-plant-001", name: "Water plants", who: "Mom", icon: "plant", days: [other], time: "", stars: 1 },
  { id: "c-bath-0001", name: "Clean bathroom", who: "Mom", icon: "shower", days: [], weekly: true, time: "", stars: 3 },
  { id: "c-dish-0001", name: "Dishes", who: "", icon: "dishes", days: [], time: "evening", stars: 1 }
], done: {}, rewards: { Kid: { goal: 3, text: "Movie night" } } }));

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 30) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const cdp = await page.context().newCDPSession(page);
  const finger = async (sel, text) => {
    const c = await page.evaluate(([s, t]) => { const e = [...document.querySelectorAll(s)].find((x) => !t || x.textContent.includes(t)); if (!e) return null; e.scrollIntoView({ block: "nearest" }); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, [sel, text]);
    if (!c) throw new Error(`not found: ${sel} ${text || ""}`);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [c] }); await h.sleep(120);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await h.sleep(500);
  };
  const cols = () => page.evaluate(() => [...document.querySelectorAll(".ch-col")].map((c) => ({ who: c.querySelector(".ch-who b").textContent, stars: Number(c.querySelector(".ch-stars b").textContent),
    items: [...c.querySelectorAll(".ch-item")].map((i) => (i.classList.contains("done") ? "✓" : "") + i.querySelector(".ch-name b").textContent), times: [...c.querySelectorAll(".ch-time")].map((t) => t.textContent), reward: (c.querySelector(".ch-reward") || {}).textContent || "" })));
  const col = (all, who) => all.find((c) => c.who === who) || { items: [], stars: -1 };
  const saved = () => JSON.parse(fs.readFileSync(FILE, "utf8"));

  ok("Chores is in the sidebar", await page.evaluate(() => !!document.querySelector(".os-page-chores")));
  const homeChores = () => page.evaluate(() => { const t = document.querySelector(".hd-is-today .hd-chores"); return t ? { n: [...t.querySelectorAll(".hd-chore-n")].map((x) => x.textContent).join(","), done: t.classList.contains("hd-chores-done"), title: t.title, onlyToday: document.querySelectorAll(".hd-chores").length } : null; });
  await until(async () => !!(await homeChores()));
  const hc = await homeChores();
  ok("Home: today's tile shows the chores left (Mom 2, Kid 2, Anyone 1: three people, so one total), on today only", hc && hc.n === "5" && hc.onlyToday === 1 && /5 chores left today/.test(hc.title), hc);
  await h.shot("chores-home");
  await h.tap(".os-page-chores"); await until(() => page.evaluate(() => document.querySelectorAll(".ch-col").length > 0)); await h.sleep(500);
  let c = await cols();
  ok("a column per person in profile order, then Anyone", JSON.stringify(c.map((x) => x.who)) === '["Mom","Kid","Anyone"]', c.map((x) => x.who));
  ok("today's chores only (Mom: trash today + the weekly bathroom, not the plants on another day)", JSON.stringify(col(c, "Mom").items.sort()) === '["Clean bathroom","Trash out"]', col(c, "Mom").items);
  ok("Kid's chores by time of day, with headings", JSON.stringify(col(c, "Kid").items) === '["Make the bed","Brush teeth"]' && JSON.stringify(col(c, "Kid").times) === '["Morning","Evening"]', col(c, "Kid"));
  ok("a reward goal shows how many stars are left", /3 more for Movie night/.test(col(c, "Kid").reward), col(c, "Kid").reward);

  // tick with a finger, then undo by tapping again
  await finger(".ch-item", "Make the bed");
  await until(async () => col(await cols(), "Kid").stars === 2);
  c = await cols();
  ok("a finger tap ticks it off: done, 2 stars for Kid, saved on the Pi", col(c, "Kid").items[0] === "✓Make the bed" && col(c, "Kid").stars === 2 && Object.values(saved().done)[0]["c-bed-0001"].by === "Kid", col(c, "Kid"));
  await until(async () => (await homeChores())?.n === "4");
  ok("…and Home's count follows at once (4 left)", (await homeChores())?.n === "4", await homeChores());
  await finger(".ch-item", "Make the bed");
  await until(async () => col(await cols(), "Kid").stars === 0);
  ok("tapping it again undoes it", col(await cols(), "Kid").items[0] === "Make the bed" && !Object.keys(saved().done).length);

  // an "anyone" chore asks who did it
  await finger(".ch-item", "Dishes");
  await until(() => page.evaluate(() => !!document.querySelector(".ch-pop .ch-who-chips")));
  const asked = await page.evaluate(() => [...document.querySelectorAll(".ch-who-chips .os-chip")].map((b) => b.textContent));
  await finger(".ch-who-chips .os-chip", "Kid");
  await until(async () => col(await cols(), "Kid").stars === 1);
  c = await cols();
  ok("an 'anyone' chore asks who did it (people as buttons); Kid gets the star, it says 'by Kid'", JSON.stringify(asked) === '["Mom","Kid"]' && col(c, "Kid").stars === 1 && await page.evaluate(() => [...document.querySelectorAll(".ch-anyone .ch-item")].some((i) => /by Kid/.test(i.textContent))), { asked, kid: col(c, "Kid") });

  // reward reached: Kid 1 + bed 2 = 3 → the full-screen celebration
  await page.evaluate(() => {   // count the notes (the harness is muted)
    window.__notes = 0;
    const make = AudioContext.prototype.createOscillator;
    AudioContext.prototype.createOscillator = function () { window.__notes++; return make.call(this); };
  });
  const party = () => page.evaluate(() => { const p = document.querySelector(".ch-party:not(.out)"); if (!p) return null;
    const r = p.getBoundingClientRect(), k = p.querySelector(".ch-party-card").getBoundingClientRect(), t = (s) => p.querySelector(s).textContent, at = document.elementFromPoint(innerWidth / 2, innerHeight - 10);
    return { who: t(".ch-party-who"), earned: t(".ch-party-earned"), reward: t(".ch-party-reward"), stars: t(".ch-party-star span"), full: r.width >= innerWidth - 1 && r.height >= innerHeight - 1 && !!at.closest(".ch-party"), fits: k.left >= 0 && k.right <= innerWidth && k.top >= 0 && k.bottom <= innerHeight, notes: window.__notes }; });
  const kid = (by) => page.evaluate((n) => { const m = MM.getModules().withClass("MMM-OpenSky-Chores")[0]; m.sendSocketNotification("OS_CH_TOGGLE", { day: m.ymd(new Date()), id: "c-bed-0001", by: n }); }, by);
  const sb = (n, p) => page.evaluate(([a, b]) => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification(a, b), [n, p]);
  const stars = (n) => until(async () => col(await cols(), "Kid").stars === n);
  const tickLook = () => page.evaluate(() => { const r = [...document.styleSheets].flatMap((s) => { try { return [...s.cssRules]; } catch (e) { return []; } }).filter((x) => x.type === CSSRule.KEYFRAMES_RULE).map((x) => x.name).filter((n) => n.startsWith("ch-")); return r.length === new Set(r).size; });
  await finger(".ch-item", "Make the bed");
  await until(party); await h.sleep(1400);
  let p = await party();
  c = await cols();
  ok("reaching the goal fills the screen: the name, the stars and the reward; 'Earned: Movie night!' in the column", p && p.who === "Kid" && p.reward === "Movie night" && p.stars === "3" && p.earned === "Reward earned!" && p.full && p.fits && /Earned: Movie night/.test(col(c, "Kid").reward), p);
  ok("…with a fanfare", p && p.notes === 5, p && p.notes);
  ok("the celebration's animations don't replace the tick's (no name used twice)", await tickLook());
  await h.shot("chores-party");
  await finger(".ch-party");
  await until(async () => !(await page.evaluate(() => document.querySelector(".ch-party"))));
  ok("a tap closes it", !(await page.evaluate(() => document.querySelector(".ch-party"))));
  await h.shot("chores");
  // from another screen, while this one shows Home, with its sound off (Docker: each screen's own volume)
  await kid(""); await stars(1);
  await h.tap(".os-page-home"); await sb("OPENSKY_VOLUME", { volume: 0, local: true }); await h.sleep(600);
  await kid(""); await until(party); await h.sleep(300);
  p = await party();
  ok("on any page (here Home); silent when this screen's volume is 0", p && p.full && p.notes === 5, p);
  await until(async () => !(await page.evaluate(() => document.querySelector(".ch-party"))), 40);
  ok("it closes by itself", !(await page.evaluate(() => document.querySelector(".ch-party"))));
  await sb("OPENSKY_VOLUME", { volume: 60, local: true });
  // asleep: dark and quiet
  await kid(""); await stars(1); await sb("OPENSKY_SCREEN_SLEEP", true); await h.sleep(200);
  await kid(""); await stars(3); await h.sleep(500);
  ok("a sleeping screen stays dark and quiet", !(await party()) && await page.evaluate(() => window.__notes) === 5);
  await sb("OPENSKY_SCREEN_SLEEP", false);
  // the longest name and reward the forms take still fit
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Chores")[0].party("Maximiliana-Alexandra Montgomery", "An afternoon at the trampoline park with two friends and pizza", 125)); await h.sleep(1400);
  p = await party();
  ok("a long name and reward fit on the screen", p && p.fits, p);
  await h.shot("chores-party-long");
  await page.evaluate(() => document.querySelector(".ch-party").remove());
  await h.tap(".os-page-chores"); await h.sleep(800);

  // Edit → Add a chore (typed with the on-screen keyboard's text box), for Kid, some days (today), evening
  await finger(".ch-edit");
  ok("Edit: pencils on the chores and an 'Add a chore' button", await page.evaluate(() => !document.querySelector(".ch-add").hidden && document.querySelectorAll(".ch-pencil").length > 3));
  await finger(".ch-add");
  await until(() => page.evaluate(() => !!document.querySelector(".ch-pop .os-pop-input")));
  ok("the name box opens the on-screen keyboard", await until(() => page.evaluate(() => document.body.classList.contains("kb-open")), 12));
  await page.evaluate(() => { const i = document.querySelector(".ch-pop .os-pop-input"); i.value = "Feed the cat"; });
  await page.evaluate(() => [...document.querySelectorAll(".ch-pop .os-chip")].find((b) => b.textContent === "Kid").click());
  await page.evaluate(() => document.querySelector('.ch-icon-opt[data-icon="pet"]').click());
  await page.evaluate(() => [...document.querySelectorAll(".ch-pop .os-chip")].find((b) => b.textContent === "Some days").click());
  const todayShort = new Date().toLocaleDateString("en-US", { weekday: "short" });
  await page.evaluate((d) => [...document.querySelectorAll(".ch-pop .os-chip")].find((b) => b.textContent === d).click(), todayShort);
  await page.evaluate(() => [...document.querySelectorAll(".ch-pop .os-chip")].find((b) => b.textContent === "Evening").click());
  await finger(".ch-pop .os-pop-btn", "Add");
  await until(async () => col(await cols(), "Kid").items.includes("Feed the cat"));
  const feed = saved().chores.find((x) => x.name === "Feed the cat");
  ok("added: in Kid's column (evening), saved with its day, icon and time", feed && feed.who === "Kid" && feed.icon === "pet" && JSON.stringify(feed.days) === `[${new Date().getDay()}]` && feed.time === "evening" && !(await page.evaluate(() => !!document.querySelector(".ch-pop"))), feed);

  // a chore without a name isn't saved
  await finger(".ch-add"); await until(() => page.evaluate(() => !!document.querySelector(".ch-pop")));
  await finger(".ch-pop .os-pop-btn", "Add");
  ok("no name → 'Please give the chore a name', still open", await page.evaluate(() => /name/.test(document.querySelector(".ch-pop .os-pop-error").textContent) && !!document.querySelector(".ch-pop")));
  await finger(".ch-pop .os-pop-btn", "Cancel");

  // change one: its days come from the Pi (Mom's trash: some days)
  await finger(".ch-item", "Trash out");
  await until(() => page.evaluate(() => !!document.querySelector(".ch-pop .os-pop-input")));
  await h.sleep(500);
  const mode = await page.evaluate(() => [...document.querySelectorAll(".ch-pop .os-chip.on")].map((b) => b.textContent));
  ok("Change: the form shows the chore as saved (Mom, Some days + today)", mode.includes("Mom") && mode.includes("Some days") && mode.includes(new Date().toLocaleDateString("en-US", { weekday: "short" })), mode);
  await page.evaluate(() => { document.querySelector(".ch-pop .os-pop-input").value = "Trash and recycling"; });
  await finger(".ch-pop .os-pop-btn", "Save");
  await until(async () => col(await cols(), "Mom").items.includes("Trash and recycling"));
  ok("renamed and saved", saved().chores.some((x) => x.id === "c-trash-001" && x.name === "Trash and recycling"));

  // delete (asks first)
  await finger(".ch-item", "Brush teeth");
  await until(() => page.evaluate(() => !!document.querySelector(".ch-pop .os-pop-input")));
  await finger(".ch-pop .os-pop-btn", "Delete");
  await until(() => page.evaluate(() => /Delete/.test((document.querySelector(".ch-pop .os-pop-title") || {}).textContent || "")));
  await finger(".ch-pop .os-pop-btn.primary", "Delete");
  await until(async () => !col(await cols(), "Kid").items.some((x) => /Brush teeth/.test(x)));
  ok("Delete asks first, then it's gone", !saved().chores.some((x) => x.name === "Brush teeth"));

  // reward: Mom gets one
  await finger(".ch-col-head", "Mom");
  await until(() => page.evaluate(() => !!document.querySelector(".ch-pop .ch-stepper")));
  await finger(".ch-pop .ch-plus"); await finger(".ch-pop .ch-plus");
  await page.evaluate(() => { document.querySelector(".ch-pop .os-pop-input").value = "Spa day"; });
  await finger(".ch-pop .os-pop-btn", "Save");
  await until(async () => /Spa day/.test(col(await cols(), "Mom").reward));
  ok("a reward for Mom: 30 stars → Spa day", JSON.stringify(saved().rewards.Mom) === '{"goal":30,"text":"Spa day"}', saved().rewards);

  // other days: yesterday, tick something there, then Today
  await finger(".ch-edit");   // (Done)
  await finger(".ch-prev");
  await until(() => page.evaluate(() => document.querySelector(".ch-date").classList.contains("ch-other-day")));
  await h.sleep(500);
  c = await cols();
  ok("the day before: its own chores, none ticked", !col(c, "Kid").items.some((x) => x.startsWith("✓")) && col(c, "Kid").items.includes("Make the bed"), col(c, "Kid").items);
  await finger(".ch-item", "Make the bed");
  await until(async () => (await cols()).find((x) => x.who === "Kid").items.includes("✓Make the bed"));
  const y = new Date(); y.setDate(y.getDate() - 1);
  const yk = `${y.getFullYear()}-${String(y.getMonth() + 1).padStart(2, "0")}-${String(y.getDate()).padStart(2, "0")}`;
  ok("ticked for yesterday (saved under yesterday's date)", !!(saved().done[yk] && saved().done[yk]["c-bed-0001"]));

  // the idle reset: back to today, edit off, popups closed
  await finger(".ch-edit");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET")); await h.sleep(800);
  ok("the auto-return: back to today, not editing", await page.evaluate(() => !document.querySelector(".ch-date").classList.contains("ch-other-day") && !document.querySelector(".ch-edit").classList.contains("on") && document.querySelector(".ch-add").hidden));

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.env = { OPENSKY_CHORES: FILE };
module.exports.patchSettings = (s) => { s.pages = ["home", "calendar", "lists", "chores", "timer"]; };
