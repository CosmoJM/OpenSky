/* The gate: OpenSky's front door in Docker (port 8080, the only port the container needs).
 *
 *   /opensky-gate/…   its own pages: the first visit's welcome (family name, town, passcode), the passcode page,
 *                     the "starting…" page, the web-app manifest and icons, health, and which screen this is
 *   /setup/…          phone setup (MMM-OpenSky-Setup's server, which listens inside the container only while the
 *                     pairing card is open); it has its own pairing code, so no passcode is asked here
 *   everything else   MagicMirror (the screen, its files, /config and the socket.io connection) — only for a browser
 *                     that entered the family passcode (or anyone, when the family chose no passcode)
 *
 * Plain Node, no dependencies. Every page has a strict Content-Security-Policy (no inline script or style).
 */
"use strict";
const http = require("http");
const net = require("net");
const fs = require("fs");
const path = require("path");
const REPO = path.resolve(__dirname, "..");
const { Access, COOKIE, MIN_LENGTH, cookieHeader, parseCookies } = require(path.join(REPO, "lib", "access.js"));
const firstRun = require(path.join(REPO, "lib", "first-run.js"));
const I18N_ROWS = require(path.join(REPO, "lib", "i18n", "table.js"));

const UI = path.join(__dirname, "gate-ui");
// addresses people use for OpenSky behind a reverse proxy (OPENSKY_PUBLIC_URL, as phone setup uses them)
const PUBLIC_HOSTS = String(process.env.OPENSKY_PUBLIC_URL || "").split(",").map((u) => { try { return new URL(u.trim()).host; } catch (e) { return ""; } }).filter(Boolean);
const PUBLIC_NAMES = PUBLIC_HOSTS.map((h) => h.replace(/:\d+$/, "").replace(/^\[|\]$/g, "").toLowerCase());

/* ---------- the name OpenSky was reached by (DNS rebinding) ----------
 * A web page can point a name of its own at this computer's address and then talk to OpenSky as "its own" site. That
 * matters while OpenSky has no passcode yet (the welcome) or when the family turned it off. So the gate only answers
 * to names nobody outside the home can own: an address (192.168.1.20, [fd00::5]), localhost, a one-word name (nas),
 * a home name (.local, .lan, .home, .internal, .home.arpa, .localdomain, Tailscale's .ts.net), and the addresses in
 * OPENSKY_PUBLIC_URL (a reverse proxy's name, say). */
const HOME_SUFFIXES = [".local", ".lan", ".home", ".internal", ".home.arpa", ".localdomain", ".localhost", ".ts.net"];
function hostAllowed(hostHeader) {
  const raw = String(hostHeader || "").trim().toLowerCase();
  if (!raw) return false;
  const name = raw.startsWith("[") ? raw.slice(1, raw.indexOf("]")) : raw.replace(/:\d+$/, "");
  if (!name) return false;
  if (net.isIP(name)) return true;
  if (name === "localhost" || !name.includes(".")) return /^[a-z0-9-]+$/.test(name);
  if (PUBLIC_NAMES.includes(name)) return true;
  return HOME_SUFFIXES.some((s) => name.endsWith(s)) && /^[a-z0-9.-]+$/.test(name);
}
const LANGS = ["en", "es", "fr", "de", "pt"];
const HOP = ["connection", "keep-alive", "proxy-connection", "transfer-encoding", "upgrade", "te", "trailer", "proxy-authorization"];
const STATIC = {
  "/opensky-gate/gate.css": ["gate.css", "text/css; charset=utf-8"],
  "/opensky-gate/gate.js": ["gate.js", "text/javascript; charset=utf-8"],
  "/opensky-gate/mark.png": ["mark.png", "image/png"],
  "/opensky-gate/icon-192.png": ["icon-192.png", "image/png"],
  "/opensky-gate/icon-512.png": ["icon-512.png", "image/png"],
  "/opensky-gate/apple-touch-icon.png": ["apple-touch-icon.png", "image/png"]
};
const esc = (t) => String(t == null ? "" : t).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/* ---------- words ---------- */
const TABLE = Object.fromEntries(LANGS.slice(1).map((code, i) => [code, Object.fromEntries(I18N_ROWS.map((r) => [r[0], r[i + 1]]))]));
function words(lang) {
  const t = TABLE[lang] || {};
  return (s, vars = {}) => String(t[s] || s).replace(/\{(\w+)\}/g, (m, k) => (k in vars ? vars[k] : m));
}

