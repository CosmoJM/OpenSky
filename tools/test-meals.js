// Unit test for lib/meals.js (the meal plan). Run: node tools/test-meals.js
const os = require("os"), path = require("path"), fs = require("fs");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "opensky-meals-"));
process.env.OPENSKY_MEALS = path.join(dir, "meals.json");
const M = require("../lib/meals.js");
let pass = 0, fail = 0; const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${typeof i === "string" ? i : JSON.stringify(i)}`); };
const throws = (fn, re) => { try { fn(); return false; } catch (e) { return re.test(e.message); } };
let changes = 0; M.onChange(() => changes++);
const pad = (n) => String(n).padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const at = (n) => { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + n); return ymd(d); };
const T = at(0), TOM = at(1);

M.plan({ day: T, slot: "dinner", name: "  Tacos  " });
let w = M.week(T, 0);
const dayOf = (wk, k) => wk.days.find((d) => d.day === k);
ok("1 plan a dinner; the week has 7 days holding today", w.days.length === 7 && dayOf(w, T).meals.dinner.name === "Tacos" && changes === 1);
ok("2 Sunday-first / Monday-first weeks", new Date(`${M.week(T, 0).start}T12:00`).getDay() === 0 && new Date(`${M.week(T, 1).start}T12:00`).getDay() === 1);

M.plan({ day: TOM, slot: "dinner", name: "Spaghetti", remember: true, ingredients: "1 lb pasta\njar of sauce, parmesan" });
w = M.week(T, 0);
const spag = w.saved.find((m) => m.name === "Spaghetti");
ok("3 'remember': a saved meal with its ingredients (lines and commas)", spag && JSON.stringify(spag.ingredients) === '["1 lb pasta","jar of sauce","parmesan"]', spag);
const tom = M.week(TOM, 0).days.find((d) => d.day === TOM).meals.dinner;
ok("4 the planned day links to it (ingredients come along)", tom.mealId === spag.id && tom.ingredients.length === 3);

M.plan({ day: at(2), slot: "lunch", name: "spaghetti" });
ok("5 the same name (any case) = that saved meal", M.week(at(2), 0).days.find((d) => d.day === at(2)).meals.lunch.mealId === spag.id);

M.saveMeal({ id: spag.id, name: "Spaghetti bolognese", ingredients: ["1 lb pasta", "ground beef"] });
ok("6 renaming a saved meal renames its planned days", M.week(TOM, 0).days.find((d) => d.day === TOM).meals.dinner.name === "Spaghetti bolognese");

M.move(T, TOM, "dinner");
const after = (k) => M.week(k, 0).days.find((d) => d.day === k).meals.dinner;
ok("7 move: swaps two days' dinners", after(TOM).name === "Tacos" && after(T).name === "Spaghetti bolognese");
M.plan({ day: TOM, slot: "dinner", name: "" });
ok("8 an empty name clears it", !after(TOM));
ok("9 day(): what Home shows", JSON.stringify(M.day(T)) === '{"dinner":"Spaghetti bolognese"}');

M.removeMeal(spag.id);
ok("10 removing a saved meal: planned days keep the name, lose the link", after(T).name === "Spaghetti bolognese" && after(T).mealId === null && !M.read().saved.length);
ok("11 validation: slot, day, too far, name", throws(() => M.plan({ day: T, slot: "brunch", name: "x" }), /Which meal/) && throws(() => M.plan({ day: "soon", slot: "dinner", name: "x" }), /Bad day/) &&
  throws(() => M.plan({ day: "2099-01-01", slot: "dinner", name: "x" }), /too far/) && throws(() => M.saveMeal({ name: " " }), /name/));

const saved = M.replaceSaved([{ name: "Chili", ingredients: ["beans", "", "  tomatoes "] }, { name: "" }, { id: "keep-0001", name: "Soup" }]);
ok("12 replace saved meals (phone): cleaned, empty names dropped, ids kept", saved.length === 2 && JSON.stringify(saved[0].ingredients) === '["beans","tomatoes"]' && saved[1].id === "keep-0001");

// meals older than 60 days are forgotten on the next write
const d = M.read(); d.plan["2020-01-01"] = { dinner: { name: "Old" } }; fs.writeFileSync(M.file(), JSON.stringify(d)); M.plan({ day: T, slot: "snack", name: "Fruit" });
ok("13 old days are dropped on the next write", !M.read().plan["2020-01-01"]);
fs.writeFileSync(M.file(), JSON.stringify({ plan: { [T]: { dinner: { name: "<b>x</b>\u0007" }, brunch: { name: "no" } } }, saved: [{ name: "A", ingredients: Array(60).fill("x") }] }));
const r = M.read();
ok("14 reading a hand-edited file: control characters gone, unknown slots dropped, at most 40 ingredients", r.plan[T].dinner.name === "<b>x</b>" && !r.plan[T].brunch && r.saved[0].ingredients.length === 40);
fs.writeFileSync(M.file(), "{ broken");
ok("15 damaged file → empty, a copy kept", !Object.keys(M.read().plan).length && fs.readdirSync(dir).some((f) => f.includes("damaged")));

console.log(`SUMMARY pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
