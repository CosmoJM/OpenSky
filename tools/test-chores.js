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

fs.writeFileSync(C.file(), "{ broken");
ok("25 damaged file → empty, a copy kept", C.read().chores.length === 0 && fs.readdirSync(dir).some((f) => f.includes("damaged")));
ok("26 lots of chores: capped at 200", (() => { for (let i = 0; i < 205; i++) try { C.save({ name: `c${i}` }); } catch (e) { /* the cap */ } return C.read().chores.length === 200; })());

console.log(`SUMMARY pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
