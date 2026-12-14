// Unit test for lib/outlook-calendar.js against a fake Microsoft (sign-in + Graph). Run: node tools/test-outlook.js
const os = require("os"), path = require("path"), fs = require("fs"), http = require("http");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-ms-"));
const SECRETS = path.join(dir, "secrets.json");
fs.writeFileSync(SECRETS, JSON.stringify({ lists: { todoist: { token: "keep-me" } } }));
const CLIENT = "1a2b3c4d-1111-2222-3333-444455556666";
let polls = 0, refreshes = 0, lastAuth = null, lastPrefer = null, rt = 1;
const store = [];   // events in the "Family" calendar
const day = (dd, h, m = 0) => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() + dd, h, m); };
const gt = (d) => d.toISOString().replace(/\.\d{3}Z$/, ".0000000");
store.push({ id: "e1", subject: "Dentist", start: { dateTime: gt(day(1, 9)), timeZone: "UTC" }, end: { dateTime: gt(day(1, 10)), timeZone: "UTC" }, isAllDay: false, location: { displayName: "Main St" }, type: "singleInstance" });
store.push({ id: "e2", subject: "Book club", start: { dateTime: gt(day(2, 18)), timeZone: "UTC" }, end: { dateTime: gt(day(2, 19)), timeZone: "UTC" }, isAllDay: false, type: "occurrence" });
const p2 = (n) => String(n).padStart(2, "0");
const dateOnly = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}T00:00:00.0000000`;
store.push({ id: "e3", subject: "Trip", start: { dateTime: dateOnly(day(3, 0)), timeZone: "UTC" }, end: { dateTime: dateOnly(day(5, 0)), timeZone: "UTC" }, isAllDay: true, type: "singleInstance" });

const fake = http.createServer((req, res) => {
  let raw = ""; req.on("data", (c) => { raw += c; });
  req.on("end", () => {
    const u = new URL(req.url, "http://x"), send = (code, obj) => { res.writeHead(code, { "Content-Type": "application/json" }); res.end(obj === undefined ? "" : JSON.stringify(obj)); };
    const f = Object.fromEntries(new URLSearchParams(raw));
    if (u.pathname.endsWith("/oauth2/v2.0/devicecode")) {
      if (f.client_id !== CLIENT) return send(400, { error: "invalid_client", error_description: "AADSTS700016: Application not found" });
      return send(200, { device_code: "dev-123", user_code: "ABCD-EFGH", verification_uri: "https://microsoft.com/devicelogin", expires_in: 900, interval: 5 });
    }
    if (u.pathname.endsWith("/oauth2/v2.0/token")) {
      if (f.grant_type.endsWith("device_code")) { polls++; return polls < 2 ? send(400, { error: "authorization_pending" }) : send(200, { access_token: "at-1", refresh_token: "rt-1", expires_in: 3600 }); }
      if (f.grant_type === "refresh_token") {
        refreshes++;
        if (f.refresh_token !== `rt-${rt}`) return send(400, { error: "invalid_grant" });
        rt++;
        return send(200, { access_token: `at-${rt}`, refresh_token: `rt-${rt}`, expires_in: 3600 });
      }
    }
    lastAuth = req.headers.authorization; lastPrefer = req.headers.prefer;
    if (u.pathname === "/v1.0/me/calendars") {
      if (!u.searchParams.get("page")) return send(200, { value: [{ id: "fam", name: "Family", canEdit: true, hexColor: "#2e8bd6", isDefaultCalendar: true }], "@odata.nextLink": `http://127.0.0.1:${fake.address().port}/v1.0/me/calendars?page=2` });
      return send(200, { value: [{ id: "hol", name: "Holidays", canEdit: false, hexColor: "" }] });
    }
    const view = u.pathname.match(/^\/v1\.0\/me\/(?:calendars\/([^/]+)|calendar)\/calendarView$/);
    if (view) { const a = Date.parse(u.searchParams.get("startDateTime")), b = Date.parse(u.searchParams.get("endDateTime")); return send(200, { value: store.filter((e) => { const t = Date.parse(`${e.start.dateTime}Z`); return t >= a - 864e5 && t < b; }) }); }
    if (u.pathname === "/v1.0/me/calendars/fam/events" && req.method === "POST") { const e = JSON.parse(raw); store.push({ id: `n${store.length}`, ...e, type: "singleInstance", start: { ...e.start, dateTime: `${e.start.dateTime}.0000000` }, end: { ...e.end, dateTime: `${e.end.dateTime}.0000000` } }); return send(201, store[store.length - 1]); }
    const ev = u.pathname.match(/^\/v1\.0\/me\/events\/([^/]+)$/);
    if (ev) {
      const i = store.findIndex((e) => e.id === decodeURIComponent(ev[1]));
      if (i < 0) return send(404, { error: { message: "nf" } });
      if (req.method === "PATCH") { const e = JSON.parse(raw); Object.assign(store[i], e, { start: { ...e.start, dateTime: `${e.start.dateTime}.0000000` }, end: { ...e.end, dateTime: `${e.end.dateTime}.0000000` } }); return send(200, store[i]); }
      if (req.method === "DELETE") { store.splice(i, 1); return send(204); }
    }
    send(404, { error: { message: "nf" } });
  });
});