/* ---------- tries: a wrong passcode slows that device down (and everyone, if many devices are guessing) ---------- */
// Checking a passcode is slow on purpose (scrypt): one at a time per device and a few at once in all, so a flood of
// guesses can't keep the gate busy for everyone else.
// Wrong tries in all, from every device: 30 a minute and 200 a day. A device that is already signed in never waits, so
// even a long wait only slows down someone guessing (4 digits would take weeks), not the family's tablets.
const PER_MINUTE = 30, PER_DAY = 200;
class Tries {
  constructor() { this.by = new Map(); this.recent = []; this.day = []; this.busy = new Map(); this.checking = 0; }
  wait(key) {
    const now = Date.now();
    this.recent = this.recent.filter((t) => now - t < 60000);
    this.day = this.day.filter((t) => now - t < 86400000);
    const globalWait = Math.max(this.recent.length >= PER_MINUTE ? 60 : 0,
      this.day.length >= PER_DAY ? Math.ceil((this.day[this.day.length - PER_DAY] + 86400000 - now) / 1000) : 0);
    const e = this.by.get(key);
    const busy = this.busy.get(key) || this.checking >= 4 ? 2 : 0;
    return Math.max(globalWait, busy, e && e.until > now ? Math.ceil((e.until - now) / 1000) : 0);
  }
  begin(key) { this.busy.set(key, true); this.checking++; }
  end(key) { this.busy.delete(key); this.checking = Math.max(0, this.checking - 1); }
  fail(key) {
    const now = Date.now();
    this.recent.push(now);
    this.day.push(now);
    if (this.day.length > PER_DAY * 2) this.day.splice(0, this.day.length - PER_DAY * 2);
    const e = this.by.get(key) || { fails: 0, until: 0 };
    e.fails++;
    // 5 free tries, then 30 s, doubling up to 15 minutes
    if (e.fails >= 5) e.until = now + Math.min(15 * 60, 30 * 2 ** Math.min(5, e.fails - 5)) * 1000;
    this.by.set(key, e);
    if (this.by.size > 5000) this.by.clear();
  }
  ok(key) { this.by.delete(key); }
}

