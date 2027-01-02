/* MMM-OpenSky-Sidebar — the full-height navigation strip on the left.
 *
 * - One tile per page, in the order of `pages` in opensky.json (config.js builds `config.pages`).
 *   The Home tile shows the family's initial as a badge.
 * - Sleep: asks the OpenSky screen service to turn the screen off when one is configured (`screenServiceUrl`);
 *   otherwise it shows a black "soft sleep" cover that the next touch removes. Works on any screen.
 * - Auto-return: after `idleReturnMinutes` without a touch, popups close, views reset and it goes back to the
 *   first page (not while a timer is running or ringing on the Timer page). 0 = off.
 *
 * Notifications sent: PAGE_CHANGED (MMM-pages), OPENSKY_IDLE_RESET, OPENSKY_SCREEN_SLEEP (true/false),
 * OPENSKY_SETTINGS_OPEN, HIDE_KEYBOARD.   Received: PAGE_CHANGED, OPENSKY_WAKE (e.g. a timer finished),
 * OPENSKY_SLEEP (e.g. the Settings sleep schedule), OPENSKY_ACTIVITY (a touch inside an embedded page),
 * OPENSKY_TOAST { message, type: "error" | "success" | "info" } (the shared toast; the sidebar is always on screen).
 */
Module.register("MMM-OpenSky-Sidebar", {
  defaults: {
    pages: [],                   // [{ key, label, icon, index }] — built by config.js from opensky.json
    familyInitial: "H",
    screenServiceUrl: null,      // e.g. "http://127.0.0.1:5000" when the OpenSky screen service is installed
    idleReturnMinutes: 5,
    frameMinutes: 10,      // photo frame mode after this long without a touch (0 = never); Home shows it
    showSettings: false,         // true once a settings page/module is installed
    accent: null,                // opensky.json → look.accent: a palette color name ("teal") or "#rrggbb"; null = peach
    theme: "light",              // look.theme: "light" | "dark" | "auto" (dark from sunset to sunrise at lat/lon)
    lat: null,
    lon: null,
    scale: "auto",               // opensky.json → look.scale: "auto" fits the 1920×1080 design to the screen; or a number (e.g. 1.2)
    ui: { width: 92, gap: 8, tile: 76, icon: 28, font: 12 }
  },

  getStyles() { return ["MMM-OpenSky-Sidebar.css", "modules/opensky-lib/client/dark.css"]; },
  getScripts() {
    // the screen's language (locale.language): the translator + the phrase table (lib/i18n/table.js)
    const lang = typeof config !== "undefined" && /^(es|fr|de|pt)$/.test(String(config.language || "").slice(0, 2)) ? String(config.language).slice(0, 2) : null;
    return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/sun.js", "modules/opensky-lib/client/i18n.js", "modules/opensky-lib/client/dragscroll.js", ...(lang ? ["modules/opensky-lib/i18n/table.js"] : [])];
  },

  start() {
    this.activeIndex = 0;        // MMM-pages starts on its first page
    this.lastActivity = Date.now();
    this.idleHandled = false;
    const touch = () => { this.lastActivity = Date.now(); this.idleHandled = false; };
    ["pointerdown", "touchstart", "keydown", "wheel"].forEach((ev) => document.addEventListener(ev, touch, { capture: true, passive: true }));
    if (this.config.idleReturnMinutes > 0) setInterval(() => this.checkIdle(), 10 * 1000);
    this.frameMinutes = Number(this.config.frameMinutes) || 0;
    this.frameOn = false;
    setInterval(() => this.checkFrame(), 10 * 1000);
    document.documentElement.style.setProperty("--os-side-width", `${this.config.ui.width}px`);
    document.documentElement.classList.toggle("os-browser", !/Electron\//.test(navigator.userAgent));   // shows the mouse pointer (css/opensky.css)
    this.applyAccent(this.config.accent);
    this.applyScale();
    // turning a tablet round: Safari on iPad reports the new size a moment after "resize", so look again shortly after
    const turned = () => { this.applyScale(); clearTimeout(this.turnTimer); clearTimeout(this.fitTimer);
      this.turnTimer = setTimeout(() => this.applyScale(), 250); this.fitTimer = setTimeout(() => { this.applyScale(); if (this.fitLabels) this.fitLabels(); }, 700); };
    window.addEventListener("resize", turned);
    window.addEventListener("orientationchange", turned);
    if (window.visualViewport) window.visualViewport.addEventListener("resize", turned);
    if (window.matchMedia) { const mq = window.matchMedia("(orientation: portrait)"); if (mq.addEventListener) mq.addEventListener("change", turned); }
    // and a quiet look once a second, in case a browser told nobody (cheap: two numbers compared)
    this.lastSize = `${window.innerWidth}x${window.innerHeight}`;
    setInterval(() => { const n = `${window.innerWidth}x${window.innerHeight}`; if (n !== this.lastSize) { this.lastSize = n; turned(); } }, 1000);
    // translate what every page shows (lib/client/i18n.js); the family's own words are left alone
    if (window.OpenSkyI18n) { document.documentElement.lang = window.OpenSkyI18n.lang; window.OpenSkyI18n.watch(document.body); }
    // a label too wide for its tile (after translation) wraps onto two lines
    this.fitLabels = () => document.querySelectorAll(".os-label").forEach((l) => { l.classList.remove("os-label-long"); if (l.scrollWidth > (l.parentElement.clientWidth || 76) - 4) l.classList.add("os-label-long"); });
    setTimeout(this.fitLabels, 1500); setTimeout(this.fitLabels, 5000);
    this.theme = ["dark", "auto"].includes(this.config.theme) ? this.config.theme : "light";
    this.applyTheme();
    setInterval(() => this.applyTheme(), 60 * 1000);
    this.applyPast(this.config.pastEvents);
    // touchscreens that act as a mouse: a drag scrolls (lib/client/dragscroll.js); screen.dragToScroll: false = off
    if (this.config.dragToScroll !== false && window.OpenSkyDragScroll) window.OpenSkyDragScroll.start();
  },

  // Finished events (#31): body.os-past-grey / os-past-hide (none = faded, the usual), read by the month view, the
  // agenda and Home; OPENSKY_PAST_EVENTS {mode} tells them to redraw.
  applyPast(mode) {
    const m = mode === "grey" || mode === "hide" ? mode : "fade";
    document.body.classList.toggle("os-past-grey", m === "grey");
    document.body.classList.toggle("os-past-hide", m === "hide");
    if (this.pastMode !== undefined && this.pastMode !== m) this.sendNotification("OPENSKY_PAST_EVENTS", { mode: m });
    this.pastMode = m;
  },

  // OpenSky is laid out for 1920×1080; other screens get the same layout scaled to fit (a 1280×720 screen at 2/3,
  // a 4K screen at 2×), so nothing is cut off or tiny. look.scale overrides it.
  //
  // In a browser (Docker: tablets and PCs) each screen can also be "bigger": laid out for 1366×768, about 40% larger —
  // what an 8–11" tablet needs to be read across a room. Tablets get it by themselves; Settings → This screen → Screen
  // size picks (localStorage "opensky.size": auto | bigger | more). A screen held upright gets the portrait layout
  // (body.os-portrait: Home's week above, its cards below), laid out 800 (bigger: an iPad or a 10" tablet upright at its true size) or 1024 wide. The Pi is unchanged.
  applyScale() {
    const fixed = Number(this.config.scale);
    const W = window.innerWidth, H = window.innerHeight;
    let auto = Math.min(W / 1920, H / 1080);
    const browser = !/Electron\//.test(navigator.userAgent);
    const portrait = browser && H > W * 1.05;
    document.body.classList.toggle("os-portrait", portrait);
    if (browser) {
      let pick = "auto";
      try { pick = localStorage.getItem("opensky.size") || "auto"; } catch (e) { /* private mode */ }
      const coarse = !!(window.matchMedia && window.matchMedia("(pointer: coarse)").matches);
      const bigger = pick === "bigger" || (pick === "auto" && coarse);
      auto = portrait ? W / (bigger ? 800 : 1024) : bigger ? Math.min(W / 1366, H / 768) : auto;
    }
    const z = fixed > 0 ? fixed : Math.max(0.5, Math.min(2.5, auto));
    document.body.style.zoom = Math.abs(z - 1) < 0.01 ? "" : String(z);
    document.documentElement.style.setProperty("--os-zoom", String(z));
  },

  // Light / dark look: body.os-dark (lib/client/dark.css); "auto" follows the sun at home. OPENSKY_THEME {theme} if changed.
  applyTheme() {
    const S = window.OpenSkySun;
    const dark = this.theme === "dark" || (this.theme === "auto" && !!S && S.isDark(new Date(), Number(this.config.lat ?? NaN), Number(this.config.lon ?? NaN)));
    if (document.body.classList.contains("os-dark") === dark) return;
    document.body.classList.toggle("os-dark", dark);
    this.sendNotification("OPENSKY_THEME", { dark });
  },

  // The accent color for every module (css/opensky.css defines the default peach tones)
  applyAccent(accent) {
    const pal = window.OpenSkyEventColors && window.OpenSkyEventColors.PALETTE;
    const a = /^#[0-9a-f]{6}$/i.test(accent || "") ? accent : (pal && pal[accent] ? pal[accent][1] : null);
    if (!a) return;
    const root = document.documentElement.style, mix = (pct, other) => `color-mix(in srgb, ${a} ${pct}%, ${other})`;
    root.setProperty("--os-accent", a);
    root.setProperty("--os-accent-mid", a);   // filled buttons with white text: the full accent (readable)
    root.setProperty("--os-accent-light", mix(60, "white"));
    root.setProperty("--os-accent-soft", mix(28, "white"));
    root.setProperty("--os-accent-tint", mix(9, "white"));
    root.setProperty("--os-accent-dark", mix(78, "black"));
  },

  notificationReceived(n, payload) {
    if (n === "PAGE_CHANGED" && Number.isInteger(payload)) {
      this.activeIndex = payload;
      this.syncActive();
    } else if (n === "OPENSKY_WAKE") {
      this.wake();
    } else if (n === "OPENSKY_ACTIVITY") {   // a touch inside an embedded page (MMM-OpenSky-Embed)
      this.lastActivity = Date.now(); this.idleHandled = false;
    } else if (n === "OPENSKY_SLEEP") {
      if (!this.isAsleep()) this.sleep();
    } else if (n === "OPENSKY_FRAME_STATE" && payload) {
      this.frameOn = !!payload.on;
      if (!this.frameOn) { this.lastActivity = Date.now(); this.idleHandled = false; }
    } else if (n === "OPENSKY_LOOK" && payload) {   // Settings changed it (works at once)
      this.theme = ["dark", "auto"].includes(payload.theme) ? payload.theme : "light";
      this.applyTheme();
    } else if (n === "OPENSKY_PAST_SET" && payload) {   // Settings changed it (works at once)
      this.applyPast(payload.mode);
    } else if (n === "OPENSKY_FRAME_MINUTES") {   // Settings changed it
      this.frameMinutes = Number(payload) || 0;
    } else if (n === "OPENSKY_TOAST" && payload && payload.message) {
      window.OpenSkyToast(payload.message, payload.type || "info");
    }
  },

  /* ---------------- auto-return ---------------- */
  timerBusy() {
    const t = MM.getModules().withClass("MMM-OpenSky-Timer")[0];
    return !!(t && Array.isArray(t.timers) && t.timers.length);
  },

  async checkIdle() {
    const limit = this.config.idleReturnMinutes * 60 * 1000;
    if (this.idleHandled || Date.now() - this.lastActivity < limit) return;
    // Touches inside embedded pages (<webview>) never reach this page; the screen service sees every input device
    if (this.config.screenServiceUrl) {
      try {
        const r = await fetch(`${this.config.screenServiceUrl}/idle`, { signal: AbortSignal.timeout(3000) });
        const secs = (await r.json()).idle_seconds;
        if (typeof secs === "number") this.lastActivity = Math.max(this.lastActivity, Date.now() - secs * 1000);
      } catch (e) { /* not available: page events only */ }
    }
    if (this.idleHandled || Date.now() - this.lastActivity < limit) return;
    this.idleHandled = true;
    const timerPage = this.config.pages.find((p) => p.key === "timer");
    if (timerPage && this.activeIndex === timerPage.index && this.timerBusy()) return;
    Log.info(`${this.name}: idle, returning to the first page`);
    this.sendNotification("OPENSKY_IDLE_RESET");
    this.sendNotification("HIDE_KEYBOARD");
    if (this.activeIndex !== 0) this.goPage(0);
  },

  // Photo frame mode: after frameMinutes without a touch, while awake, with nothing in progress (a timer, a popup,
  // the keyboard); Home decides whether there are photos to show
  async checkFrame() {
    const limit = this.frameMinutes * 60 * 1000;
    if (!(limit > 0) || this.frameOn || this.isAsleep() || Date.now() - this.lastActivity < limit) return;
    if (this.config.screenServiceUrl) {   // touches inside embedded pages
      try {
        const r = await fetch(`${this.config.screenServiceUrl}/idle`, { signal: AbortSignal.timeout(3000) });
        const secs = (await r.json()).idle_seconds;
        if (typeof secs === "number") this.lastActivity = Math.max(this.lastActivity, Date.now() - secs * 1000);
      } catch (e) { /* page events only */ }
    }
    if (Date.now() - this.lastActivity < limit || this.frameOn || this.isAsleep() || this.timerBusy() || this.uiBusy()) return;
    this.sendNotification("HIDE_KEYBOARD");
    this.sendNotification("OPENSKY_FRAME_REQUEST");
  },

  uiBusy() {
    return document.body.classList.contains("kb-open") ||
      !!document.querySelector(".calendar-editor-overlay, .osl-overlay, .osp-overlay, .osu-overlay, .os-pop-overlay, .ost-overlay:not([hidden]), .timer-banner:not([hidden])");
  },

  /* ---------------- DOM ---------------- */
  getDom() {
    const ui = this.config.ui;
    const wrap = document.createElement("div");
    wrap.className = "os-side-wrap";
    wrap.style.setProperty("--tile-gap", `${ui.gap}px`);
    wrap.style.setProperty("--tile-size", `${ui.tile}px`);
    wrap.style.setProperty("--icon-size", `${ui.icon}px`);
    wrap.style.setProperty("--label-size", `${ui.font}px`);
    wrap.innerHTML = `<div class="os-side-track"></div><div class="os-side-col"></div>`;
    const col = wrap.querySelector(".os-side-col");

    this.config.pages.forEach((p) => {
      const icon = p.key === "home" ? `<span class="os-badge">${this.escape(this.config.familyInitial)}</span>` : this.icon(p.icon || p.key);
      col.appendChild(this.tile(`page-${p.key}`, icon, p.label, () => this.goPage(p.index)));
    });
    const spacer = document.createElement("div");
    spacer.className = "os-side-spacer";
    col.appendChild(spacer);
    col.appendChild(this.tile("sleep", this.icon("sleep"), "Sleep", () => this.sleep(), true));
    if (this.config.showSettings) col.appendChild(this.tile("settings", this.icon("settings"), "Settings", () => this.sendNotification("OPENSKY_SETTINGS_OPEN"), true));
    this.col = col;
    this.syncActive();
    return wrap;
  },

  tile(key, iconHtml, label, handler, utility = false) {
    const b = document.createElement("button");
    b.className = `os-tile os-${key}` + (utility ? " os-utility" : "");
    b.dataset.key = key;
    b.innerHTML = `<div class="os-icon">${iconHtml}</div><div class="os-label">${this.escape(label)}</div>`;
    b.onclick = handler;
    return b;
  },

  syncActive() {
    if (!this.col) return;
    const page = this.config.pages.find((p) => p.index === this.activeIndex);
    this.col.querySelectorAll(".os-tile").forEach((el) => el.classList.toggle("active", !!page && el.dataset.key === `page-${page.key}`));
  },

  goPage(index) {
    this.activeIndex = index;
    this.sendNotification("PAGE_CHANGED", index);
    this.syncActive();
  },

  /* ---------------- sleep / wake ---------------- */
  async sleep() {
    this.sendNotification("OPENSKY_FRAME_CLOSE");   // photo frame mode ends with sleep
    this.sendNotification("HIDE_KEYBOARD");
    if (this.config.screenServiceUrl) {
      try {
        // the screen service has no CORS headers; a no-cors request still runs it
        await fetch(`${this.config.screenServiceUrl}/monitor/off`, { mode: "no-cors", signal: AbortSignal.timeout(3000) });
        this.sendNotification("OPENSKY_SCREEN_SLEEP", true);
        return;
      } catch (e) { /* fall back to the soft-sleep cover */ }
    }
    this.softSleep(true);
  },

  // Black cover over everything; the waking touch is swallowed so it doesn't also press a button
  softSleep(on) {
    if (!this.cover) {
      const c = document.createElement("div");
      c.className = "os-sleep-cover";
      c.hidden = true;
      const swallow = (e) => { e.preventDefault(); e.stopPropagation(); };
      ["pointerdown", "pointerup", "click", "touchstart", "touchend", "mousedown", "mouseup"].forEach((ev) => c.addEventListener(ev, swallow, true));
      c.addEventListener("pointerup", () => this.wake(), true);
      document.addEventListener("keydown", () => { if (!c.hidden) this.wake(); }, true);
      document.body.appendChild(c);
      this.cover = c;
    }
    if (on) { this.cover.hidden = false; this.sendNotification("OPENSKY_SCREEN_SLEEP", true); }
  },

  isAsleep() { return !!(this.cover && !this.cover.hidden); },
  idleSeconds() { return (Date.now() - this.lastActivity) / 1000; },

  wake() {
    if (!this.cover || this.cover.hidden) return;
    // keep the cover a moment so the tail of the waking touch is swallowed too
    setTimeout(() => { this.cover.hidden = true; }, 400);
    this.lastActivity = Date.now();
    this.sendNotification("OPENSKY_SCREEN_SLEEP", false);
  },

  /* ---------------- helpers ---------------- */
  escape(s) { return String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]); },

  // One consistent icon set: 24×24, 2 px round strokes (Lucide-style), colored by CSS
  // the shared icon set (lib/client/opensky-client.js → OpenSkyIcons): pages, web pages, Sleep, Settings
  icon(name) { return window.OpenSkyIcons.svg(name); }
});
