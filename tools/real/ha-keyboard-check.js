// REAL check of the on-screen keyboard in a Home Assistant page (#32; not part of test-all). Read-only: it opens
// Home Assistant's sign-in page in a web page (if it lists users first, it switches to the username / password form
// instead, which sends nothing), taps the text box, types "test" with OpenSky's keyboard, checks the box has it, then clears it.
// It never presses Return or Log in.
//   HA_URL=http://<home-assistant>:8123 node tools/harness.js tools/real/ha-keyboard-check.js
const HA = process.env.HA_URL;
module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 60) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(250); return fn(); };
  const VIEW = ".opensky-embed-ha .oe-root webview";
  const inView = (js) => page.evaluate(([sel, j]) => { const v = document.querySelector(sel); return v ? v.executeJavaScript(j).catch((e) => "ERR " + e.message) : null; }, [VIEW, js]);
  // every text box on the page, through web components
  const FIND = `(() => { const out = []; const walk = (root) => { root.querySelectorAll("*").forEach((e) => { if (e.tagName === "INPUT" && /^(text|email|password|)$/i.test(e.getAttribute("type") || "")) out.push(e); if (e.shadowRoot) walk(e.shadowRoot); }); }; walk(document); return out; })()`;
  await h.tap(".os-page-ha");
  await h.sleep(6000);
  // a "pick your user" list first (trusted network): don't pick a user (Log in would sign in) — switch to the
  // username / password form ("log in another way"), which sends nothing
  await inView(`(() => { let hit = null; const walk = (root) => { root.querySelectorAll("*").forEach((e) => { if (!hit && e.tagName === "HA-LIST-ITEM-BUTTON") hit = e; if (e.shadowRoot) walk(e.shadowRoot); }); }; walk(document); if (hit) hit.click(); return !!hit; })()`);
  const found = await until(async () => (await inView(`${FIND}.length`)) > 0, 80);
  ok("Home Assistant's page loads in OpenSky, with a text box (inside its web components)", !!found, await inView("location.pathname"));
  const r = await inView(`(() => { const e = ${FIND}[0]; const b = e.getBoundingClientRect(); return { x: b.x + b.width / 2, y: b.y + b.height / 2, name: e.name || e.id || e.getAttribute("autocomplete") }; })()`);
  const v = await page.evaluate((sel) => { const b = document.querySelector(sel).getBoundingClientRect(); return { x: b.x, y: b.y }; }, VIEW);
  await page.mouse.click(v.x + r.x, v.y + r.y); await h.sleep(600);
  const open = await until(() => page.evaluate(() => { const k = document.querySelector(".okb"); return !!k && !k.hidden; }), 12);
  ok("a tap in Home Assistant's box brings up OpenSky's keyboard", open, r.name);
  if (open) {
    for (const ch of "test") { await page.evaluate((k) => document.querySelector(`.okb .okb-key[data-key="${k}"]`).click(), ch); await h.sleep(150); }
    const val = await inView(`${FIND}[0].value`);
    ok("typing goes into Home Assistant's username box: 'test' (no capital in a username; nothing submitted)", val === "test", val);
    await h.shot("ha-keyboard");
    await inView(`(() => { const e = ${FIND}[0]; e.value = ""; e.dispatchEvent(new Event("input", { bubbles: true, composed: true })); return 1; })()`);
  }
  const f = Object.entries(R).filter(([, x]) => !x).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.patchSettings = (s) => { s.embeds = { ha: { title: "HA", url: HA } }; s.pages = ["home", "ha"]; };
