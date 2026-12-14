// Agenda view (#5): Calendar page → Month | Agenda. Every event from today on, grouped by day, scrolls with a finger,
// draws more as you scroll, a tap opens the event, the idle reset goes back to the month.
// Its own on-device calendar (written before the app starts): a trip over 3 days, an evening event that ends after
// midnight, a past event, and something today with a place.
const fs = require("fs"), path = require("path");
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (days, h, m = 0) => { const d = new Date(); d.setDate(d.getDate() + days); d.setHours(h, m, 0, 0); return d; };
const CAL = path.join(__dirname, "..", "out", "agenda-calendar.test.json");
const ev = (title, start, end, allDay, location = "") => ({ uid: title.replace(/\W/g, ""), calendar: "Testers", title, start, end, allDay, description: "", location, updated: new Date().toISOString() });
fs.writeFileSync(CAL, JSON.stringify({ version: 1, events: [
  ev("Beach trip", ymd(at(2, 0)), ymd(at(4, 0)), true),                       // all day, 3 days (inclusive end)
  ev("Late movie", at(0, 22).toISOString(), at(1, 1).toISOString(), false),  // tonight → after midnight
  ev("Yesterday's lunch", at(-1, 12).toISOString(), at(-1, 13).toISOString(), false),
  ev("Piano recital", at(0, 23, 30).toISOString(), at(0, 23, 45).toISOString(), false, "Town hall")
] }));

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 30) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  for (let i = 0; i < 30 && !(await page.evaluate(() => document.querySelectorAll(".hd-week .hd-event").length)); i++) await h.sleep(500);
  await h.tap(".os-page-calendar"); await h.sleep(2500);
  ok("Calendar opens on the month, with a Month | Agenda switch", await page.evaluate(() => !!document.querySelector(".os-view-month.on") && !!document.querySelector(".os-view-agenda") && getComputedStyle(document.querySelector(".CX3")).visibility === "visible"));

  await h.tap(".os-view-agenda"); await h.sleep(800);
  const v = await page.evaluate(() => {
    const ag = document.querySelector(".os-agenda"), r = ag.getBoundingClientRect(), cx = document.querySelector(".CX3").getBoundingClientRect();
    const days = [...ag.querySelectorAll(".os-ag-day")].map((d) => ({ dow: d.querySelector(".os-ag-dow").textContent, evs: [...d.querySelectorAll(".os-ag-ev")].map((e) => [e.querySelector(".os-ag-time b").textContent, e.querySelector(".os-ag-time small").textContent, e.querySelector(".os-ag-name").textContent, e.querySelector(".os-ag-meta").textContent]) }));
    return { shown: !ag.hidden && r.width > 500, sameBox: Math.abs(r.left - cx.left) < 2 && Math.abs(r.width - cx.width) < 2, monthHidden: getComputedStyle(document.querySelector(".CX3")).visibility === "hidden", arrows: getComputedStyle(document.querySelector(".os-nav-prev")).display, days };
  });
  ok("Agenda covers the month view's place; the month arrows hide", v.shown && v.sameBox && v.monthHidden && v.arrows === "none", { shown: v.shown, sameBox: v.sameBox, arrows: v.arrows });
  const d0 = v.days[0] || { evs: [] }, d1 = v.days[1] || { evs: [] };
  const names0 = d0.evs.map((e) => e[2]);
  ok("first group is Today, in time order; yesterday's event isn't there", d0.dow === "Today" && names0.indexOf("Late movie") >= 0 && names0.indexOf("Late movie") < names0.indexOf("Piano recital") && !v.days.some((d) => d.evs.some((e) => e[2] === "Yesterday's lunch")), d0);
  const recital = d0.evs.find((e) => e[2] === "Piano recital");
  ok("an event shows its time, end time, place and calendar", recital && /11:30/.test(recital[0]) && /11:45/.test(recital[1]) && recital[3] === "Town hall · Testers", recital);
  const late1 = d1.evs.find((e) => e[2] === "Late movie");
  ok("an event past midnight: 'onwards' today, 'Until 1:00 AM' tomorrow (Tomorrow's group)", d1.dow === "Tomorrow" && late1 && late1[0] === "Until" && /1:00/.test(late1[1]) && d0.evs.find((e) => e[2] === "Late movie")[1] === "onwards", { d1 });
  const trip = v.days.filter((d) => d.evs.some((e) => e[2] === "Beach trip"));
  ok("a 3-day all-day event shows on each of its days, first in the day, 'All day'", trip.length === 3 && trip.every((d) => d.evs[0][2] === "Beach trip" && d.evs[0][0] === "All day"), trip.map((d) => d.dow));
  const weekday = v.days.slice(2).every((d) => !/^(Today|Tomorrow)$/.test(d.dow));
  ok("days without events are skipped; later days are named by weekday", weekday && v.days.length >= 10, v.days.slice(0, 6).map((d) => d.dow));

  // colors: the same palette as everywhere (Soccer practice = Family calendar = pink bar)
  const soccer = await page.evaluate(() => { const e = [...document.querySelectorAll(".os-ag-ev")].find((x) => x.textContent.includes("Soccer practice")); return e && getComputedStyle(e).borderLeftColor; });
  ok("event colors match the calendar's color (Family = pink)", soccer === "rgb(221, 79, 152)", soccer);

  // scroll with a finger: more days are drawn
  const cdp = await page.context().newCDPSession(page);
  const before = await page.evaluate(() => document.querySelectorAll(".os-ag-day").length);
  const L = await page.evaluate(() => { const r = document.querySelector(".os-ag-list").getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height - 60 }; });
  for (let k = 0; k < 4; k++) {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: L.x, y: L.y }] });
    for (let i = 1; i <= 10; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: L.x, y: L.y - i * 60 }] }); await h.sleep(16); }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await h.sleep(500);
  }
  const after = await page.evaluate(() => ({ n: document.querySelectorAll(".os-ag-day").length, top: document.querySelector(".os-ag-list").scrollTop, head: getComputedStyle(document.querySelector(".os-ag-head")).position }));
  ok("a finger drag scrolls it and later days get drawn (day headers stay on top)", after.top > 500 && after.n > before && after.head === "sticky", { before, after });

  // Today → back to the top (tapped while the list may still be coasting from the last fling)
  await h.tap(".os-nav-today"); await h.sleep(1500);
  ok("Today scrolls back to the top", (await page.evaluate(() => document.querySelector(".os-ag-list").scrollTop)) === 0);

  // a tap opens the event in the editor
  await page.evaluate(() => [...document.querySelectorAll(".os-ag-ev")].find((x) => x.textContent.includes("Piano recital")).click());
  await until(() => page.evaluate(() => !!document.querySelector(".calendar-editor-modal")));
  const modal = await page.evaluate(() => { const m = document.querySelector(".calendar-editor-modal"); return m && { title: m.querySelector("h2").textContent, edit: !!m.querySelector(".event-edit-btn") }; });
  ok("tapping an event opens it (its own event: editable)", modal && modal.title === "Piano recital" && modal.edit, modal);
  await h.shot("agenda");
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-EventEditor")[0].closeModal()); await h.sleep(300);

  // a change shows up at once (event added from the editor)
  await h.tap(".os-nav-add"); await h.sleep(900);
  await page.evaluate(() => { document.getElementById("event-title").value = "Added just now"; const t = new Date(), k = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, "0")}-${String(t.getDate()).padStart(2, "0")}`; document.getElementById("event-start-date").value = k; document.getElementById("event-end-date").value = k; document.getElementById("event-start-time").value = "23:50"; document.getElementById("event-end-time").value = "23:55"; [...document.querySelectorAll(".event-btn-primary")].pop().click(); });
  const added = await until(() => page.evaluate(() => [...document.querySelectorAll(".os-ag-today .os-ag-name")].some((x) => x.textContent === "Added just now")));
  ok("an event added on the screen appears in today's group at once, the agenda still showing", added && await page.evaluate(() => !document.querySelector(".os-agenda").hidden));

  // the idle reset goes back to the month
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET")); await h.sleep(500);
  ok("the auto-return goes back to the month view", await page.evaluate(() => document.querySelector(".os-agenda").hidden && getComputedStyle(document.querySelector(".CX3")).visibility === "visible" && !!document.querySelector(".os-view-month.on")));

  const f = Object.entries(R).filter(([, x]) => !x).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.env = { OPENSKY_LOCAL_CALENDAR: CAL };
