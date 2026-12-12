// Unit test for lib/countdowns.js: the family's own countdowns (config/countdowns.json), kept by the header's node helper.
const fs = require("fs");
const os = require("os");
const path = require("path");

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-cd-"));
process.env.OPENSKY_COUNTDOWNS = path.join(tmp, "countdowns.json");
const cd = require(path.join(__dirname, "..", "lib", "countdowns.js"));

let passed = 0, failed = 0;
const ok = (name, cond, info) => { cond ? passed++ : failed++; console.log(`${cond ? "PASS" : "FAIL"}  ${name}${info !== undefined ? "  — " + JSON.stringify(info) : ""}`); };
const fails = (fn) => { try { fn(); return null; } catch (e) { return e.message; } };

const now = new Date(2027, 2, 10, 15, 0);   // 10 March 2027, 3 PM
const names = () => cd.list(now).map((c) => `${c.name}@${c.date}`).join(",");

ok("1 nothing yet (no file) → an empty list", cd.list(now).length === 0);
const trip = cd.add({ name: "  Beach   trip ", date: "2027-04-02" }, now).countdown;
cd.add({ name: "Dentist", date: "2027-03-12", event: { calendar: "Family", title: "Dentist" } }, now);
ok("2 add: tidied name, soonest first, an event remembered", names() === "Dentist@2027-03-12,Beach trip@2027-04-02" && cd.list(now)[0].event.calendar === "Family", cd.list(now));
ok("3 today is fine; a past day, no date, a wrong date or no name is refused kindly",
  !fails(() => cd.add({ name: "Today", date: "2027-03-10" }, now)) &&
  /already passed/.test(fails(() => cd.add({ name: "X", date: "2027-03-09" }, now))) &&
  /pick a date/.test(fails(() => cd.add({ name: "X", date: "" }, now))) &&
  /pick a date/.test(fails(() => cd.add({ name: "X", date: "2027-02-30" }, now))) &&
  /give the countdown a name/.test(fails(() => cd.add({ name: "  ", date: "2027-05-01" }, now))) &&
  /under 60/.test(fails(() => cd.add({ name: "x".repeat(61), date: "2027-05-01" }, now))));
const again = cd.add({ name: "Dentist", date: "2027-03-12", event: { calendar: "Family", title: "Dentist" } }, now);
ok("4 the same event twice → the one already there", again.existed === true && cd.list(now).filter((c) => c.name === "Dentist").length === 1);
cd.move(trip.id, "2027-04-05", now);
ok("5 move (a followed event changed day)", cd.list(now).find((c) => c.id === trip.id).date === "2027-04-05");
cd.remove(trip.id);
ok("6 remove; removing it again says it's gone", !cd.list(now).some((c) => c.id === trip.id) && /gone already/.test(fails(() => cd.remove(trip.id))));
const later = new Date(2027, 2, 11, 9, 0);
ok("7 a countdown goes the day after its date (and the file is tidied)", cd.list(later).map((c) => c.name).join() === "Dentist" &&
  JSON.parse(fs.readFileSync(process.env.OPENSKY_COUNTDOWNS, "utf8")).countdowns.length === 1);
for (let i = 0; cd.list(now).length < cd.MAX; i++) cd.add({ name: `Day ${i}`, date: "2027-06-01" }, now);
ok("8 at most 30: the next one is refused with what to do", /remove one first/.test(fails(() => cd.add({ name: "One more", date: "2027-06-02" }, now))));
ok("11 the pill's style: 6 s, slide, normal until changed", JSON.stringify(cd.style()) === '{"every":6,"effect":"slide","effectSpeed":"normal"}', cd.style());
const before = cd.list(now).length;
cd.setStyle({ every: 15, effect: "fade" });
cd.setStyle({ effectSpeed: "slow" });
ok("12 style changes are saved together and the countdowns stay", JSON.stringify(cd.style()) === '{"every":15,"effect":"fade","effectSpeed":"slow"}' && cd.list(now).length === before);
cd.remove(cd.list(now)[0].id);
ok("13 an unknown choice is refused (nothing changes); removing a countdown keeps the style",
  /isn't available/.test(fails(() => cd.setStyle({ every: 7 }))) && /isn't available/.test(fails(() => cd.setStyle({ effect: "spin" }))) && cd.style().every === 15 && cd.style().effect === "fade");
const f = JSON.parse(fs.readFileSync(process.env.OPENSKY_COUNTDOWNS, "utf8"));
f.style = { every: "fast", effect: 3 };
fs.writeFileSync(process.env.OPENSKY_COUNTDOWNS, JSON.stringify(f));
ok("14 a bad hand edit of the style falls back to the defaults", JSON.stringify(cd.style()) === '{"every":6,"effect":"slide","effectSpeed":"normal"}', cd.style());
fs.writeFileSync(process.env.OPENSKY_COUNTDOWNS, "{ broken");
const errs = []; const orig = console.error; console.error = (...a) => errs.push(a.join(" "));
const empty = cd.list(now);
console.error = orig;
ok("9 damaged file → empty list + a copy kept (no crash)", empty.length === 0 && fs.readdirSync(tmp).some((f) => f.includes(".damaged-")) && errs.length === 1);
ok("10 dates are local days", cd.ymd(new Date(2027, 0, 5, 23, 30)) === "2027-01-05" && cd.validDate("2028-02-29") && !cd.validDate("2027-02-29"));

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`SUMMARY pass=${passed} fail=${failed}`);
