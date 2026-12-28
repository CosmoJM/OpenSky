/* MMM-OpenSky-Embed node helper — hands each embed page its web address, and checks PINs.
 * A page's address comes from opensky.json (embeds.<key>.url, read by the server, never taken from a browser) or, for private ones,
 * from secrets.json → embeds.<key>.url. A page with a PIN (secrets.json → embeds.<key>.pin, 4–8 digits) only
 * gets its address after the right PIN, every time; 5 wrong PINs in a row → a 30-second pause.
 *   OS_EMBED_INIT {key, url?} → OS_EMBED_OPEN {key, url} | OS_EMBED_LOCKED {key} | OS_EMBED_ERROR {key, message}
 *   OS_EMBED_UNLOCK {key, pin} → OS_EMBED_OPEN {key, url} | OS_EMBED_DENIED {key, wait?, error?}
 * Every answer goes only to the screen that asked (lib/screens.js): a PIN typed on one tablet opens the page there,
 * not on every screen. Wrong tries count across all screens (a pause stops guessing from any of them).
 *
 * In a browser (Docker) the page is an <iframe>, which a site can refuse (X-Frame-Options, CSP frame-ancestors) without
 * the screen being told. So OS_EMBED_OPEN also carries `frame`: what the site says when the server asks it
 * ({ok, reason, homeAssistant}, remembered 10 minutes) — the page then explains instead of showing a blank box.
 */
const NodeHelper = require("node_helper");
const path = require("path");
const crypto = require("crypto");
const { secret } = require(path.join(global.root_path, "modules", "opensky-lib", "secrets.js"));
const { withScreens } = require(path.join(global.root_path, "modules", "opensky-lib", "screens.js"));

const { DOCKER } = require(path.join(global.root_path, "modules", "opensky-lib", "runtime.js"));
const { moduleConfig } = require(path.join(global.root_path, "modules", "opensky-lib", "served-config.js"));

const MAX_TRIES = 5, PAUSE_S = 30;

// Does this site let other pages show it? Asked from the server (the browser won't tell the page).
const frameChecks = new Map();
async function frameCheck(url) {
  const hit = frameChecks.get(url);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.v;
  let v = { ok: true, reason: null, homeAssistant: false };
  try {
    const r = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(6000), headers: { "User-Agent": "OpenSky (frame check)" } });
    const xfo = String(r.headers.get("x-frame-options") || "").toLowerCase();
    const csp = String(r.headers.get("content-security-policy") || "").toLowerCase();
    const fa = (/frame-ancestors([^;]*)/.exec(csp) || [])[1];
    const body = (r.headers.get("content-type") || "").includes("html") ? (await r.text()).slice(0, 20000) : "";
    v.homeAssistant = /home-assistant|<title>home assistant/i.test(body) || /:8123(\/|$)/.test(url);
    if (/deny|sameorigin/.test(xfo)) v = { ...v, ok: false, reason: "refuses" };
    else if (fa !== undefined && !/\*|https?:/.test(fa)) v = { ...v, ok: false, reason: "refuses" };
  } catch (e) {
    v = { ok: true, reason: "unreachable", homeAssistant: /:8123(\/|$)/.test(url) };   // (the browser may still reach it)
  }
  frameChecks.set(url, { at: Date.now(), v });
  return v;
}

module.exports = NodeHelper.create(withScreens({
  start() {
    this.tries = new Map();   // key → { wrong, until }
  },

  pin(key) {
    const p = secret(`embeds.${key}.pin`);
    return p != null && /^\d{4,8}$/.test(String(p)) ? String(p) : null;
  },

  url(key) { return secret(`embeds.${key}.url`) || moduleConfig("MMM-OpenSky-Embed", (c) => c.key === key).url || null; },

  // the address to this screen — in a browser with what the site says about being shown inside another page
  async openOn(screen, key, url) {
    if (!DOCKER) return this.reply(screen, "OS_EMBED_OPEN", { key, url });
    this.reply(screen, "OS_EMBED_OPEN", { key, url, frame: await frameCheck(url) });
  },

  socketNotificationReceived(n, p, screen) {
    if (!p || !p.key) return;
    const key = String(p.key);
    if (n === "OS_EMBED_INIT") {
      if (this.pin(key)) return this.reply(screen, "OS_EMBED_LOCKED", { key });
      const url = this.url(key);
      if (!url) return this.reply(screen, "OS_EMBED_ERROR", { key, message: `No web address for "${key}" yet — add embeds.${key}.url to opensky.json (or secrets.json)` });
      return this.openOn(screen, key, url);
    }
    if (n === "OS_EMBED_UNLOCK") {
      const pin = this.pin(key), t = this.tries.get(key) || { wrong: 0, until: 0 };
      if (!pin) return this.reply(screen, "OS_EMBED_DENIED", { key, error: "No PIN is set for this page (secrets.json)" });
      const now = Date.now();
      if (t.until > now) return this.reply(screen, "OS_EMBED_DENIED", { key, wait: Math.ceil((t.until - now) / 1000) });
      const given = Buffer.from(String(p.pin || "")), want = Buffer.from(pin);
      if (given.length === want.length && crypto.timingSafeEqual(given, want)) {
        this.tries.delete(key);
        const url = this.url(key);
        if (!url) return this.reply(screen, "OS_EMBED_DENIED", { key, error: `No web address for "${key}" — add embeds.${key}.url to secrets.json` });
        return this.openOn(screen, key, url);
      }
      t.wrong += 1;
      if (t.wrong >= MAX_TRIES) { t.wrong = 0; t.until = now + PAUSE_S * 1000; }
      this.tries.set(key, t);
      return this.reply(screen, "OS_EMBED_DENIED", { key, wait: t.until > now ? PAUSE_S : 0 });
    }
  }
}));
