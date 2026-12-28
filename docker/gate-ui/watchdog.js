/* OpenSky's screen watchdog (Docker): added to every screen's page by the gate (docker/gate.js).
 *
 * A tablet's browser stays open for weeks while the server behind it restarts (Restart OpenSky, phone setup's Finish,
 * a new version, a power cut) and its Wi-Fi comes and goes. This keeps the screen right without anyone touching it:
 *  - OpenSky restarted (a new boot id) → reload once it answers again
 *  - the page never finished loading (it came while OpenSky was restarting) → reload once OpenSky answers
 *  - the family passcode was changed on another screen → back to the passcode page
 *  - no answer for a while → a small "Reconnecting…" note in a corner (the screen keeps showing what it had); once
 *    OpenSky answers again, a reload: the live connection may not notice a dropped Wi-Fi for up to a minute, and
 *    changes made meanwhile (a list, an event) are never sent again — a fresh page has them all
 * Plain script for every supported browser (iPadOS 16+ Safari, Chrome, Silk, Firefox).
 */
(function () {
  "use strict";
  var me = document.currentScript;
  var boot = (me && me.getAttribute("data-boot")) || "";
  var EVERY = 10000, LOAD_LIMIT = 45000;
  var fails = 0, timer = null, busy = false, note = null, wasOut = false;
  var WORDS = { es: "Reconectando…", fr: "Reconnexion…", de: "Verbinde neu …", pt: "Reconectando…" };

  function lang() {
    var l = (window.config && window.config.language) || document.documentElement.lang || "en";
    return String(l).slice(0, 2);
  }
  function showNote(on) {
    if (!on) { if (note) note.style.display = "none"; return; }
    if (!document.body) return;
    if (!note) {
      note = document.createElement("div");
      note.setAttribute("role", "status");
      note.className = "opensky-reconnecting";
      var s = note.style;
      s.position = "fixed"; s.right = "16px"; s.bottom = "16px"; s.zIndex = "2147483647";
      s.padding = "10px 18px"; s.borderRadius = "999px"; s.background = "rgba(31,41,51,.88)"; s.color = "#fff";
      s.font = "600 18px/1.2 'Segoe UI','Helvetica Neue',-apple-system,Roboto,Arial,sans-serif"; s.pointerEvents = "none";
      document.body.appendChild(note);
    }
    note.textContent = WORDS[lang()] || "Reconnecting…";
    note.style.display = "block";
  }

  // A reload that keeps failing must not spin: at most a few quick ones, then once a minute
  function reload() {
    var n = 0, last = 0;
    try { n = Number(sessionStorage.getItem("opensky.wd.n")) || 0; last = Number(sessionStorage.getItem("opensky.wd.t")) || 0; } catch (e) { /* private mode */ }
    var now = Date.now();
    if (now - last > 5 * 60000) n = 0;
    if (n >= 3 && now - last < 60000) return;
    try { sessionStorage.setItem("opensky.wd.n", String(n + 1)); sessionStorage.setItem("opensky.wd.t", String(now)); } catch (e) { /* private mode */ }
    location.reload();
  }

  function loaded() {
    // MagicMirror drew its modules: the page is complete
    return !!document.querySelector(".module.MMM-OpenSky-Sidebar, .module");
  }

  function check() {
    if (busy) return;
    busy = true;
    var ctl = typeof AbortController === "function" ? new AbortController() : null;
    var stop = setTimeout(function () { if (ctl) ctl.abort(); }, 6000);
    fetch("/opensky-gate/health", { cache: "no-store", credentials: "same-origin", signal: ctl ? ctl.signal : undefined })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (d) { return { ok: r.ok, d: d }; }); })
      .then(function (x) {
        clearTimeout(stop); busy = false;
        if (!x.ok || !x.d.ok) { fail(); return; }
        fails = 0; showNote(false);
        if (wasOut) { wasOut = false; return reload(); }             // back after an outage: everything fresh
        if (x.d.signedIn === false) return reload();               // the gate sends it to the passcode page
        if (boot && x.d.boot && x.d.boot !== boot) return reload(); // OpenSky restarted: start fresh with it
        if (!loaded() && performance.now() > LOAD_LIMIT) return reload();
        try { sessionStorage.removeItem("opensky.wd.n"); } catch (e) { /* private mode */ }
      }, function () { clearTimeout(stop); busy = false; fail(); });
  }
  function fail() { fails++; if (fails >= 2) { showNote(true); wasOut = true; } }

  // Keep the screen on (a wall screen shouldn't lock itself). Browsers allow this only on https:// pages; on plain
  // http:// the tablet's own setting (Auto-Lock: Never, Fully Kiosk's "Keep screen on") does it. A page that's hidden
  // loses the lock, so it's asked again whenever the page shows.
  var lock = null;
  function keepAwake() {
    if (!window.isSecureContext || !navigator.wakeLock || document.hidden || lock) return;
    navigator.wakeLock.request("screen").then(function (l) { lock = l; l.addEventListener("release", function () { lock = null; }); }, function () { /* not allowed now */ });
  }
  document.addEventListener("visibilitychange", keepAwake);
  document.addEventListener("pointerdown", keepAwake, { passive: true });   // (some browsers want a touch first)
  keepAwake();

  function schedule() { clearInterval(timer); timer = setInterval(function () { if (!document.hidden) check(); }, EVERY); }
  document.addEventListener("visibilitychange", function () { if (!document.hidden) check(); });
  window.addEventListener("online", check);
  window.addEventListener("pageshow", function (e) { if (e.persisted) check(); });   // back from the browser's page cache
  window.addEventListener("focus", check);
  setTimeout(check, LOAD_LIMIT + 1000);   // a page that never finished loading
  schedule();
})();
