// Countdowns: "Count down to this" on an event, the pill sliding between countdowns (and a swipe), the list behind a
// tap on the pill (add with a name + date, remove), following a moved event and dropping a deleted one, and Settings.
const fs = require("fs"), path = require("path");
const FILE = path.join(__dirname, "..", "out", "countdowns.test.json");
const saved = () => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")).countdowns; } catch (e) { return []; } };

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, tries = 40) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(250); return fn(); };
  const pill = () => page.evaluate(() => { const p = document.querySelector(".hb-countdown"); return p ? { name: p.querySelector(".hb-cd-name").textContent, when: (p.querySelector(".hb-cd-when") || {}).textContent || "", dots: p.querySelectorAll(".hb-cd-dots i").length } : null; });
  // a day from today, as the page counts days (local midnight)
  const day = (n) => page.evaluate((n) => { const d = new Date(); d.setHours(10, 0, 0, 0); d.setDate(d.getDate() + n); return { ms: d.getTime(), ymd: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}` }; }, n);
  const header = (n, p) => page.evaluate(([n, p]) => MM.getModules().withClass("MMM-OpenSky-Header")[0].notificationReceived(n, p), [n, p]);

  await until(pill);
  const start = await pill();
  ok("no countdowns of our own yet: the pill shows the next holiday alone (no dots)", start && start.dots === 0, start);

  // 1. tap an event → Count down to this
  const d10 = await day(10);
  await page.evaluate((ms) => MM.getModules().withClass("MMM-OpenSky-Calendar")[0].sendNotification("CALENDAR_EVENT_CLICKED",
    { title: "Swim meet", calendarName: "Test Cal", startDate: ms, endDate: ms + 3600e3, allDay: false, location: "", description: "" }), d10.ms);
  await until(() => page.evaluate(() => !!document.querySelector(".event-countdown-btn")));
  const btn0 = await page.evaluate(() => document.querySelector(".event-countdown-btn").textContent);
  await h.tap(".event-countdown-btn");
  await until(() => saved().length === 1);
  await until(() => page.evaluate(() => /Counting down/.test(document.querySelector(".event-countdown-btn")?.textContent || "")));
  const c1 = saved()[0];
  ok("event popup: 'Count down to this' → saved with its day and its event; the button now says Counting down",
    /Count down to this/.test(btn0) && c1 && c1.name === "Swim meet" && c1.date === d10.ymd && c1.event && c1.event.calendar === "Test Cal" &&
    await page.evaluate(() => /Counting down/.test(document.querySelector(".event-countdown-btn").textContent)), c1);
  await h.shot("countdown-event");
  await page.evaluate(() => document.querySelector(".event-close-btn").click());

  // 2. the pill slides between the countdown and the holiday
  await until(async () => ((await pill()) || {}).dots === 2);
  const seen = new Set();
  for (let i = 0; i < 32 && seen.size < 2; i++) { seen.add((await pill()).name); await h.sleep(250); }
  ok("two things to count down to: dots, and the pill slides from one to the other by itself", (await pill()).dots === 2 && seen.has("Swim meet") && seen.size === 2, [...seen]);
  const before = (await pill()).name;
  const b = await h.box(".hb-countdown");
  await page.mouse.move(b.x + b.width - 20, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width - 140, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  await h.sleep(200);
  ok("a swipe moves to the other one (and doesn't open the list)", (await pill()).name !== before && !(await page.evaluate(() => !!document.querySelector(".hb-cdp-overlay"))), [before, (await pill()).name]);

  // 3. tap the pill → the list; add one with a name and a date
  await h.tap(".hb-countdown");
  await until(() => page.evaluate(() => !!document.querySelector(".hb-cdp-row")));
  const rows1 = await page.evaluate(() => [...document.querySelectorAll(".hb-cdp-name")].map((x) => x.textContent));
  await page.evaluate(() => document.querySelector(".hb-cdp-add").click());
  await until(() => page.evaluate(() => !!document.querySelector(".hb-cdp-name-in")));
  await page.evaluate(() => document.querySelector(".hb-cdp-save").click());
  const noName = await page.evaluate(() => document.querySelector(".os-toast")?.textContent || "");
  const d40 = await day(40);
  await page.fill(".hb-cdp-name-in", "Beach trip");
  await page.fill(".hb-cdp-date-in", d40.ymd);
  await h.shot("countdown-add");
  await page.evaluate(() => document.querySelector(".hb-cdp-save").click());
  await until(() => saved().length === 2);
  await until(() => page.evaluate(() => document.querySelectorAll(".hb-cdp-row").length === 2));
  ok("tap the pill: the list; + Add a countdown (a name is asked for first) → saved, listed, and a third dot",
    JSON.stringify(rows1) === '["Swim meet"]' && /name/i.test(noName) && saved().some((c) => c.name === "Beach trip" && c.date === d40.ymd && !c.event) &&
    (await page.evaluate(() => document.querySelectorAll(".hb-cdp-row").length)) === 2 && (await pill()).dots === 3, { rows1, noName });
  await h.shot("countdown-list");
  await page.evaluate(() => document.querySelector(".hb-cdp-x").click());

  // 4. the event moves in its calendar → the countdown follows; it's deleted → the countdown goes
  const d12 = await day(12), d30 = await day(30);
  await page.evaluate(([a, b]) => { const hd = MM.getModules().withClass("MMM-OpenSky-Header")[0];
    hd.notificationReceived("OPENSKY_CALENDAR_STATUS", { "Test Cal": "ok" });
    hd.notificationReceived("CALENDAR_EVENTS", [{ title: "Swim meet", calendarName: "Test Cal", startDate: String(a), endDate: String(a + 3600e3) }, { title: "Other", calendarName: "Test Cal", startDate: String(b) }]); }, [d12.ms, d30.ms]);
  await until(() => (saved().find((c) => c.name === "Swim meet") || {}).date === d12.ymd);
  ok("the event moved two days later in its calendar → the countdown follows", (saved().find((c) => c.name === "Swim meet") || {}).date === d12.ymd, saved());
  // a calendar that didn't load (no "ok") never takes a countdown away
  await page.evaluate((b) => { const hd = MM.getModules().withClass("MMM-OpenSky-Header")[0];
    hd.notificationReceived("OPENSKY_CALENDAR_STATUS", { "Test Cal": "Couldn't load" });
    hd.notificationReceived("CALENDAR_EVENTS", [{ title: "Other", calendarName: "Test Cal", startDate: String(b) }]); }, d30.ms);
  await h.sleep(800);
  const keptWhileBroken = saved().some((c) => c.name === "Swim meet");
  await page.evaluate((b) => { const hd = MM.getModules().withClass("MMM-OpenSky-Header")[0];
    hd.notificationReceived("OPENSKY_CALENDAR_STATUS", { "Test Cal": "ok" });
    hd.notificationReceived("CALENDAR_EVENTS", [{ title: "Other", calendarName: "Test Cal", startDate: String(b) }]); }, d30.ms);
  await until(() => !saved().some((c) => c.name === "Swim meet"));
  ok("deleted from its calendar → the countdown goes (but not while that calendar fails to load)", keptWhileBroken && !saved().some((c) => c.name === "Swim meet"), saved().map((c) => c.name));

  // 5. remove from the list: tap twice
  await h.tap(".hb-countdown");
  await until(() => page.evaluate(() => !!document.querySelector(".hb-cdp-remove")));
  await page.evaluate(() => document.querySelector(".hb-cdp-remove").click());
  const asks = await page.evaluate(() => document.querySelector(".hb-cdp-remove").textContent);
  const stillThere = saved().length === 1;
  await page.evaluate(() => document.querySelector(".hb-cdp-remove").click());
  await until(() => saved().length === 0);
  ok("Remove asks once more, then the countdown goes", /again/i.test(asks) && stillThere && saved().length === 0, asks);
  await page.evaluate(() => document.querySelector(".hb-cdp-x").click());
  await until(async () => ((await pill()) || {}).dots === 0);

  // 6. Settings lists them too, with Remove
  const d5 = await day(5);
  await header("OPENSKY_COUNTDOWN_ADD", { name: "Graduation", date: d5.ymd });
  await until(() => saved().length === 1);
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await until(() => page.evaluate(() => !!document.querySelector(".ost-cd-row")));
  const row = await page.evaluate(() => document.querySelector(".ost-cd-row").textContent.replace(/\s+/g, " ").trim());

  // how the pill moves on: effect, its speed, seconds on each — saved, shown at once, and timed as chosen
  const styleFile = () => { try { return JSON.parse(fs.readFileSync(FILE, "utf8")).style || {}; } catch (e) { return {}; } };
  const segBtn = (k, v) => page.evaluate(([k, v]) => document.querySelector(`[data-cdstyle="${k}"] button[data-v="${v}"]`).click(), [k, v]);
  const defaultsShown = await page.evaluate(() => [...document.querySelectorAll("[data-cdstyle] button.on")].map((b) => b.textContent));
  await segBtn("effect", "zoom");
  await until(() => styleFile().effect === "zoom");
  const previewed = await until(() => page.evaluate(() => !!document.querySelector(".hb-countdown .hb-cd-fx-zoom")), 20);
  await segBtn("effectSpeed", "slow");
  await until(() => styleFile().effectSpeed === "slow");
  await until(() => page.evaluate(() => getComputedStyle(document.querySelector(".hb-countdown")).getPropertyValue("--hb-cd-dur").trim() === "0.9s"), 20);
  const dur = await page.evaluate(() => getComputedStyle(document.querySelector(".hb-countdown")).getPropertyValue("--hb-cd-dur").trim());
  await segBtn("every", "3");
  await until(() => styleFile().every === 3);
  await h.shot("countdown-style");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET"));
  await h.sleep(500);
  const names3 = new Set();
  for (let i = 0; i < 18; i++) { names3.add((await pill()).name); await h.sleep(250); }   // 4.5 s: at least one turn at 3 s
  ok("Settings → Countdowns: effect, effect speed and seconds — saved, previewed on the pill, and used",
    JSON.stringify(defaultsShown) === '["6 sec","Slide","Normal"]' && previewed && dur === "0.9s" &&
    JSON.stringify(styleFile()) === '{"every":3,"effect":"zoom","effectSpeed":"slow"}' && names3.size === 2,
    { defaultsShown, previewed, dur, style: styleFile(), names3: [...names3] });
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await until(() => page.evaluate(() => !!document.querySelector(".ost-cd-row")));
  await page.evaluate(() => document.querySelector(".ost-cd-remove").click());
  await page.evaluate(() => document.querySelector(".ost-cd-remove").click());
  await until(() => saved().length === 0);
  ok("Settings → Countdowns lists them (name, date, days) and removes them", /Graduation/.test(row) && /5 days/.test(row) && saved().length === 0, row);
  await h.shot("countdown-settings");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET"));

  // 7. deleting an event on the screen takes its countdown with it (even the calendar's last event)
  const d3 = await day(3);
  await h.tap(".hd-add"); await h.sleep(400);
  await page.evaluate((d) => { const v = { "event-title": "Piano recital", "event-start-date": d, "event-start-time": "18:00", "event-end-date": d, "event-end-time": "19:00" };
    for (const [id, val] of Object.entries(v)) document.getElementById(id).value = val;
    [...document.querySelectorAll(".event-btn-primary")].pop().click(); }, d3.ymd);
  await until(async () => !!(await page.evaluate(() => [...document.querySelectorAll(".hd-week .hd-event")].some((p) => p.textContent.includes("Piano recital")))));
  await page.evaluate(() => [...document.querySelectorAll(".hd-week .hd-event")].find((p) => p.textContent.includes("Piano recital")).click());
  await until(() => page.evaluate(() => !!document.querySelector(".event-countdown-btn")));
  await h.tap(".event-countdown-btn");
  await until(() => saved().some((c) => c.name === "Piano recital"));
  const made = saved().find((c) => c.name === "Piano recital");
  await until(() => page.evaluate(() => /Counting down/.test(document.querySelector(".event-countdown-btn")?.textContent || "")));
  await h.tap(".event-delete-btn"); await h.sleep(300);
  await page.evaluate(() => document.querySelector(".event-btn-danger").click());
  await until(() => !saved().some((c) => c.name === "Piano recital"));
  ok("an event deleted on the screen takes its countdown with it", made && made.event && made.event.calendar === "Testers" && !saved().some((c) => c.name === "Piano recital"), saved());

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
