// Photo frame mode: after photos.frameMinutes without a touch the screen shows the photos full screen with the time,
// date, weather and the next event; a touch ends it and does nothing else. Never while something is in progress
// (a popup, a timer), never asleep; Settings changes the minutes at once. (The minutes are set to ~3 s here.)
module.exports = async (page, h) => {
  const R = {}; const ok = (k, v, i) => { R[k] = v; h.log(`${v ? "PASS" : "FAIL"}  ${k}${i !== undefined ? "  — " + JSON.stringify(i) : ""}`); };
  const until = async (fn, n = 40) => { for (let i = 0; i < n && !(await fn()); i++) await h.sleep(500); return fn(); };
  const frameOn = () => page.evaluate(() => !!document.querySelector(".os-frame.shown"));
  const side = (code) => page.evaluate(code);
  const cdp = await page.context().newCDPSession(page);
  const finger = async (x, y) => { await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] }); await h.sleep(120); await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }); await h.sleep(500); };
  await until(() => page.evaluate(() => !!document.querySelector(".hd-photo .hd-ph-layer.shown")));

  const def = await side(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].frameMinutes);
  ok("photo frame after 10 minutes by default", def === 10, def);
  // ~3 seconds, for the test
  await side(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_FRAME_MINUTES", 0.05));   // (as Settings does; a module never hears its own)
  const t0 = Date.now();
  ok("without a touch, the frame comes on (photos full screen)", await until(frameOn), (Date.now() - t0) / 1000);
  await h.sleep(1500);
  const f = await page.evaluate(() => {
    const fr = document.querySelector(".os-frame"), r = fr.getBoundingClientRect(), img = fr.querySelector(".hd-ph-layer.shown img");
    return { full: r.width >= innerWidth - 1 && r.height >= innerHeight - 1, img: !!(img && img.naturalWidth), time: fr.querySelector(".os-frame-time").textContent, date: fr.querySelector(".os-frame-date").textContent,
      next: fr.querySelector(".os-frame-next").textContent, wx: fr.querySelector(".os-frame-wx").textContent, top: document.elementFromPoint(innerWidth / 2, innerHeight / 2).closest(".os-frame") !== null };
  });
  ok("it covers the whole screen with a photo, the time, the date and the next event", f.full && f.img && f.top && /\d:\d\d/.test(f.time) && f.date.length > 6 && /(Today|Tomorrow|day)/.test(f.next), f);
  await h.shot("photo-frame");

  // a finger on it: the frame goes, and the touch doesn't open what was underneath (an event on Home)
  const under = await page.evaluate(() => { const e = document.querySelector(".hd-week .hd-event"); const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await finger(under.x, under.y);
  await h.sleep(600);
  const after = await page.evaluate(() => ({ frame: !!document.querySelector(".os-frame"), editor: !!document.querySelector(".calendar-editor-modal") }));
  ok("a touch ends it, and doesn't open the event under the finger", !after.frame && !after.editor, after);

  // and it comes back when left alone again
  ok("left alone again, it comes back", await until(frameOn));
  await page.mouse.click(400, 400); await h.sleep(600);

  // not while a popup is open (Settings)
  await side(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN")); await h.sleep(800);
  await h.sleep(16000);
  ok("not while Settings is open", !(await frameOn()));
  await side(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close()); await h.sleep(300);

  // not while a timer runs
  await side(() => MM.getModules().withClass("MMM-OpenSky-Timer")[0].timers.push({ id: "t", remaining: 600, total: 600 }));
  await h.sleep(16000);
  ok("not while a timer runs", !(await frameOn()));
  await side(() => { MM.getModules().withClass("MMM-OpenSky-Timer")[0].timers.length = 0; });

  // sleep ends it; asleep it doesn't come on
  ok("(on again)", await until(frameOn));
  await side(() => MM.getModules().withClass("MMM-OpenSky-Home")[0].sendNotification("OPENSKY_SLEEP"));   // (as the sleep schedule does) await h.sleep(800);
  const slept = await page.evaluate(() => ({ frame: !!document.querySelector(".os-frame"), asleep: MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].isAsleep(), n: document.querySelectorAll(".os-frame").length, cls: [...document.querySelectorAll(".os-frame")].map((f) => f.className), homeFrame: !!MM.getModules().withClass("MMM-OpenSky-Home")[0].frame, sideOn: MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].frameOn }));
  await h.sleep(15000);
  ok("going to sleep ends it (fading out), and it stays off and gone while asleep", !slept.cls.includes("os-frame shown") && !slept.homeFrame && slept.asleep && !(await frameOn()) && !(await page.evaluate(() => !!document.querySelector(".os-frame"))), slept);
  await side(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].wake()); await h.sleep(800);

  // Settings → Photo frame after → Never: saved, and off at once
  await side(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].sendNotification("OPENSKY_SETTINGS_OPEN"));
  await until(() => page.evaluate(() => !!document.querySelector('[data-pref="frameMinutes"] + .osp-field')));
  await page.evaluate(() => { const s = document.querySelector('[data-pref="frameMinutes"]'); s.value = "0"; s.dispatchEvent(new Event("change")); });
  const saved = await until(() => page.evaluate(() => { const m = MM.getModules().withClass("MMM-OpenSky-Settings")[0]; return m.prefs && m.prefs.prefs.frameMinutes === 0; }));
  const now = await side(() => MM.getModules().withClass("MMM-OpenSky-Sidebar")[0].frameMinutes);
  await side(() => MM.getModules().withClass("MMM-OpenSky-Settings")[0].close());
  await h.sleep(16000);
  ok("Settings → Photo frame after → Never: saved, off at once (no restart)", saved && now === 0 && !(await frameOn()), { saved, now });

  const fails = Object.entries(R).filter(([, v]) => !v).map(([k]) => k);
  h.log(`SUMMARY: ${fails.length ? "FAILED: " + fails.join("; ") : "ALL CHECKS PASSED"} (${Object.keys(R).length} checks)`);
};
module.exports.writableSettings = true;