function create({ data, port, mmPort, setupPort, settingsFile, restart }) {
  const access = new Access(data);
  const tries = new Tries();
  // MagicMirror's state, told by the supervisor (starting / stopped) and confirmed by asking it (up). Screens are only
  // passed on while it's up, so a browser never loads half a page from a MagicMirror that's going away. `boot` changes
  // each time it comes up: the screens' watchdog reloads when it sees a new one.
  const mm = { state: "down", boot: "", checked: 0 };

  const settings = () => { try { const v = JSON.parse(fs.readFileSync(settingsFile, "utf8")); return v && typeof v === "object" && !Array.isArray(v) ? v : null; } catch (e) { return null; } };
  const langFor = (req) => {
    const s = settings();
    const l = s && s.locale && s.locale.language;
    if (LANGS.includes(l)) return l;
    const al = String(req.headers["accept-language"] || "").toLowerCase().match(/[a-z]{2}/g) || [];
    return al.find((x) => LANGS.includes(x)) || "en";
  };
  const familyName = () => { const s = settings(); return (s && s.family && s.family.name) || ""; };
  const secure = (req) => String(req.headers["x-forwarded-proto"] || "").split(",")[0].trim() === "https";
  // Which device is trying: its address, and behind a reverse proxy (every visitor comes from the proxy's address) the
  // address the proxy says it came from too, so one person's wrong tries don't lock out every new tablet. (A device can
  // make that up; the limits for all devices together above still hold.)
  const clientKey = (req) => {
    const fwd = String(req.headers["x-forwarded-for"] || "").split(",").map((s) => s.trim()).filter(Boolean).pop() || "";
    return `${req.socket.remoteAddress || "?"}|${fwd.slice(0, 64)}`;
  };
  const screenOf = (req) => access.fresh().read(parseCookies(req.headers.cookie)[COOKIE]);
  // A page from another site must not use OpenSky through a family member's browser (cross-site WebSocket hijacking):
  // the live connection and its fallback only from OpenSky's own pages. Browsers always send Origin for these.
  const foreignOrigin = (req) => {
    const o = req.headers.origin;
    if (!o || o === "null") return !!o;
    let host; try { host = new URL(o).host.toLowerCase(); } catch (e) { return true; }
    const ours = [req.headers.host, ...String(req.headers["x-forwarded-host"] || "").split(","), ...PUBLIC_HOSTS].map((h) => String(h || "").trim().toLowerCase());
    return !ours.includes(host);
  };
  const isNavigation = (req) => req.method === "GET" && (req.headers["sec-fetch-mode"] === "navigate" || /text\/html/.test(req.headers.accept || ""));

  /* ---------- answers ---------- */
  const SEC = {
    "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "same-origin",
    "Cache-Control": "no-store"
  };
  function send(res, status, body, type = "text/html; charset=utf-8", extra = {}) {
    res.writeHead(status, { "Content-Type": type, ...SEC, ...extra });
    res.end(body);
  }
  const json = (res, status, obj, extra) => send(res, status, JSON.stringify(obj), "application/json; charset=utf-8", extra);

  function page(req, { title, body, bodyClass = "" }) {
    const lang = langFor(req);
    return `<!doctype html>
<html lang="${lang}"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="color-scheme" content="light dark">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="mobile-web-app-capable" content="yes">
<meta name="apple-mobile-web-app-title" content="OpenSky">
<link rel="manifest" href="/opensky-gate/manifest.webmanifest">
<link rel="icon" href="/opensky-gate/icon-192.png" type="image/png">
<link rel="apple-touch-icon" href="/opensky-gate/apple-touch-icon.png">
<link rel="stylesheet" href="/opensky-gate/gate.css">
<title>${esc(title)}</title>
</head><body class="${bodyClass}">
<main class="card">
<div class="logo"><img src="/opensky-gate/mark.png" alt="" width="56" height="56"></div>
${body}
</main>
<script src="/opensky-gate/gate.js"></script>
</body></html>`;
  }

  function loginPage(req, res, { error = "", status = 200 } = {}) {
    const t = words(langFor(req));
    const fam = familyName();
    send(res, status, page(req, {
      title: "OpenSky",
      body: `<h1>${esc(fam || "OpenSky")}</h1>
<p class="lead">${esc(t("Type the family passcode to use this screen. It's asked once on each device."))}</p>
<form id="login" class="form" autocomplete="off" data-next="${esc(nextOf(req))}" data-nocookie="${esc(t("This browser didn't keep the sign-in. Allow cookies for this address (and turn off Private Browsing), then try again."))}">
  <label class="field"><span>${esc(t("Family passcode"))}</span>
    <input id="passcode" name="passcode" type="password" inputmode="text" autocomplete="current-password" autocapitalize="off" autocorrect="off" spellcheck="false" required autofocus></label>
  <p class="error" id="error" role="alert"${error ? "" : " hidden"}>${esc(error)}</p>
  <button class="btn primary" type="submit">${esc(t("Open OpenSky"))}</button>
</form>
<p class="hint">${esc(t("Forgot it? Someone who can open Settings on another screen can change it, or see docs/docker.md → Passcode."))}</p>`
    }));
  }

  function welcomePage(req, res) {
    const t = words(langFor(req));
    const has = !!settings();
    send(res, 200, page(req, {
      title: t("Welcome to OpenSky"),
      body: `<h1>${esc(t("Welcome to OpenSky"))}</h1>
<p class="lead">${esc(has ? t("Your settings are here already. One more thing: the family passcode.") : t("A few quick questions — you can change everything later in Settings."))}</p>
<form id="welcome" class="form" autocomplete="off" data-has-settings="${has ? "1" : ""}">
${has ? "" : `
  <label class="field"><span>${esc(t("Family name for the top of the screen"))}</span>
    <input id="family" name="family" maxlength="40" placeholder="${esc(t("e.g. The Smiths"))}" autocapitalize="words"></label>
  <label class="field"><span>${esc(t("Your town or city, for the weather"))}</span>
    <span class="row"><input id="town" name="town" maxlength="60" placeholder="${esc(t("e.g. Boston"))}"><button class="btn" type="button" id="find">${esc(t("Find"))}</button></span></label>
  <div id="places" class="places" role="listbox" hidden></div>
  <p class="picked" id="picked" hidden></p>`}
  <fieldset class="field">
    <legend>${esc(t("Family passcode"))}</legend>
    <p class="hint">${esc(t("Every tablet and computer asks for it once. Anyone on your network can reach OpenSky's address, so a passcode keeps your calendar to your family."))}</p>
    <input id="passcode" name="passcode" type="password" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" minlength="${MIN_LENGTH}" placeholder="${esc(t("At least {n} characters", { n: MIN_LENGTH }))}">
    <input id="passcode2" name="passcode2" type="password" autocomplete="new-password" autocapitalize="off" autocorrect="off" spellcheck="false" placeholder="${esc(t("The same again"))}">
    <label class="check"><input type="checkbox" id="open"> <span>${esc(t("No passcode — anyone on our network may open it"))}</span></label>
  </fieldset>
  <p class="error" id="error" role="alert" hidden></p>
  <button class="btn primary" type="submit">${esc(t("Start OpenSky"))}</button>
</form>`
    }));
  }

  function startingPage(req, res) {
    const t = words(langFor(req));
    send(res, 503, page(req, {
      title: "OpenSky",
      bodyClass: "starting",
      body: `<h1>${esc(t("OpenSky is starting…"))}</h1>
<p class="lead" data-retry="${esc(req.url)}">${esc(t("This takes a few seconds. The screen opens by itself."))}</p>
<div class="spinner" aria-hidden="true"></div>`
    }), "text/html; charset=utf-8", { "Retry-After": "3" });
  }

  function setupClosedPage(req, res) {
    const t = words(langFor(req));
    send(res, 503, page(req, {
      title: t("Phone setup"),
      body: `<h1>${esc(t("Phone setup isn't open"))}</h1>
<p class="lead">${esc(t("On the screen, open Settings → Set up from your phone, then scan the code again."))}</p>`
    }));
  }

  function nextOf(req) {
    const u = new URL(req.url, "http://x");
    const n = u.pathname.startsWith("/opensky-gate/") ? u.searchParams.get("next") || "/" : u.pathname + u.search;
    return /^\/(?!\/)[^\s\\]*$/.test(n) && !n.startsWith("/opensky-gate/") ? n : "/";
  }

  function manifest(req, res) {
    const fam = familyName();
    send(res, 200, JSON.stringify({
      name: fam ? `OpenSky · ${fam}` : "OpenSky", short_name: "OpenSky", start_url: "/", scope: "/", id: "/",
      display: "fullscreen", display_override: ["fullscreen", "standalone"], orientation: "any",
      background_color: "#f7f3ee", theme_color: "#f7f3ee",
      icons: [
        { src: "/opensky-gate/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
        { src: "/opensky-gate/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" }
      ]
    }), "application/manifest+json; charset=utf-8", { "Cache-Control": "no-cache" });
  }

  function body(req, limit = 16384) {
    return new Promise((resolve, reject) => {
      let size = 0; const chunks = [];
      // too big: answered (400) and the connection closed after it, rather than cut off with no answer
      req.on("data", (c) => { size += c.length; if (size > limit) { req.removeAllListeners("data"); req.resume(); reject(new Error("too big")); } else chunks.push(c); });
      req.on("end", () => { try { resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}")); } catch (e) { reject(new Error("bad json")); } });
      req.on("error", reject);
    });
  }
  // POSTs come from our own pages only: a custom header makes another site's page ask first (and be refused)
  const fromOurPage = (req) => req.headers["x-opensky"] === "1" && /application\/json/.test(req.headers["content-type"] || "");

  function grant(req, res, extra = {}) {
    const cur = screenOf(req);
    const c = access.cookieFor(cur.id);
    return { "Set-Cookie": cookieHeader(c.value, { secure: secure(req) }), ...extra };
  }

  // reached by a name OpenSky doesn't know (see hostAllowed): say how to fix it, once per name in the log
  const told = new Set();
  function wrongName(req, res) {
    const name = String(req.headers.host || "").replace(/[^\w.:\[\]-]/g, "").slice(0, 100);
    if (!told.has(name) && told.size < 50) { told.add(name); console.log(`[OpenSky] gate: a visit by the name "${name}" was refused. If that's how your family opens OpenSky (a reverse proxy, say), add it to OPENSKY_PUBLIC_URL, e.g. https://${name.replace(/:\d+$/, "")}`); }
    return send(res, 421, `OpenSky doesn't answer to this name. Open it by the computer's address (like http://192.168.1.20:8080), or add this name to OPENSKY_PUBLIC_URL in the container's settings (see docker logs opensky).`, "text/plain; charset=utf-8");
  }

  /* ---------- the gate's own routes ---------- */
  async function own(req, res, url) {
    const p = url.pathname;
    if (req.method === "GET" && STATIC[p]) {
      const [file, type] = STATIC[p];
      return fs.readFile(path.join(UI, file), (e, buf) => (e ? send(res, 404, "Not found", "text/plain") : send(res, 200, buf, type, { "Cache-Control": "public, max-age=86400" })));
    }
    if (p === "/opensky-gate/manifest.webmanifest") return manifest(req, res);
    if (p === "/opensky-gate/health") {
      const up = await checkMM(true);
      // (signedIn: a screen whose passcode was changed elsewhere goes back to the passcode page)
      return json(res, up ? 200 : 503, { ok: up, boot: up ? mm.boot : "", signedIn: screenOf(req).valid });
    }
    if (p === "/opensky-gate/watchdog.js") {
      return fs.readFile(path.join(UI, "watchdog.js"), (e, buf) => (e ? send(res, 404, "Not found", "text/plain") : send(res, 200, buf, "text/javascript; charset=utf-8", { "Cache-Control": "no-cache" })));
    }
    if (p === "/opensky-gate/screen" && req.method === "GET") {
      const s = screenOf(req);
      if (!s.valid) return json(res, 401, { error: "Not signed in" });
      return json(res, 200, { id: s.id, open: access.open, source: access.source });
    }
    // Settings → Family passcode (a signed-in screen only): what it is, and change / turn off / sign the others out.
    // The screen that does it gets a fresh cookie, so it stays signed in while every other screen asks again.
    if (p === "/opensky-gate/access") {
      const me = screenOf(req);
      if (!me.valid || access.needsChoice()) return json(res, 401, { error: "Not signed in" });
      if (req.method === "GET") return json(res, 200, { mode: access.open ? "open" : "passcode", source: access.source });
      if (req.method !== "POST" || !fromOurPage(req)) return json(res, 403, { error: "Not allowed" });
      const t = words(langFor(req));
      let b; try { b = await body(req); } catch (e) { return json(res, 400, { error: "Bad request" }, { Connection: "close" }); }
      if (!b || typeof b !== "object") return json(res, 400, { error: "Bad request" });
      // While there is a passcode, changing it, turning it off or signing the others out needs it typed again: a
      // signed-in tablet (a child's, say) can't do it on its own. Counted like wrong tries on the passcode page.
      if (!access.open && access.source !== "compose" && ["set", "off", "signout"].includes(b.action)) {
        const key = `settings|${clientKey(req)}`;
        const wait = tries.wait(key);
        if (wait) return json(res, 429, { error: t("Too many tries — wait {n} seconds", { n: wait }), wait });
        let right = false;
        if (typeof b.current === "string" && b.current && b.current.length <= 256) {
          tries.begin(key);
          try { right = await access.checkAsync(b.current); } finally { tries.end(key); }
        }
        if (!right) {
          tries.fail(key);
          return json(res, 401, { error: t(b.current ? "That's not the family passcode" : "Type the current passcode first") });
        }
        tries.ok(key);
      }
      try {
        if (b.action === "set") {
          if (b.passcode !== b.passcode2) return json(res, 400, { error: t("The two passcodes aren't the same") });
          access.choose(String(b.passcode || ""));
        } else if (b.action === "off") access.choose(null);
        else if (b.action === "signout") access.signOutAll();
        else return json(res, 400, { error: "Bad request" });
      } catch (e) { return json(res, 400, { error: t(e.message) }); }
      dropSignedOut();
      console.log(`[OpenSky] family passcode: ${b.action === "set" ? "changed" : b.action === "off" ? "turned off" : "other screens signed out"} (from screen ${me.id.slice(0, 6)})`);
      return json(res, 200, { ok: true }, { "Set-Cookie": cookieHeader(access.cookieFor(me.id).value, { secure: secure(req) }) });
    }
    if (p === "/opensky-gate/login" && req.method === "GET") {
      if (access.needsChoice()) return redirect(res, "/opensky-gate/welcome");
      if (!access.needsPasscode() || screenOf(req).valid) return redirect(res, nextOf(req), grant(req, res));
      return loginPage(req, res);
    }
    if (p === "/opensky-gate/login" && req.method === "POST") {
      if (!fromOurPage(req)) return json(res, 403, { error: "Not allowed" });
      const t = words(langFor(req));
      const key = clientKey(req);
      const wait = tries.wait(key);
      if (wait) return json(res, 429, { error: t("Too many tries — wait {n} seconds", { n: wait }), wait });
      let b; try { b = await body(req); } catch (e) { return json(res, 400, { error: "Bad request" }, { Connection: "close" }); }
      access.fresh();
      if (!access.needsPasscode()) return json(res, 200, { ok: true }, grant(req, res));
      let right = false;
      if (b && typeof b.passcode === "string" && b.passcode && b.passcode.length <= 256) {
        if (tries.wait(key)) return json(res, 429, { error: t("Too many tries — wait {n} seconds", { n: 2 }), wait: 2 });
        tries.begin(key);
        try { right = await access.checkAsync(b.passcode); } finally { tries.end(key); }
      }
      if (!right) {
        tries.fail(key);
        return json(res, 401, { error: t("That's not the family passcode") });
      }
      tries.ok(key);
      return json(res, 200, { ok: true }, grant(req, res));
    }
    if (p === "/opensky-gate/welcome" && req.method === "GET") {
      if (!access.fresh().needsChoice()) return redirect(res, "/");
      return welcomePage(req, res);
    }
    if (p === "/opensky-gate/place" && req.method === "GET") {
      if (!access.fresh().needsChoice()) return json(res, 403, { error: "Not allowed" });
      const q = String(url.searchParams.get("q") || "").trim().slice(0, 60);
      if (!q) return json(res, 200, { places: [] });
      try { return json(res, 200, { places: (await firstRun.findPlace(q)).slice(0, 5) }); }
      catch (e) { return json(res, 502, { error: words(langFor(req))("Couldn't look that up — check the internet connection, or skip it for now") }); }
    }
    if (p === "/opensky-gate/welcome" && req.method === "POST") {
      if (!fromOurPage(req)) return json(res, 403, { error: "Not allowed" });
      if (!access.fresh().needsChoice()) return json(res, 409, { error: "OpenSky is set up already — reload the page" });
      const t = words(langFor(req));
      let b; try { b = await body(req); } catch (e) { return json(res, 400, { error: "Bad request" }, { Connection: "close" }); }
      // (again, now that the form has arrived: two tablets sending the welcome at once — only the first one counts.
      // From here to the answer nothing waits, so no other request can come in between.)
      if (!access.fresh().needsChoice()) return json(res, 409, { error: "OpenSky is set up already — reload the page" });
      if (!b || typeof b !== "object" || Array.isArray(b)) return json(res, 400, { error: "Bad request" });
      const open = b.open === true;
      if (!open) {
        if (b.passcode !== b.passcode2) return json(res, 400, { error: t("The two passcodes aren't the same") });
        const prob = require(path.join(REPO, "lib", "access.js")).problem(b.passcode);
        if (prob) return json(res, 400, { error: t(prob, { n: MIN_LENGTH }) });
      }
      const TZ_RE = /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}$/;
      const browserTz = TZ_RE.test(b.timezone || "") && b.timezone !== "UTC" ? b.timezone : null;
      let created = false;
      const existing = settings();
      if (existing && browserTz && !(existing.locale && existing.locale.timezone)) {
        // settings brought over from a Pi (its clock was the system's): this browser's time zone is the family's
        existing.locale = { ...(existing.locale || {}), timezone: browserTz };
        fs.writeFileSync(`${settingsFile}.tmp`, JSON.stringify(existing, null, 2) + "\n");
        fs.renameSync(`${settingsFile}.tmp`, settingsFile);
        created = true;   // (restart: the clock follows)
      }
      if (!existing) {
        // a settings file that's there but can't be read (a typo made by hand) is kept beside the new one, not lost
        if (fs.existsSync(settingsFile)) {
          const keep = `${settingsFile}.broken-${new Date().toISOString().slice(0, 19).replace(/:/g, "")}`;
          try { fs.renameSync(settingsFile, keep); console.log(`[OpenSky] welcome: opensky.json couldn't be read — kept as ${path.basename(keep)}`); } catch (e) { /* gone meanwhile */ }
        }
        const s = firstRun.exampleSettings();
        const fam = String(b.family || "").replace(/\s+/g, " ").trim().slice(0, 40);
        if (fam) s.family.name = fam;
        const pl = b.place;
        if (pl && typeof pl === "object" && Number.isFinite(pl.latitude) && Number.isFinite(pl.longitude) && /^[A-Z]{2}$/.test(pl.country || "")) {
          firstRun.applyPlace(s, {
            name: String(pl.name || "").slice(0, 80), latitude: Math.round(pl.latitude * 10000) / 10000, longitude: Math.round(pl.longitude * 10000) / 10000,
            country: pl.country, timezone: /^[A-Za-z_]+(\/[A-Za-z0-9_+\-]+){0,2}$/.test(pl.timezone || "") ? pl.timezone : undefined
          });
        }
        if (!s.locale.timezone && browserTz) s.locale.timezone = browserTz;   // (no town picked: this browser's)
        fs.writeFileSync(`${settingsFile}.tmp`, JSON.stringify(s, null, 2) + "\n");
        fs.renameSync(`${settingsFile}.tmp`, settingsFile);
        created = true;
      }
      try { access.choose(open ? null : b.passcode); } catch (e) { return json(res, 400, { error: t(e.message) }); }
      console.log(`[OpenSky] welcome: ${created ? "settings created, " : ""}${open ? "no passcode (open on the network)" : "family passcode set"}`);
      if (created) { mmDown(); setTimeout(() => restart("first settings"), 200); }   // (no screen loads the old one meanwhile)
      return json(res, 200, { ok: true, restarting: created }, grant(req, res));
    }
    return send(res, 404, "Not found", "text/plain; charset=utf-8");
  }

  function redirect(res, to, extra = {}) { res.writeHead(303, { Location: to, "Cache-Control": "no-store", ...extra }); res.end(); }

  /* ---------- passing requests on ---------- */
  function forwardHeaders(req) {
    const h = { ...req.headers };
    HOP.forEach((k) => delete h[k]);
    const prior = req.headers["x-forwarded-for"];
    h["x-forwarded-for"] = (prior ? `${prior}, ` : "") + (req.socket.remoteAddress || "");
    h["x-forwarded-proto"] = req.headers["x-forwarded-proto"] || "http";
    h["x-forwarded-host"] = req.headers["x-forwarded-host"] || req.headers.host || "";
    return h;
  }

  function proxy(req, res, toPort, toPath, onDown) {
    const up = http.request({ host: "127.0.0.1", port: toPort, method: req.method, path: toPath, headers: forwardHeaders(req) }, (r) => {
      const h = { ...r.headers };
      HOP.forEach((k) => delete h[k]);
      res.writeHead(r.statusCode, h);
      r.pipe(res);
    });
    up.on("error", () => {
      if (res.headersSent) return res.destroy();
      res.removeHeader("Set-Cookie");   // (a renewal set above: the "starting" page sets its own headers)
      onDown();
    });
    req.pipe(up);
  }

  function mmDown() { mm.state = "down"; }
  async function checkMM(force) {
    if (mm.state === "down") return false;
    if (mm.state === "up" && !force && Date.now() - mm.checked < 3000) return true;
    if (mm.state === "starting" && !force && Date.now() - mm.checked < 1000) return false;
    mm.checked = Date.now();
    const answered = await new Promise((resolve) => {
      const r = http.get({ host: "127.0.0.1", port: mmPort, path: "/", timeout: 2000 }, (x) => { x.resume(); resolve(x.statusCode < 500); });
      r.on("timeout", () => { r.destroy(); resolve(false); });
      r.on("error", () => resolve(false));
    });
    if (mm.state === "down") return false;   // (stopped while we asked)
    if (answered && mm.state === "starting") { mm.state = "up"; mm.boot = Date.now().toString(36); }
    else if (!answered && mm.state === "up") mm.state = "starting";
    return answered;
  }

  /* The screen's page: MagicMirror's index.html with what a tablet needs added to its <head> — the viewport, the
   * web-app manifest and icons (Add to Home Screen = full screen), and the watchdog (docker/gate-ui/watchdog.js). */
  const HEAD_EXTRA = (boot) => `
    <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, user-scalable=no">
    <meta name="apple-mobile-web-app-title" content="OpenSky">
    <meta name="theme-color" content="#f7f3ee">
    <link rel="manifest" href="/opensky-gate/manifest.webmanifest">
    <link rel="apple-touch-icon" href="/opensky-gate/apple-touch-icon.png">
    <script src="/opensky-gate/watchdog.js" data-boot="${esc(boot)}"></script>`;
  function screenPage(req, res) {
    const h = forwardHeaders(req);
    h["accept-encoding"] = "identity";
    const up = http.request({ host: "127.0.0.1", port: mmPort, method: "GET", path: req.url, headers: h }, (r) => {
      const chunks = [];
      r.on("data", (c) => chunks.push(c));
      r.on("end", () => {
        let html = Buffer.concat(chunks).toString("utf8");
        if (r.statusCode === 200) {
          html = html.replace(/<head>/i, `<head>${HEAD_EXTRA(mm.boot)}`)
            .replace(/<title>[^<]*<\/title>/i, `<title>${esc(familyName() || "OpenSky")}</title>`)
            .replace(/<link rel="icon"[^>]*>/i, '<link rel="icon" href="/opensky-gate/icon-192.png" type="image/png">');
        }
        const out = { ...r.headers, "content-length": Buffer.byteLength(html), "cache-control": "no-store" };
        HOP.forEach((k) => delete out[k]);
        res.writeHead(r.statusCode, out);
        res.end(html);
      });
    });
    up.on("error", () => { mm.state = mm.state === "up" ? "starting" : mm.state; res.removeHeader("Set-Cookie"); startingPage(req, res); });
    up.end();
  }

  const server = http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, "http://gate"); } catch (e) { return send(res, 400, "Bad request", "text/plain"); }
    if (!hostAllowed(req.headers.host)) return wrongName(req, res);
    try {
      access.fresh();   // Settings (in MagicMirror's process) may have changed the passcode: a quick look at the file's time
      if (url.pathname.startsWith("/opensky-gate/")) return await own(req, res, url);

      if (url.pathname === "/setup") return redirect(res, "/setup/");
      if (url.pathname.startsWith("/setup/")) {
        return proxy(req, res, setupPort, req.url.slice("/setup".length), () => (isNavigation(req) ? setupClosedPage(req, res) : json(res, 503, { error: "Phone setup isn't open — open it again from the screen's Settings" })));
      }

      // the screen: only for a browser with the passcode
      if (access.needsChoice()) return isNavigation(req) ? redirect(res, "/opensky-gate/welcome") : json(res, 401, { error: "OpenSky isn't set up yet" });
      const s = screenOf(req);
      if (!s.valid && access.needsPasscode()) {
        return isNavigation(req) ? redirect(res, `/opensky-gate/login?next=${encodeURIComponent(nextOf(req))}`) : json(res, 401, { error: "Type the family passcode first" });
      }
      // A visit to the screen renews the cookie, so a screen that's used stays signed in. Open (no passcode): every
      // screen still gets an id (its own brightness, sleep, text size) — given with the page, never by a redirect, so
      // a browser that refuses cookies still works.
      if (isNavigation(req) && (url.pathname === "/" || !s.id)) res.setHeader("Set-Cookie", cookieHeader(access.cookieFor(s.id).value, { secure: secure(req) }));
      // MagicMirror's own fetch-anything address: not used by OpenSky, and not something to offer the whole network
      if (url.pathname === "/cors") return json(res, 403, { error: "Not available in OpenSky" });
      if (url.pathname.startsWith("/socket.io/") && foreignOrigin(req)) return json(res, 403, { error: "Not from another site" });
      const down = () => (isNavigation(req) ? startingPage(req, res) : json(res, 503, { error: "OpenSky is starting" }));
      if (!(await checkMM(false))) { res.removeHeader("Set-Cookie"); return down(); }
      if (req.method === "GET" && url.pathname === "/") return screenPage(req, res);
      proxy(req, res, mmPort, req.url, () => { if (mm.state === "up") mm.state = "starting"; return down(); });
    } catch (e) {
      console.error(`[OpenSky] gate: ${e.stack || e.message}`);
      if (!res.headersSent) send(res, 500, "Something went wrong", "text/plain");
    }
  });

  // Live connections and the cookie each came with: when the passcode changes or every screen is signed out, the
  // ones no longer allowed are closed at once (their page then finds the passcode page), not left running.
  const live = new Set();
  function dropSignedOut() {
    access.fresh();
    for (const c of live) {
      if (access.needsChoice() || (access.needsPasscode() && !access.read(c.cookie).valid)) { c.socket.destroy(); c.up.destroy(); live.delete(c); }
    }
  }
  const sweep = setInterval(dropSignedOut, 5000);
  sweep.unref();

  // the screen's live connection (socket.io over WebSocket): same rule as the page
  server.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    const deny = (code, text) => { socket.end(`HTTP/1.1 ${code} ${text}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`); };
    let url; try { url = new URL(req.url, "http://gate"); } catch (e) { return deny(400, "Bad Request"); }
    if (!hostAllowed(req.headers.host)) return deny(421, "Misdirected Request");
    if (url.pathname.startsWith("/setup/") || url.pathname.startsWith("/opensky-gate/")) return deny(404, "Not Found");
    access.fresh();
    if (foreignOrigin(req)) return deny(403, "Forbidden");
    if (access.needsChoice() || (access.needsPasscode() && !screenOf(req).valid)) return deny(401, "Unauthorized");
    if (mm.state !== "up") return deny(503, "Service Unavailable");
    const up = net.connect(mmPort, "127.0.0.1", () => {
      live.add(conn);
      const h = forwardHeaders(req);
      h.connection = "Upgrade"; h.upgrade = req.headers.upgrade;
      let raw = `${req.method} ${req.url} HTTP/1.1\r\n`;
      for (const [k, v] of Object.entries(h)) (Array.isArray(v) ? v : [v]).forEach((x) => { raw += `${k}: ${x}\r\n`; });
      up.write(`${raw}\r\n`);
      if (head && head.length) up.write(head);
      socket.pipe(up).pipe(socket);
    });
    const conn = { socket, up, cookie: parseCookies(req.headers.cookie)[COOKIE] };
    // A WebSocket is never half-open: when either side ends, both close (else a connection a client closed could
    // linger for good). TCP keep-alive notices a tablet that went away without a word (Wi-Fi off, battery out).
    socket.setKeepAlive(true, 30000);
    up.on("error", () => socket.destroy());
    up.on("end", () => socket.destroy());
    up.on("close", () => socket.destroy());
    socket.on("end", () => socket.destroy());
    socket.on("close", () => { up.destroy(); live.delete(conn); });
  });

  server.keepAliveTimeout = 65000;   // longer than most proxies' idle timeout
  server.headersTimeout = 66000;
  return {
    server,
    listen(cb) {
      server.on("error", (e) => {
        console.error(`[OpenSky] gate can't listen on port ${port}: ${e.message}`);
        process.exit(1);
      });
      server.listen(port, "0.0.0.0", cb);
    },
    close() { clearInterval(sweep); server.close(); },
    liveCount() { return live.size; },
    // the supervisor tells the gate what MagicMirror is doing
    mmStarting() { mm.state = "starting"; mm.checked = 0; },
    mmStopped() { mm.state = "down"; },
    state() { return { ...mm }; }
  };
}

module.exports = { create, Tries, hostAllowed };
