// REAL Outlook test (not part of test-all; needs a person and their Microsoft account):
//   node tools/real/outlook-check.js <Application (client) ID> [calendar name]
// Signs in with a code (microsoft.com/devicelogin), lists the calendars, then in the chosen one (default: the main one)
// adds "OpenSky test — delete me" tomorrow 12:00–12:30 (and an all-day one), reads them back as the screen would,
// changes one, deletes both, and checks they're gone. The sign-in is kept in a temporary secrets file that is deleted
// at the end (nothing is written to the real secrets.json).
const fs = require("fs"), os = require("os"), path = require("path");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-outlook-real-"));
process.env.OPENSKY_SECRETS = path.join(dir, "secrets.json");
const O = require("../../lib/outlook-calendar.js");
const [clientId, wanted] = process.argv.slice(2);
const step = (k, v, i = "") => { console.log(`${v ? "PASS" : "FAIL"}  ${k} ${i}`); if (!v) process.exitCode = 1; };
const day = (dd, h, m = 0) => { const t = new Date(); return new Date(t.getFullYear(), t.getMonth(), t.getDate() + dd, h, m); };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

(async () => {
  try {
    const p = await O.startSignIn(clientId);
    console.log(`\n  On any phone or computer open ${p.verificationUri} and enter:  ${p.userCode}\n  (waiting for you…)\n`);
    for (;;) { await new Promise((r) => setTimeout(r, Math.max(3, p.interval) * 1000)); const r = await O.pollSignIn(p); if (r.done) break; }
    step("signed in (with a lasting sign-in)", true);
    const cals = await O.listCalendars();
    console.log("  calendars:", cals.map((c) => `${c.name}${c.primary ? " (main)" : ""}${c.canEdit ? "" : " (view only)"}`).join(", "));
    step("lists the account's calendars", cals.length > 0);
    const cal = (wanted && cals.find((c) => c.name.toLowerCase() === wanted.toLowerCase())) || cals.find((c) => c.primary) || cals[0];
    const id = cal.primary ? "default" : cal.id;
    console.log(`  using "${cal.name}"`);
    const T = "OpenSky test — delete me", A = "OpenSky all-day test — delete me";
    const s = day(1, 12), e = day(1, 12, 30);
    await O.create(id, { title: T, startDate: s.toISOString(), endDate: e.toISOString(), description: "made by tools/real/outlook-check.js" });
    await O.create(id, { title: A, allDay: true, startDate: ymd(day(2, 0)), endDate: ymd(day(2, 0)) });
    let evs = await O.mmEvents(id, day(0, 0), day(4, 0));
    const t = evs.find((x) => x.title === T), a = evs.find((x) => x.title === A);
    step("added a timed event: back at the right time", t && Number(t.startDate) === s.getTime() && Number(t.endDate) === e.getTime(), t ? `${new Date(+t.startDate)}` : "not found");
    step("added an all-day event: on its own day only", a && a.fullDayEvent && Number(a.startDate) === day(2, 0).getTime() && Number(a.endDate) === day(3, 0).getTime(), a ? `${new Date(+a.startDate)} → ${new Date(+a.endDate)}` : "not found");
    await O.update(id, { originalTitle: T, originalStart: String(s.getTime()) }, { title: `${T} (changed)`, startDate: day(1, 13).toISOString(), endDate: day(1, 14).toISOString() });
    evs = await O.mmEvents(id, day(0, 0), day(4, 0));
    step("changed it (title and time)", evs.some((x) => x.title === `${T} (changed)` && Number(x.startDate) === day(1, 13).getTime()));
    await O.remove(id, { originalTitle: `${T} (changed)`, originalStart: String(day(1, 13).getTime()) });
    await O.remove(id, { originalTitle: A, originalStart: String(day(2, 0).getTime()) });
    evs = await O.mmEvents(id, day(0, 0), day(4, 0));
    step("deleted both; nothing left behind", !evs.some((x) => /OpenSky (all-day )?test/.test(x.title)));
  } catch (err) {
    step(`stopped: ${err.message}`, false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });   // the temporary sign-in goes too
    console.log("\n  (the temporary sign-in was deleted)");
  }
})();