(async () => {
  await new Promise((r) => fake.listen(0, "127.0.0.1", r));
  const port = fake.address().port;
  Object.assign(process.env, { OPENSKY_SECRETS: SECRETS, OPENSKY_MS_LOGIN_URL: `http://127.0.0.1:${port}`, OPENSKY_MS_GRAPH_URL: `http://127.0.0.1:${port}/v1.0` });
  const O = require("../lib/outlook-calendar.js");
  let pass = 0, fail = 0; const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${typeof i === "string" ? i : JSON.stringify(i)}`); };
  const rejects = async (p, re) => { try { await p; return false; } catch (e) { return re.test(e.message); } };
  const sec = () => JSON.parse(fs.readFileSync(SECRETS, "utf8"));

  ok("1 not signed in → says where to sign in", await rejects(O.mmEvents("fam", Date.now(), Date.now() + 864e5), /phone setup/));
  ok("2 a bad / unknown client id → clear messages", await rejects(O.startSignIn("nope"), /Application \(client\) ID/) && await rejects(O.startSignIn("1a2b3c4d-1111-2222-3333-999999999999"), /doesn't know that Application ID/));
  const pending = await O.startSignIn(CLIENT);
  ok("3 sign-in starts: a code to type at microsoft.com/devicelogin", pending.userCode === "ABCD-EFGH" && /devicelogin/.test(pending.verificationUri) && pending.tenant === "common");
  ok("4 waiting until the person has signed in", (await O.pollSignIn(pending)).waiting === true);
  ok("5 then done: the sign-in saved in secrets.json (other secrets kept, owner-only file)", (await O.pollSignIn(pending)).done === true && sec().outlook.refreshToken === "rt-1" && sec().outlook.clientId === CLIENT && sec().lists.todoist.token === "keep-me" && (fs.statSync(SECRETS).mode & 0o777) === 0o600);

  const cals = await O.listCalendars();
  ok("6 calendars (all pages): name, can edit, color, default", JSON.stringify(cals) === '[{"id":"fam","name":"Family","canEdit":true,"color":"#2e8bd6","primary":true},{"id":"hol","name":"Holidays","canEdit":false,"color":null,"primary":false}]', cals);
  ok("7 Graph is asked with the token and for UTC times", lastAuth === "Bearer at-1" && /UTC/.test(lastPrefer));
  const evs = await O.mmEvents("fam", day(0, 0), day(10, 0));
  const dent = evs.find((e) => e.title === "Dentist"), trip = evs.find((e) => e.title === "Trip");
  ok("8 events in MagicMirror's form: times (UTC → here), place, all-day by date (local midnight), repeats marked", Number(dent.startDate) === day(1, 9).getTime() && dent.location === "Main St" &&
    trip.fullDayEvent && Number(trip.startDate) === day(3, 0).getTime() && Number(trip.endDate) === day(5, 0).getTime() && evs.find((e) => e.title === "Book club").recurringEvent === true, { dent, trip });

  await O.create("fam", { title: "Piano", startDate: day(4, 16).toISOString(), endDate: day(4, 17).toISOString(), description: "bring music" });
  const piano = store.find((e) => e.subject === "Piano");
  ok("9 add: subject, UTC times, the notes as text", piano && piano.start.timeZone === "UTC" && Date.parse(`${piano.start.dateTime}Z`) === day(4, 16).getTime() && piano.body.content === "bring music" && piano.isAllDay === false, piano);
  await O.create("fam", { title: "Camping", allDay: true, startDate: "2027-07-01", endDate: "2027-07-03" });
  const camp = store.find((e) => e.subject === "Camping");
  ok("10 add all-day: midnight to the midnight after the last day", camp.isAllDay && /^2027-07-01T00:00:00/.test(camp.start.dateTime) && /^2027-07-04T00:00:00/.test(camp.end.dateTime));
  await O.update("fam", { originalTitle: "Piano", originalStart: String(day(4, 16).getTime()) }, { title: "Piano lesson", startDate: day(4, 15).toISOString(), endDate: day(4, 16).toISOString() });
  ok("11 change an event (found by title + start)", store.some((e) => e.subject === "Piano lesson" && Date.parse(`${e.start.dateTime}Z`) === day(4, 15).getTime()) && !store.some((e) => e.subject === "Piano"));
  ok("12 a repeating event can't be changed here", await rejects(O.update("fam", { originalTitle: "Book club", originalStart: String(day(2, 18).getTime()) }, { title: "x", startDate: day(2, 18).toISOString(), endDate: day(2, 19).toISOString() }), /Repeating/));
  await O.remove("fam", { originalTitle: "Dentist", originalStart: String(day(1, 9).getTime()) });
  ok("13 delete", !store.some((e) => e.subject === "Dentist"));
  ok("14 checks: no title, end before start", await rejects(O.create("fam", { title: " ", startDate: day(1, 1).toISOString(), endDate: day(1, 2).toISOString() }), /title/) && await rejects(O.create("fam", { title: "x", startDate: day(1, 2).toISOString(), endDate: day(1, 1).toISOString() }), /after start/));

  // the token runs out: a refresh → Microsoft's new refresh token is saved (the old one won't work again)
  const before = refreshes;
  const O2 = (() => { delete require.cache[require.resolve("../lib/outlook-calendar.js")]; return require("../lib/outlook-calendar.js"); })();   // (a restart: no token in memory)
  await O2.listCalendars();
  ok("15 after a restart: signs in with the saved token and saves the new one Microsoft gives", refreshes === before + 1 && sec().outlook.refreshToken === "rt-2");
  const O3 = (() => { delete require.cache[require.resolve("../lib/outlook-calendar.js")]; return require("../lib/outlook-calendar.js"); })();
  await O3.listCalendars();
  ok("16 and again next time (the saved one was the new one)", sec().outlook.refreshToken === "rt-3");
  const s = sec(); s.outlook.refreshToken = "rt-old"; fs.writeFileSync(SECRETS, JSON.stringify(s));
  const O4 = (() => { delete require.cache[require.resolve("../lib/outlook-calendar.js")]; return require("../lib/outlook-calendar.js"); })();
  ok("17 a sign-in Microsoft no longer accepts → sign in again from phone setup", await rejects(O4.listCalendars(), /expired — sign in again/));

  console.log(`SUMMARY pass=${pass} fail=${fail}`);
  fake.close();
  process.exit(fail ? 1 : 0);
})();
