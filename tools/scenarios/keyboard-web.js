// The on-screen keyboard in web pages (#32): a real tap in a text box inside an embedded page — also a search box
// inside web components (shadow DOM), as Home Assistant builds them — brings up OpenSky's keyboard, which types
// into the page like a real keyboard (letters, capitals, backspace, Return submits a form, new lines in a notes box);
// tapping elsewhere in the page hides it; the keyboard button opens it by hand; the page gets shorter so the box stays
// in sight; leaving the page hides it.
const FORM = "http://localhost:8083/modules/opensky-fixtures/embed-form.html";

module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 40) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const VIEW = ".opensky-embed-form .oe-root webview";
  const inView = (js) => page.evaluate(([sel, j]) => { const v = document.querySelector(sel); return v ? v.executeJavaScript(j).catch((e) => "ERR " + e.message) : null; }, [VIEW, js]);
  const kbOpen = () => page.evaluate(() => { const k = document.querySelector(".okb"); return !!k && !k.hidden; });
  // a real tap (mouse at screen coordinates) on an element inside the page
  const tapIn = async (js) => {
    const r = await inView(`(() => { const e = ${js}; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2 }; })()`);
    const v = await page.evaluate((sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return { x: b.x, y: b.y }; }, VIEW);
    await page.mouse.click(v.x + r.x, v.y + r.y);
    await h.sleep(400);
  };
  const key = async (k) => { await page.evaluate((kk) => document.querySelector(`.okb .okb-key[data-key="${kk}"]`).click(), k); await h.sleep(120); };
  const typeOn = async (text) => { for (const ch of text) await key(ch === " " ? "{space}" : ch.toLowerCase()); };

  await h.tap(".os-page-form");
  await until(async () => (await inView("document.getElementById('hello')?.textContent")) === "Form page");
  ok("the test page (with a Home Assistant-style search box inside web components) loads", (await inView("document.getElementById('hello')?.textContent")) === "Form page");

  // the search box deep inside shadow DOM
  await tapIn("deepInput()");
  ok("tap in a search box inside web components → OpenSky's keyboard comes up", await until(kbOpen, 12));
  const shiftOn = await page.evaluate(() => document.querySelector('.okb-key[data-key="{shift}"]').classList.contains("on"));
  await typeOn("tacos"); await key("{back}"); await typeOn("o");
  const searched = await inView("window.searched");
  ok("typing there: 'tacoo' after a backspace, the page's own search sees it (input events), no capital in a search box", searched === "tacoo" && !shiftOn, { searched, shiftOn });
  const shorter = await page.evaluate(() => { const r = document.querySelector(".opensky-embed-form .oe-root").getBoundingClientRect(), k = document.querySelector(".okb").getBoundingClientRect(); return r.bottom <= k.top + 1; });
  ok("the page gets shorter, so nothing in it is hidden behind the keyboard", shorter);
  await h.shot("keyboard-web");

  // a plain box in a form: capital first letter, Return submits
  await tapIn("document.getElementById('plain')");
  await until(kbOpen, 8);
  const cap = await page.evaluate(() => document.querySelector('.okb-key[data-key="{shift}"]').classList.contains("on"));
  await typeOn("hi there"); await key("{enter}");
  const plain = await inView("[document.getElementById('plain').value, window.submitted]");
  ok("a plain box: starts with a capital ('Hi there'), Return submits its form", cap && JSON.stringify(plain) === '["Hi there",1]', plain);

  // a notes box: Return is a new line
  await tapIn("document.getElementById('notes')");
  await until(kbOpen, 8);
  await typeOn("a"); await key("{enter}"); await typeOn("b");
  const notes = await inView("document.getElementById('notes').value");
  ok("a notes box: Return makes a new line", notes === "A\nb", notes);

  // a username box: no capital first letter
  await tapIn("document.getElementById('user')");
  await until(kbOpen, 8);
  await typeOn("dan");
  ok("a username box: no capital first letter ('dan')", (await inView("document.getElementById('user').value")) === "dan");
  await tapIn("document.getElementById('notes')");
  await until(kbOpen, 8);

  // accents (hold a letter) and numbers work the same way
  await key("{numbers}"); await key("4"); await key("2");
  ok("numbers type into the page too", (await inView("document.getElementById('notes').value")) === "A\nb42");

  // tap something that isn't a box → it hides
  await tapIn("document.getElementById('btn')");
  ok("tap a button in the page → the keyboard goes away", await until(async () => !(await kbOpen()), 8));
  ok("…and the page is full height again", await page.evaluate(() => !document.body.classList.contains("kb-open")));

  // the hide key, then tapping the same box again brings it back
  await tapIn("document.getElementById('plain')");
  await until(kbOpen, 8);
  await key("{hide}");
  const hid = !(await kbOpen());
  await tapIn("document.getElementById('plain')");
  ok("hide key closes it; tapping the box again opens it again", hid && await until(kbOpen, 8));

  // by hand: the keyboard button, typing into whatever has the focus in the page
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Keyboard")[0].hideKeyboard());
  await inView("document.getElementById('plain').value = ''; document.getElementById('plain').focus(); 1");
  await page.evaluate(() => document.querySelector(".opensky-embed-form .oe-kbd").click());
  await until(kbOpen, 8);
  await typeOn("ok");
  ok("the keyboard button opens it by hand and types into the page", (await inView("document.getElementById('plain').value")) === "ok", await inView("document.getElementById('plain').value"));
  await page.evaluate(() => document.querySelector(".opensky-embed-form .oe-kbd").click());
  ok("…and the same button closes it", await until(async () => !(await kbOpen()), 8));

  // leaving the page hides it
  await tapIn("document.getElementById('plain')");
  await until(kbOpen, 8);
  await h.tap(".os-page-home");
  ok("going to another page hides the keyboard", await until(async () => !(await kbOpen()), 8));

  // OpenSky's own boxes still work as before (Add Event title)
  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.patchSettings = (s) => { s.embeds = { ...(s.embeds || {}), form: { title: "Form", url: FORM } }; s.pages = ["home", "calendar", "form", "timer"]; };
