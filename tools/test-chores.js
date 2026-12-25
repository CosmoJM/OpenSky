// Unit test for lib/chores.js (chores, stars, rewards). Run: node tools/test-chores.js
const os = require("os"), path = require("path"), fs = require("fs");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-chores-"));
process.env.OPENSKY_CHORES = path.join(dir, "chores.json");
const C = require("../lib/chores.js");
let pass = 0, fail = 0; const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${typeof i === "string" ? i : JSON.stringify(i)}`); };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
let changes = 0; C.onChange(() => changes++);
const people = [{ name: "Mia", color: "pink" }, { name: "Leo", color: "teal" }];
// Wed 2026-12-16, a week Sun 13 … Sat 19 (Mon 14 … Sun 20 when weeks start on Monday)
const WED = "2026-12-16", THU = "2026-12-17", SUN = "2026-12-13", MON = "2026-12-14";

const bed = C.save({ name: "  Make   the bed ", who: "Mia", icon: "bed", days: [], time: "morning", stars: 2 });
const trash = C.save({ name: "Trash out", who: "Leo", icon: "trash", days: [3], time: "evening" });            // Wednesdays
const bath = C.save({ name: "Clean bathroom", who: "Mia", weekly: true, icon: "nope", stars: 9 });            // once a week
const dishes = C.save({ name: "Dishes", who: "", days: [0, 1, 2, 3, 4, 5, 6] });                             // anyone, every day
ok("1 save cleans names, unknown icons → star, stars 1–5, all 7 days = every day, ids", bed.name === "Make the bed" && bath.icon === "star" && bath.stars === 5 && dishes.days.length === 0 && /^[0-9a-f-]{36}$/.test(bed.id) && changes === 4);
ok("2 validation: no name", throws(() => C.save({ name: "  " }), /name/));

let b = C.board(WED, people, 0);
const col = (bd, n) => bd.columns.find((c) => c.name === n);
ok("3 board: a column per person (profile order) + Anyone", JSON.stringify(b.columns.map((c) => c.name)) === '["Mia","Leo",""]' && col(b, "").anyone === true);
ok("4 Wednesday: Mia's bed (morning) then weekly bathroom (any time); Leo's Wednesday trash", JSON.stringify(col(b, "Mia").chores.map((c) => c.name)) === '["Make the bed","Clean bathroom"]' && col(b, "Leo").chores[0].name === "Trash out");
ok("5 Thursday: no trash (Wednesdays only)", col(C.board(THU, people, 0), "Leo").chores.length === 0);

ok("6 tick off → done, stars for the week", C.toggle(WED, bed.id) === true && col(C.board(WED, people, 0), "Mia").chores[0].done && col(C.board(WED, people, 0), "Mia").stars === 2);
ok("7 tick again → undone (Undo)", C.toggle(WED, bed.id) === false && !col(C.board(WED, people, 0), "Mia").chores[0].done && col(C.board(WED, people, 0), "Mia").stars === 0);
C.toggle(WED, bed.id);
ok("8 a daily chore done Wednesday isn't done Thursday; the stars stay in the week", !col(C.board(THU, people, 0), "Mia").chores[0].done && col(C.board(THU, people, 0), "Mia").stars === 2);

C.toggle(MON, bath.id);
const bathOn = (d, f) => col(C.board(d, people, f), "Mia").chores.find((c) => c.name === "Clean bathroom");
ok("9 weekly: done Monday → shows done (by Monday) the rest of the week", bathOn(WED, 0).done && bathOn(WED, 0).doneDay === MON && bathOn(THU, 0).done);
ok("10 weekly: a new week starts it again (Sunday-first: Sun 20 is a new week)", !bathOn("2026-12-20", 0).done);
ok("11 Monday-first weeks: Sun 20 is still Monday's week, so it's done; Sunday 13 is the week before", bathOn("2026-12-20", 1).done && !bathOn(SUN, 1).done);
ok("12 week stars: Mia 2 (bed) + 5 (bathroom)", col(C.board(WED, people, 0), "Mia").stars === 7);
ok("13 untick a weekly chore from a later day of the week", C.toggle(THU, bath.id, "", 0) === false && !bathOn(WED, 0).done);

ok("14 an 'anyone' chore: the stars go to who did it", C.toggle(WED, dishes.id, "Leo") === true && col(C.board(WED, people, 0), "Leo").stars === 1 && col(C.board(WED, people, 0), "").chores[0].by === "Leo");
ok("15 a person's own chore is theirs whatever 'by' says", (C.toggle(THU, bed.id, "Leo"), col(C.board(THU, people, 0), "Mia").stars === 4));

C.setReward("Mia", 20, "Movie night");
ok("16 reward goal per person", JSON.stringify(col(C.board(WED, people, 0), "Mia").reward) === '{"goal":20,"text":"Movie night"}' && col(C.board(WED, people, 0), "Leo").reward === null);
C.setReward("Mia", 0);
ok("17 a goal of 0 removes it", col(C.board(WED, people, 0), "Mia").reward === null);

ok("18 without people: one column with every chore and every star", (() => { const nb = C.board(WED, [], 0); return nb.columns.length === 1 && nb.columns[0].chores.length === 4 && nb.columns[0].stars === 5;   /* bed Wed 2 + bed Thu 2 + dishes 1 */ })());
ok("19 chores for someone no longer in the family go to Anyone", col(C.board(WED, [{ name: "Leo" }], 0), "").chores.some((c) => c.name === "Make the bed"));

C.renamePerson("Mia", "Mila");
const after = C.read();
ok("20 renaming a person: chores, ticks follow", after.chores.filter((c) => c.who === "Mila").length === 2 && Object.values(after.done[WED]).some((t) => t.by === "Mila"));

const all = C.list();
C.replaceAll({ chores: all.chores.filter((c) => c.id !== trash.id), rewards: { Leo: { goal: 10, text: "Ice cream" }, Bad: { goal: -1 } } });
const r = C.read();
ok("21 replace all (phone): removed chore gone, its ticks too; others' ticks kept; bad rewards dropped", r.chores.length === 3 && !JSON.stringify(r.done).includes(trash.id) && r.done[WED][bed.id] && JSON.stringify(r.rewards) === '{"Leo":{"goal":10,"text":"Ice cream"}}');
ok("22 remove", (C.remove(dishes.id), C.read().chores.length === 2) && throws(() => C.remove("nope-nope"), /gone/));
ok("23 toggling a removed chore says so", throws(() => C.toggle(WED, dishes.id), /gone/));

// old ticks are forgotten after 120 days
const d = C.read(); d.done["2020-01-01"] = { [bed.id]: { by: "Mila", stars: 1 } }; fs.writeFileSync(C.file(), JSON.stringify(d)); C.toggle(WED, bed.id);
ok("24 ticks older than 120 days are dropped on the next write", !C.read().done["2020-01-01"]);

// every 2–4 weeks (#every-other-week): counted from the week holding `from`
fs.writeFileSync(C.file(), JSON.stringify({ version: 1, chores: [], done: {} }));
const sat2 = C.save({ name: "Mow the lawn", who: "Leo", days: [6], every: 2, from: "2026-12-14" });          // every other Saturday, from this week
const wk2 = C.save({ name: "Change sheets", who: "Mia", weekly: true, every: 2, from: "2026-12-21" });         // once every 2 weeks, from next week
const on = (dayStr, ch, fd = 0) => C.board(dayStr, people, fd).columns.flatMap((c) => c.chores).some((x) => x.id === ch.id);
ok("27 save keeps every 2–4 and its start; every 1, 5 or junk → every week (no fields)", sat2.every === 2 && sat2.from === "2026-12-14" && !("every" in C.save({ name: "x1", every: 1 })) && !("every" in C.save({ name: "x5", every: 5 })) && !("every" in C.save({ name: "xj", every: "lots" })));
ok("28 no start date given → counted from this week", C.save({ name: "x2", every: 2 }).from.length === 10 && on(C.save({ name: "x3", every: 3, from: "bad" }).from, { id: C.read().chores.at(-1).id }));
ok("29 every other Saturday: Sat 19 yes, Sat 26 no, Sat Jan 2 yes, Sat Dec 5 yes (back in time too), Fri 18 no", on("2026-12-19", sat2) && !on("2026-12-26", sat2) && on("2027-01-02", sat2) && on("2026-12-05", sat2) && !on("2026-12-18", sat2));
ok("30 once every 2 weeks: off this week, on all next week (Mon 21–Sun 27, Sunday-first: Sun 20–Sat 26), off the week after", !on(WED, wk2) && on("2026-12-21", wk2) && on("2026-12-26", wk2) && !on("2026-12-27", wk2) && on("2026-12-20", wk2) && on("2027-01-04", wk2));
ok("31 Monday-first weeks: Sun 27 is still next week; Mon 28 is off", on("2026-12-27", wk2, 1) && !on("2026-12-28", wk2, 1) && !on("2026-12-20", wk2, 1));
C.toggle("2026-12-22", wk2.id, "", 0);
ok("32 ticked on Tue 22 → done for the rest of that week; the board item says every 2 weeks", C.board("2026-12-24", people, 0).columns.find((c) => c.name === "Mia").chores.find((x) => x.id === wk2.id).done && C.board("2026-12-24", people, 0).columns[0].chores.find((x) => x.id === wk2.id).every === 2);
ok("33 every 4 weeks across a year end and daylight-saving change", (() => { const c4 = C.save({ name: "Filter", days: [], every: 4, from: "2026-03-02" }); return on("2026-03-02", c4) && on("2026-03-30", c4) && !on("2026-03-23", c4) && on("2026-11-09", c4) && on("2027-01-04", c4); })());

fs.writeFileSync(C.file(), "{ broken");
ok("25 damaged file → empty, a copy kept", C.read().chores.length === 0 && fs.readdirSync(dir).some((f) => f.includes("damaged")));
ok("26 lots of chores: capped at 200", (() => { for (let i = 0; i < 205; i++) try { C.save({ name: `c${i}` }); } catch (e) { /* the cap */ } return C.read().chores.length === 200; })());

console.log(`SUMMARY pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
