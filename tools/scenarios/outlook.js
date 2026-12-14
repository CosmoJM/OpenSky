// Outlook / Microsoft 365 calendars on the screen (against a fake Microsoft): events show with the family's, the event
// editor adds, edits and deletes in Outlook, a view-only calendar can't be changed, and Microsoft's replacement
// sign-in token is saved (secrets.json) when the access is renewed.
const http = require("http"), fs = require("fs"), path = require("path");
const PORT = 8097;
const day = (dd, h, m = 0) => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() + dd, h, m); };
const gt = (d) => d.toISOString().replace(/\.\d{3}Z$/, ".0000000");
const store = { fam: [{ id: "o1", subject: "Work offsite", start: { dateTime: gt(day(1, 13)), timeZone: "UTC" }, end: { dateTime: gt(day(1, 15)), timeZone: "UTC" }, isAllDay: false, type: "singleInstance" }],
  bd: [{ id: "b1", subject: "Grandpa's birthday", start: { dateTime: gt(new Date(Date.UTC(day(2, 0).getFullYear(), day(2, 0).getMonth(), day(2, 0).getDate()))), timeZone: "UTC" }, end: { dateTime: gt(new Date(Date.UTC(day(3, 0).getFullYear(), day(3, 0).getMonth(), day(3, 0).getDate()))), timeZone: "UTC" }, isAllDay: true, type: "singleInstance" }] };
