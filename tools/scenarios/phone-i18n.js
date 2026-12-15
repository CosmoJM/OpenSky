// The phone setup page in the family's language (Spanish here): every section and the main forms are checked for
// English phrases OpenSky knows (lib/i18n/table.js) that weren't translated; the family's own names stay as typed;
// switching the language on the page switches it at once.
const fs = require("fs"), path = require("path");
const OUT = path.join(__dirname, "..", "out");

module.exports = async (page, h, app) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, tries = 40) => { for (let i = 0; i < tries && !(await fn()); i++) await h.sleep(250); return fn(); };
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Setup")[0].sendSocketNotification("OS_SETUP_INIT"));
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETUP_OPEN"));
  await page.evaluate(() => document.querySelector(".osu-go")?.click());
  if (!(await until(() => page.evaluate(() => document.querySelectorAll(".osu-code span").length === 6)))) {
    await page.evaluate(() => { const m = MM.getModules().withClass("MMM-OpenSky-Setup")[0]; (m.openPair || m.open || (() => {})).call(m); });
    await until(() => page.evaluate(() => document.querySelectorAll(".osu-code span").length === 6));
  }
  const code = await page.evaluate(() => [...document.querySelectorAll(".osu-code span")].map((s) => s.textContent).join(""));
  await app.evaluate(({ BrowserWindow }) => { const w = new BrowserWindow({ width: 390, height: 844, show: true }); w.loadURL("http://localhost:8091/"); });
  const phone = await app.waitForEvent("window", { timeout: 20000 });
  await phone.waitForLoadState();
  await until(() => phone.evaluate(() => !!document.querySelector(".code-input")));
  const pairTitle = await phone.evaluate(() => document.querySelector("h1")?.textContent);
  await phone.fill(".code-input", code);
  await until(() => phone.evaluate(() => !!document.querySelector("#family")));
  await h.sleep(800);

  const rows = require("../../lib/i18n/table.js");
  const english = rows.filter((r) => r[0] !== r[1] && r[0] !== "{a} · {b}").map((r) => r[0]);
  const pat = (p) => new RegExp(`^${p.split(/(\{\w+\})/).map((x) => (/^\{\w+\}$/.test(x) ? ".+?" : x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))).join("")}$`);
  const pats = english.filter((p) => /\{\w+\}/.test(p)).map(pat), exact = new Set(english);
  const seen = new Set();
  const look = async () => {
    await h.sleep(500);
    const t = await phone.evaluate(() => {
      const out = [], SKIP = ".row-main > b, .person, .brand small, .place-now b, input, textarea, option";
      const tw = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      for (let n = tw.nextNode(); n; n = tw.nextNode()) { const v = n.nodeValue.trim(), el = n.parentElement; if (v && /[A-Za-z]{2}/.test(v) && el && !el.closest(SKIP) && el.getClientRects().length) out.push(v); }
      for (const el of document.querySelectorAll("[placeholder]")) out.push(el.getAttribute("placeholder"));
      return out;
    });
    t.forEach((x) => seen.add(x));
  };
  const open = async (sel, text) => { await phone.evaluate(([s, x]) => { const e = [...document.querySelectorAll(s)].find((b) => !x || b.textContent.includes(x)); if (e) e.click(); }, [sel, text]); await h.sleep(500); };
  const close = async () => { await phone.evaluate(() => { const b = [...document.querySelectorAll(".sheet-foot .btn")].find((x) => /Cancelar|Cancel/.test(x.textContent)); if (b) b.click(); }); await h.sleep(400); };

  ok("the pairing page is in Spanish already (the screen's language)", /Conecta con tu OpenSky/.test(pairTitle || ""), pairTitle);
  await phone.evaluate(() => window.scrollTo(0, 0)); await look();
  for (let y = 0; y < 30; y++) { const more = await phone.evaluate(() => { window.scrollBy(0, 700); return window.scrollY + innerHeight < document.body.scrollHeight - 5; }); await look(); if (!more) break; }
  await open("#calendars .add"); await look();
  for (const k of ["Google", "Outlook", "iCloud…", "En pantalla"]) { await open(".sheet .seg button", k); await look(); }
  await close();
  await open("#lists .add"); await look(); await close();
  await open("#chores .add"); await open(".sheet .seg button", "Algunos días"); await look(); await close();
  await open("#meals .add"); await look(); await close();
  await open("#family .add"); await look(); await close();
  const left = [...seen].filter((t) => exact.has(t) || pats.some((re) => re.test(t)));
  ok(`phone page: ${seen.size} texts seen, no untranslated English phrase`, seen.size > 120 && !left.length, left.slice(0, 40));
  const names = await phone.evaluate(() => [...document.querySelectorAll("#calendars .row-main > b")].map((b) => b.textContent));
  ok("the family's calendar names stay as typed (Family, not Familia)", names.includes("Family"), names);
  await phone.screenshot({ path: path.join(OUT, "phone-i18n-es.png"), fullPage: false });

  // switch to Français on the page: at once
  await phone.evaluate(() => { const s = [...document.querySelectorAll("#family select.input")].find((x) => [...x.options].some((o) => o.value === "fr")); s.value = "fr"; s.dispatchEvent(new Event("change")); });
  await h.sleep(900);
  const fr = await phone.evaluate(() => ({ head: document.querySelector("#family h2")?.textContent, lang: document.documentElement.lang }));
  ok("switching the language on the page: French at once", fr.lang === "fr" && /famille/i.test(fr.head || ""), fr);

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
module.exports.patchSettings = (s) => { s.locale = { ...(s.locale || {}), language: "es", locale: "es-ES" }; s.pages = [...new Set([...(s.pages || []), "chores", "meals", "food"])]; };
