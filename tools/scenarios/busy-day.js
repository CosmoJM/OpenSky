// Busy days. Home: a full day shows what's still to come, not events that are over (issue #6), and catches up by itself
// when an event ends. Month view: the overflow pill says "+N more" (issue #8). The page's clock (Date.now) is set to
// fixed times today, so the result doesn't depend on when the test runs.
module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const clock = (hh, mm) => page.evaluate(([a, b]) => { const t = new Date(); t.setHours(a, b, 0, 0); Date.now = () => t.getTime(); }, [hh, mm]);
  const play = (list) => page.evaluate((l) => {
    const at = (hh) => { const t = new Date(); t.setHours(Math.floor(hh), (hh % 1) * 60, 0, 0); return t.getTime(); };
    const evs = l.map(([title, a, b]) => (a == null
      ? { title, startDate: String(at(0)), endDate: String(at(0) + 86400000), fullDayEvent: true, calendarName: "Family" }
      : { title, startDate: String(at(a)), endDate: String(at(b)), calendarName: "Family" }));
    MM.getModules().withClass("MMM-OpenSky-Home")[0].notificationReceived("CALENDAR_EVENTS", evs, { identifier: "busy_day" });
  }, list);
  const today = () => page.evaluate(() => { const t = document.querySelector(".hd-week .hd-is-today"); return {
    shown: [...t.querySelectorAll(".hd-event")].map((p) => p.querySelector(".hd-event-title").textContent + (p.classList.contains("passed") ? "*" : "")).join(),
    more: (t.querySelector(".hd-more") || {}).textContent || "", count: t.querySelector(".hd-day-count span").textContent }; });
  const same = (a, shown, more) => a.shown === shown && a.more === more;
  const DAY = [["A", 7, 8], ["B", 8, 9], ["C", 9, 10], ["D", 10, 11], ["E", 13, 14], ["F", 15, 16], ["G", 18, 19]];

  await clock(6, 0); await play(DAY);
  let t = await today();
  ok("early morning: the first three, +4 more (as before)", same(t, "A,B,C", "+4 more") && t.count === "7 events", t);
  await clock(12, 30); await play(DAY);
  t = await today();
  ok("12:30, four events over: the three still to come", same(t, "E,F,G", "+4 more") && t.count === "7 events", t);
  await clock(14, 30);
  for (let i = 0; i < 75 && (await today()).shown === "E,F,G"; i++) await h.sleep(1000);   // (checked once a minute)
  t = await today();
  ok("14:30: within a minute, by itself, the latest finished event fills the free place, in the day's order", same(t, "E*,F,G", "+4 more"), t);
  await clock(23, 0); await play(DAY);
  t = await today();
  ok("all over: the latest three", same(t, "E*,F*,G*", "+4 more"), t);
  await clock(12, 30); await play([["All day", null, null], ...DAY]);
  t = await today();
  ok("an all-day event isn't over before midnight: it stays first", same(t, "All day,E,F", "+5 more"), t);
  await play(DAY.slice(0, 4));
  t = await today();
  ok("a day that fits shows everything, finished ones too", same(t, "A*,B*,C*,D*", ""), t);
  await play([["Now", 12, 13], ["A", 7, 8], ["B", 8, 9], ["C", 9, 10], ["D", 10, 11]]);
  t = await today();
  ok("an event going on now isn't over", same(t, "C*,D*,Now", "+2 more"), t);
  await clock(12, 30); await play(DAY);
  await h.shot("busy-day-home");

  // month view: the same busy day, through the calendar module that feeds it
  await h.tap(".os-page-calendar"); await h.sleep(1500);
  await page.evaluate((l) => {
    const at = (hh) => { const x = new Date(); x.setHours(hh, 0, 0, 0); return x.getTime(); };
    const evs = l.map(([title, a, b]) => ({ title, startDate: String(at(a)), endDate: String(at(b)), calendarName: "Family", color: "", symbol: [] }));
    const m = MM.getModules().withClass("MMM-OpenSky-Calendars")[0];
    m.sendNotification("CALENDAR_EVENTS", evs);
  }, DAY);
  let pill = null;
  for (let i = 0; i < 30 && !pill; i++) {
    await h.sleep(500);
    pill = await page.evaluate(() => {
      const c = document.querySelector(".CX3 .cell.hasMore"); if (!c) return null;
      const a = getComputedStyle(c, "::after"); return { content: a.content, width: parseFloat(a.width), height: parseFloat(a.height), wrap: a.whiteSpace };
    });
  }
  ok("month view: the overflow pill reads \"+N more\" on one line and is wide enough", pill && /^"\+" counter\(more\) " more"$/.test(pill.content) && pill.width > 40 && pill.wrap === "nowrap", pill);
  await h.shot("busy-day-month");
  // only the first three events can be seen (the others used to show through in a fourth, half-cut row)
  const visible = () => page.evaluate(() => {
    const box = [...document.querySelectorAll(".CX3 .eventContainer")].find((c) => [...c.querySelectorAll(".event")].length >= 7);
    if (!box) return null;
    const b = box.getBoundingClientRect(), clipped = getComputedStyle(box).clipPath !== "none";
    return { clipped, seen: [...box.querySelectorAll(".event")].filter((e) => { const r = e.getBoundingClientRect(); return Math.min(r.bottom, b.bottom) - Math.max(r.top, b.top) > 1; }).map((e) => e.textContent.trim().slice(-1)).join("") };
  });
  let v = await visible();
  ok("month view: exactly three events show, no half-cut fourth row", v && v.clipped && v.seen === "ABC", v);
  // the same in a month with six weeks (shorter rows): the busy day moved to the 15th of the next such month
  const steps = await page.evaluate(() => { for (let n = 1; n < 24; n++) { const t = new Date(), f = new Date(t.getFullYear(), t.getMonth() + n, 1), days = new Date(f.getFullYear(), f.getMonth() + 1, 0).getDate(); if (Math.ceil((f.getDay() + days) / 7) === 6) return n; } return 0; });
  await page.evaluate(([l, n]) => {
    const at = (hh) => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth() + n, 15, hh).getTime(); };
    MM.getModules().withClass("MMM-OpenSky-Calendars")[0].sendNotification("CALENDAR_EVENTS", l.map(([title, a, b]) => ({ title, startDate: String(at(a)), endDate: String(at(b)), calendarName: "Family", color: "", symbol: [] })));
  }, [DAY, steps]);
  for (let i = 0; i < steps; i++) { await page.evaluate(() => { const b = [...document.querySelectorAll("button")].filter((x) => x.offsetParent && /next/i.test((x.getAttribute("aria-label") || "") + x.className)); b[b.length - 1].click(); }); await h.sleep(700); }
  v = null;
  for (let i = 0; i < 20 && !v; i++) { await h.sleep(500); v = await visible(); }
  const weeks = await page.evaluate(() => document.querySelectorAll(".CX3 .week").length);
  ok("…and in a six-week month", steps > 0 && weeks === 6 && v && v.clipped && v.seen === "ABC", { steps, weeks, ...v });
  await h.shot("busy-day-month6");

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.patchSettings = (s) => { s.calendar.sources = [{ name: "Family", type: "local", color: "blue" }]; s.calendar.holidays = "none"; };