let next = 10, rt = 0;
const fake = http.createServer((req, res) => {
  let raw = ""; req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    const u = new URL(req.url, "http://x"), send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(obj === undefined ? "" : JSON.stringify(obj)); };
    if (u.pathname.endsWith("/oauth2/v2.0/token")) { rt++; return send(200, { access_token: `at${rt}`, refresh_token: `rotated-token-${rt}`, expires_in: 3600 }); }
    const view = u.pathname.match(/^\/v1\.0\/me\/calendars\/([^/]+)\/calendarView$/);
    if (view) return send(200, { value: store[view[1]] || [] });
    const add = u.pathname.match(/^\/v1\.0\/me\/calendars\/([^/]+)\/events$/);
    if (add && req.method === "POST") { const e = JSON.parse(raw); const x = { id: `n${next++}`, ...e, type: "singleInstance", start: { ...e.start, dateTime: `${e.start.dateTime}.0000000` }, end: { ...e.end, dateTime: `${e.end.dateTime}.0000000` } }; store[add[1]].push(x); return send(201, x); }
    const ev = u.pathname.match(/^\/v1\.0\/me\/events\/([^/]+)$/);
    if (ev) {
      for (const list of Object.values(store)) {
        const i = list.findIndex((e) => e.id === ev[1]);
        if (i < 0) continue;
        if (req.method === "PATCH") { const e = JSON.parse(raw); Object.assign(list[i], e, { start: { ...e.start, dateTime: `${e.start.dateTime}.0000000` }, end: { ...e.end, dateTime: `${e.end.dateTime}.0000000` } }); return send(200, list[i]); }
        if (req.method === "DELETE") { list.splice(i, 1); return send(204); }
      }
      return send(404, { error: { message: "nf" } });
    }
    send(404, { error: { message: "nf" } });
  });
});
fake.listen(PORT, "127.0.0.1"); fake.unref();

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, tries = 40) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(250); return fn(); };
  const pills = () => page.evaluate(() => [...document.querySelectorAll(".hd-week .hd-event-title")].map((e) => e.textContent));
  const fill = (vals) => page.evaluate((v) => { for (const [id, val] of Object.entries(v)) { const el = document.getElementById(id); el.value = val; el.dispatchEvent(new Event("change")); } }, vals);
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

  await until(async () => (await pills()).includes("Work offsite") && (await pills()).includes("Grandpa's birthday"));
  ok("Outlook events show on the week (an editable calendar and a view-only one; all-day on its day)", (await pills()).includes("Work offsite") &&
    await page.evaluate(() => [...document.querySelectorAll(".hd-day")].some((t) => /Grandpa's birthday/.test(t.textContent) && /All day/.test(t.textContent))), await pills());
  const sec = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "out", "secrets.test.json"), "utf8"));
  ok("the renewed sign-in that Microsoft handed back is saved (owner-only file)", /^rotated-token-\d+$/.test(sec.outlook.refreshToken) && (fs.statSync(path.join(__dirname, "..", "out", "secrets.test.json")).mode & 0o777) === 0o600, sec.outlook.refreshToken);

  await h.tap(".hd-add"); await h.sleep(800);
  const cals = await page.evaluate(() => [...(document.getElementById("event-calendar")?.options || [])].map((o) => o.value));
  ok("Add Event offers the Outlook calendar (not the view-only one)", cals.includes("Office") && !cals.includes("Birthdays"), cals);
  await page.evaluate(() => { const s = document.getElementById("event-calendar"); s.value = "Office"; s.dispatchEvent(new Event("change")); });
  const t = day(3, 0);
  await fill({ "event-title": "Team lunch", "event-start-date": ymd(t), "event-start-time": "12:00", "event-end-date": ymd(t), "event-end-time": "13:00" });
  await page.evaluate(() => [...document.querySelectorAll(".event-btn-primary")].pop().click());
  await until(() => store.fam.some((e) => e.subject === "Team lunch"));
  await until(async () => (await pills()).includes("Team lunch"));
  const added = store.fam.find((e) => e.subject === "Team lunch");
  ok("added in Outlook (right time, UTC) and shown on the screen", added && Date.parse(`${added.start.dateTime.slice(0, 19)}Z`) === day(3, 12).getTime() && (await pills()).includes("Team lunch"), added && added.start);

  await page.evaluate(() => [...document.querySelectorAll(".hd-week .hd-event")].find((p) => p.textContent.includes("Work offsite")).click()); await h.sleep(400);
  await h.tap(".event-edit-btn"); await h.sleep(300);
  await fill({ "event-title": "Work offsite (moved)" });
  await page.evaluate(() => [...document.querySelectorAll(".event-btn-primary")].pop().click());
  await until(() => store.fam.some((e) => e.subject === "Work offsite (moved)"));
  ok("edited in Outlook", store.fam.some((e) => e.id === "o1" && e.subject === "Work offsite (moved)"));
  await until(async () => (await pills()).includes("Work offsite (moved)"));
  await page.evaluate(() => [...document.querySelectorAll(".hd-week .hd-event")].find((p) => p.textContent.includes("Team lunch")).click()); await h.sleep(400);
  await h.tap(".event-delete-btn"); await h.sleep(300);
  await page.evaluate(() => document.querySelector(".event-btn-danger").click());
  await until(() => !store.fam.some((e) => e.subject === "Team lunch"));
  await until(async () => !(await pills()).includes("Team lunch"));
  ok("deleted in Outlook and gone from the screen", !store.fam.some((e) => e.subject === "Team lunch") && !(await pills()).includes("Team lunch"));
  await page.evaluate(() => [...document.querySelectorAll(".hd-week .hd-event")].find((p) => p.textContent.includes("Grandpa")).click()); await h.sleep(400);
  ok("a view-only Outlook event has no Edit / Delete", await page.evaluate(() => !document.querySelector(".event-edit-btn") && !document.querySelector(".event-delete-btn")));
  await page.evaluate(() => document.querySelector(".event-close-btn")?.click());

  fake.close();
  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.patchSettings = (s) => { s.calendar.sources.push({ name: "Office", type: "outlook", calendarId: "fam", color: "green" }, { name: "Birthdays", type: "outlook", calendarId: "bd", readOnly: true, color: "orange" }); };
module.exports.patchSecrets = (s) => { s.outlook = { clientId: "1a2b3c4d-1111-2222-3333-444455556666", refreshToken: "first-refresh-token" }; };
module.exports.env = { OPENSKY_MS_LOGIN_URL: `http://127.0.0.1:${PORT}`, OPENSKY_MS_GRAPH_URL: `http://127.0.0.1:${PORT}/v1.0` };
