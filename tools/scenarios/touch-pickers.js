// Touch pickers: a user could not drag to scroll the screen's dropdowns ("I have to use a keyboard to scroll down").
// The browser's own <select> / time / date pickers open in a separate native popup a finger can't scroll. They are
// replaced by in-page pickers (lib/client/picker.js): a list that scrolls with a finger, tap grids for times and dates.
// Real touch events (Chrome DevTools Input.dispatchTouchEvent) check the finger drag and the taps.
module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 30) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(200); return fn(); };
  const cdp = await page.context().newCDPSession(page);
  const centre = (sel) => page.evaluate((s) => { const e = typeof s === "string" ? document.querySelector(s) : null; if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, sel);
  const finger = async (x, y) => {   // a finger tap: down, short hold, up at the same spot
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await h.sleep(120);
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await h.sleep(350);
  };
  const tapSel = async (sel) => { const c = await centre(sel); if (!c) throw new Error("not found: " + sel); await finger(c.x, c.y); };
  const tapText = async (sel, text) => {
    const c = await page.evaluate(([s, t]) => { const e = [...document.querySelectorAll(s)].find((x) => x.textContent.trim() === t); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; }, [sel, text]);
    if (!c) throw new Error(`not found: ${sel} "${text}"`); await finger(c.x, c.y);
  };
  const visibleNative = (root) => page.evaluate((r) => [...document.querySelectorAll(`${r} select, ${r} input[type=time], ${r} input[type=date]`)].filter((e) => e.getClientRects().length).length, root);
  const pickerOpen = () => page.evaluate(() => !!document.querySelector(".osp-overlay"));
  const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  for (let i = 0; i < 20 && !(await page.evaluate(() => document.querySelectorAll(".hd-week .hd-event").length)); i++) await h.sleep(500);

  // 1. Add Event: no native date/time pickers left, four touch fields instead
  await h.tap(".hd-add"); await until(() => page.evaluate(() => !!document.querySelector(".calendar-editor-modal"))); await h.sleep(800);   // (it slides in; a person taps once it has stopped)
  const fields = await page.evaluate(() => [...document.querySelectorAll(".calendar-editor-modal .osp-field")].filter((e) => e.getClientRects().length).map((e) => e.textContent.trim()));
  ok("event editor: no native date/time pickers; 4 touch fields show the date and time", (await visibleNative(".calendar-editor-modal")) === 0 && fields.length === 4 && /\d/.test(fields[1]), fields);

  // 2. start time by finger: 7 → PM → :30 → Done
  await tapSel("#event-start-time + .osp-field");
  const tp = await until(() => page.evaluate(() => { const o = document.querySelector(".osp-overlay.osp-kind-time"); return o && { hours: o.querySelectorAll(".osp-h12 .osp-cell").length, mins: o.querySelectorAll(".osp-mins .osp-cell").length, title: o.querySelector(".osp-title").textContent }; }));
  ok("time picker opens (12 hours + AM/PM, minutes in 5s, titled like the field), the keyboard stays closed", tp && tp.hours === 12 && tp.mins >= 12 && tp.title === "Start Time" && !(await page.evaluate(() => document.body.classList.contains("kb-open"))), tp);
  await tapText(".osp-h12 .osp-cell", "7"); await tapText(".osp-seg .osp-cell", "PM"); await tapText(".osp-mins .osp-cell", ":30");
  const preview = await page.evaluate(() => document.querySelector(".osp-preview").textContent);
  await tapText(".osp-btn", "Done");
  const st = await page.evaluate(() => ({ v: document.getElementById("event-start-time").value, t: document.querySelector("#event-start-time + .osp-field").textContent.trim() }));
  ok("taps set the time: 19:30 saved in the form, the field says 7:30 PM", !(await pickerOpen()) && st.v === "19:30" && /7:30\s?PM/.test(st.t) && /7:30/.test(preview), { st, preview });

  // 3. Cancel leaves it unchanged
  await tapSel("#event-start-time + .osp-field"); await until(pickerOpen);
  await tapText(".osp-h12 .osp-cell", "3"); await tapText(".osp-btn", "Cancel");
  ok("Cancel keeps the time", !(await pickerOpen()) && (await page.evaluate(() => document.getElementById("event-start-time").value)) === "19:30");

  // 4. dates: next month, the 15th; the end date follows (end before start is moved) and its field shows it
  const target = new Date(new Date().getFullYear(), new Date().getMonth() + 1, 15);
  await tapSel("#event-start-date + .osp-field"); await until(() => page.evaluate(() => !!document.querySelector(".osp-overlay.osp-kind-date")));
  await tapSel(".osp-next"); await tapText(".osp-day", "15");
  const dt = await page.evaluate(() => ({ s: document.getElementById("event-start-date").value, e: document.getElementById("event-end-date").value, eText: document.querySelector("#event-end-date + .osp-field").textContent.trim() }));
  const day15 = target.toLocaleDateString("en-US", { month: "short", day: "numeric" });
  ok("date picker: a month to tap; the end date follows and its field updates", !(await pickerOpen()) && dt.s === ymd(target) && dt.e === ymd(target) && dt.eText.includes(day15), dt);

  // 5. end time 8:00 PM, then Add: saved with the picked times
  await tapSel("#event-end-time + .osp-field"); await until(pickerOpen);
  await tapText(".osp-h12 .osp-cell", "8"); await tapText(".osp-seg .osp-cell", "PM"); await tapText(".osp-mins .osp-cell", ":00"); await tapText(".osp-btn", "Done");
  await page.evaluate(() => { document.getElementById("event-title").value = "Picker test"; });
  await page.evaluate(() => [...document.querySelectorAll(".event-btn-primary")].pop().click());
  await until(() => page.evaluate(() => !document.querySelector(".calendar-editor-modal")));
  const file = require("path").join(__dirname, "..", "out", "local-calendar.test.json");
  let ev = null;
  for (let i = 0; i < 15 && !ev; i++) { await h.sleep(300); try { ev = JSON.parse(require("fs").readFileSync(file, "utf8")).events.find((e) => e.title === "Picker test"); } catch (e) { /* not yet */ } }
  const s = ev && new Date(ev.start), e2 = ev && new Date(ev.end);
  ok("the event is saved with the picked date and times (19:30–20:00 on the 15th)", ev && ymd(s) === ymd(target) && s.getHours() === 19 && s.getMinutes() === 30 && e2.getHours() === 20 && e2.getMinutes() === 0, ev);

  // 6. a long list scrolls with a finger drag, the drag picks nothing, a tap picks
  await page.evaluate(() => {
    const box = document.createElement("div"); box.id = "osp-test"; box.style.cssText = "position:fixed;left:400px;top:300px;z-index:5000;width:400px";
    box.innerHTML = `<select class="ost-select" data-osp-title="Long list">${Array.from({ length: 40 }, (_, i) => `<option value="v${i}">Choice ${i}</option>`).join("")}</select>`;
    document.body.appendChild(box); window.OpenSkyPicker.enhance(box);
  });
  await tapSel("#osp-test .osp-field"); await until(pickerOpen);
  const L = await page.evaluate(() => { const l = document.querySelector(".osp-list"); const r = l.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height - 40, top: l.scrollTop, max: l.scrollHeight - l.clientHeight }; });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: L.x, y: L.y }] });
  for (let i = 1; i <= 12; i++) { await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: L.x, y: L.y - i * 30 }] }); await h.sleep(16); }
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await h.sleep(700);
  const after = await page.evaluate(() => ({ top: document.querySelector(".osp-list").scrollTop, value: document.querySelector("#osp-test select").value }));
  ok("long list: a finger drag scrolls it, picks nothing, and the list stays open", L.max > 300 && after.top > 150 && after.value === "v0" && await pickerOpen(), { L, after });
  await tapText(".osp-option", "Choice 12");
  const picked = await page.evaluate(() => ({ v: document.querySelector("#osp-test select").value, t: document.querySelector("#osp-test .osp-field").textContent.trim() }));
  ok("long list: a tap picks that choice and closes", !(await pickerOpen()) && picked.v === "v12" && picked.t === "Choice 12", picked);
  await page.evaluate(() => document.getElementById("osp-test").remove());

  // 7. Settings: its dropdowns too (Trash day saves; Sleep's unavailable choices are greyed out)
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await until(() => page.evaluate(() => !!document.querySelector('[data-pref="trashDay"] + .osp-field')));
  ok("Settings: no native dropdowns left", (await visibleNative(".ost-overlay")) === 0, await visibleNative(".ost-overlay"));
  await page.evaluate(() => document.querySelector('[data-pref="trashDay"] + .osp-field').scrollIntoView({ block: "center" })); await h.sleep(300);
  await tapSel('[data-pref="trashDay"] + .osp-field'); await until(pickerOpen);
  const rows = await page.evaluate(() => [...document.querySelectorAll(".osp-option")].map((o) => o.textContent.trim()));
  await tapText(".osp-option", "Wednesday");
  const saved = await until(() => page.evaluate(() => { const m = MM.getModules().withClass("MMM-OpenSky-Settings")[0]; return m.prefs && m.prefs.prefs && m.prefs.prefs.trashDay === "wednesday"; }));
  ok("Settings → Trash day: the list shows all its choices; a tap saves Wednesday", rows.length === 6 && rows.includes("Wednesday") && saved, { rows, saved });
  const so = await page.evaluate(() => { const s = document.querySelector("[data-screenoff]"); return { native: [...s.options].map((o) => o.disabled) }; });
  await page.evaluate(() => document.querySelector("[data-screenoff] + .osp-field").scrollIntoView({ block: "center" })); await h.sleep(300);
  await tapSel("[data-screenoff] + .osp-field"); await until(pickerOpen);
  const soRows = await page.evaluate(() => [...document.querySelectorAll(".osp-option")].map((o) => o.disabled));
  ok("Settings → Sleep turns off by: same choices, unavailable ones greyed out", JSON.stringify(soRows) === JSON.stringify(so.native), { soRows, so });

  // 8. the auto-return (and closing Settings) closes an open picker
  await page.evaluate(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_IDLE_RESET")); await h.sleep(600);
  ok("the auto-return closes an open picker with Settings", !(await pickerOpen()) && !(await page.evaluate(() => { const p = document.querySelector(".ost-overlay"); return p && !p.hidden; })));
  await h.shot("touch-pickers");

  const f = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${f.length ? "FAILED: " + f.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;   // (Settings → Trash day saves: a copy, never the fixtures)
