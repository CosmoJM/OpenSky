/* The gate's pages: passcode, welcome (town search), "starting…". Plain script for every browser OpenSky supports
 * (iPadOS 16+ Safari, Chrome, Fire's Silk, Firefox): no modules, no build step. Words come from the page itself, which
 * the gate has already translated; the few added here are in data-* attributes or read from the server's answer. */
(function () {
  "use strict";
  var $ = function (id) { return document.getElementById(id); };

  function post(url, data) {
    return fetch(url, {
      method: "POST", credentials: "same-origin",
      headers: { "Content-Type": "application/json", "X-OpenSky": "1" },
      body: JSON.stringify(data)
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (body) { return { ok: r.ok, status: r.status, body: body }; });
    });
  }
  function showError(msg) { var e = $("error"); if (!e) return; e.textContent = msg || ""; e.hidden = !msg; }
  function busy(form, on) { Array.prototype.forEach.call(form.querySelectorAll("button, input"), function (x) { x.disabled = on; }); }
  var offline = "Couldn't reach OpenSky — check the Wi-Fi and try again.";

  /* ---------- passcode ---------- */
  var login = $("login");
  if (login) {
    login.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var code = $("passcode").value;
      if (!code) return;
      busy(login, true); showError("");
      post("/opensky-gate/login", { passcode: code }).then(function (r) {
        if (r.ok) {
          // a browser that refuses cookies (Private Browsing, "block all cookies") would just come back here: say why
          fetch("/opensky-gate/screen", { cache: "no-store", credentials: "same-origin" }).then(function (x) {
            if (x.status === 401) { busy(login, false); showError(login.getAttribute("data-nocookie")); return; }
            location.replace(login.getAttribute("data-next") || "/");
          }, function () { location.replace(login.getAttribute("data-next") || "/"); });
          return;
        }
        busy(login, false);
        showError(r.body.error || "Try again");
        $("passcode").value = ""; $("passcode").focus();
        if (r.body.wait) {   // too many tries: the button waits too
          var btn = login.querySelector("button"); btn.disabled = true;
          setTimeout(function () { btn.disabled = false; showError(""); }, r.body.wait * 1000);
        }
      }, function () { busy(login, false); showError(offline); });
    });
  }

  /* ---------- welcome ---------- */
  var welcome = $("welcome");
  if (welcome) {
    var place = null;
    var town = $("town"), find = $("find"), list = $("places"), picked = $("picked"), open = $("open");
    var search = function () {
      var q = town.value.trim();
      if (!q) return;
      find.disabled = true; showError("");
      fetch("/opensky-gate/place?q=" + encodeURIComponent(q), { credentials: "same-origin" })
        .then(function (r) { return r.json(); })
        .then(function (d) {
          find.disabled = false;
          list.innerHTML = "";
          if (d.error) { showError(d.error); return; }
          if (!d.places || !d.places.length) { showError(town.getAttribute("data-none") || "No place by that name — try the nearest bigger town, or add the state or country."); return; }
          d.places.forEach(function (p, i) {
            var b = document.createElement("button");
            b.type = "button"; b.className = "place"; b.setAttribute("role", "option");
            b.textContent = p.label;
            b.addEventListener("click", function () { choose(p, b); });
            list.appendChild(b);
            if (i === 0 && d.places.length === 1) choose(p, b);
          });
          list.hidden = false;
        }, function () { find.disabled = false; showError(offline); });
    };
    var choose = function (p, b) {
      place = p;
      Array.prototype.forEach.call(list.children, function (x) { x.setAttribute("aria-selected", String(x === b)); });
      picked.textContent = "✓ " + p.label;
      picked.hidden = false;
    };
    if (find) {
      find.addEventListener("click", search);
      town.addEventListener("keydown", function (e) { if (e.key === "Enter") { e.preventDefault(); search(); } });
      town.addEventListener("input", function () { place = null; picked.hidden = true; });
    }
    open.addEventListener("change", function () {
      ["passcode", "passcode2"].forEach(function (id) { $(id).disabled = open.checked; $(id).parentNode.classList.toggle("dim", false); });
      $("passcode").classList.toggle("dim", open.checked); $("passcode2").classList.toggle("dim", open.checked);
    });
    welcome.addEventListener("submit", function (ev) {
      ev.preventDefault();
      var tz = ""; try { tz = Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch (e) { /* old browser */ }
      var data = { open: open.checked, passcode: $("passcode").value, passcode2: $("passcode2").value, timezone: tz };
      if (find) { data.family = $("family").value; data.place = place; }
      busy(welcome, true); showError("");
      post("/opensky-gate/welcome", data).then(function (r) {
        if (r.ok) { location.replace("/"); return; }
        busy(welcome, false); open.dispatchEvent(new Event("change"));
        showError(r.body.error || "Try again");
      }, function () { busy(welcome, false); showError(offline); });
    });
  }

  /* ---------- starting: try again until OpenSky answers ---------- */
  var retry = document.querySelector("[data-retry]");
  if (retry) {
    var target = retry.getAttribute("data-retry") || "/";
    var tick = function () {
      fetch("/opensky-gate/health", { cache: "no-store", credentials: "same-origin" })
        .then(function (r) { if (r.ok) location.replace(target); else setTimeout(tick, 2000); }, function () { setTimeout(tick, 3000); });
    };
    setTimeout(tick, 2000);
  }
})();
