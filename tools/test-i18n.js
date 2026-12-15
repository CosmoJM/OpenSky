// Unit test for the translations (lib/i18n/table.js + lib/client/i18n.js). Run: node tools/test-i18n.js
const rows = require("../lib/i18n/table.js");
const I = require("../lib/client/i18n.js");
let pass = 0, fail = 0; const ok = (k, v, i = "") => { v ? pass++ : fail++; console.log(`${v ? "PASS" : "FAIL"}  ${k} ${typeof i === "string" ? i : JSON.stringify(i)}`); };
const holes = (s) => (String(s).match(/\{\w+\}/g) || []).sort().join(",");

ok("1 every row has English + es, fr, de, pt, none empty", rows.every((r) => r.length === 5 && r.every((x) => typeof x === "string" && x.trim())), rows.filter((r) => r.length !== 5 || r.some((x) => !String(x || "").trim())).map((r) => r[0]));
const badHoles = rows.filter((r) => r.slice(1).some((x) => holes(x) !== holes(r[0])));
ok("2 every translation keeps the same {placeholders}", !badHoles.length, badHoles.map((r) => r[0]));
const seen = new Map(), dupes = [];
rows.forEach((r) => { if (seen.has(r[0]) && JSON.stringify(seen.get(r[0])) !== JSON.stringify(r)) dupes.push(r[0]); seen.set(r[0], r); });
ok("3 a phrase listed twice is translated the same both times", !dupes.length, dupes);
["es", "fr", "de", "pt"].forEach((code, i) => I.add(code, Object.fromEntries(rows.map((r) => [r[0], r[i + 1]]))));
I.set("es");
ok("4 exact phrases; unknown text stays (null)", I.translate("Add Event") === "Añadir evento" && I.translate("Tacos al pastor") === null);
ok("5 patterns keep numbers / names / times and translate the parts they can", I.translate("3 to do") === "3 por hacer" && I.translate("Closed · opens tomorrow 6 AM") === "Cerrado · abre mañana 6 AM" &&
  I.translate("2 more for Movie night") === "2 más para Movie night" && I.translate("Restaurant · Pizza") === "Restaurante · Pizza", [I.translate("Closed · opens tomorrow 6 AM"), I.translate("Restaurant · Pizza")]);
ok("6 spaces around a text are kept", I.translate("  Today ") === "  Hoy ");
ok("7 the most specific pattern wins ({n} added … already there)", I.translate("2 added to Groceries (1 already there)") === "2 añadidos a Groceries (1 ya estaban)");
I.set("pt");
ok("8 Portuguese", I.translate("We chose this!") === "Escolhemos este!" && I.t("Settings") === "Ajustes");
I.set("xx");
ok("9 an unknown language falls back to English", I.lang === "en" && I.translate("Today") === null && I.t("Today") === "Today");
ok("10 the language codes", JSON.stringify(I.LANGS) === '["en","es","fr","de","pt"]');
console.log(`SUMMARY pass=${pass} fail=${fail}`);
process.exit(fail ? 1 : 0);
