/* MMM-OpenSky-Food — the Food page: places to eat near home (OpenStreetMap, or Google Places with the family's key).
 * - chips: kind (restaurants, fast food, cafés, bars, dessert), open now, takeout, delivery, favorites; a cuisine and a sort
 * - a card per place: open / closed (and until when), distance and a rough drive time, cuisine, takeout / delivery, ♥
 * - tap a card: hours for the week, address, phone, a QR code to open directions (or the website) on a phone,
 *   ♥, "We chose this!" (a tally) and a note
 * - "Surprise me": a random pick from what's shown (open ones first)
 * - the auto-return clears the filters
 */
Module.register("MMM-OpenSky-Food", {
  defaults: {
    provider: "osm",
    lat: null,
    lon: null,
    radiusKm: 8,
    units: "imperial"
  },

  getStyles() { return ["modules/opensky-lib/client/picker.css", "MMM-OpenSky-Food.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js", "modules/opensky-lib/client/opening-hours.js", "modules/opensky-lib/client/vendor/qrcode.js", "modules/opensky-lib/client/picker.js"]; },

  KINDS: [["all", "All"], ["restaurant", "Restaurants"], ["fast", "Fast food"], ["cafe", "Cafés"], ["bar", "Bars"], ["dessert", "Dessert"]],
  KIND_NAMES: { restaurant: "Restaurant", fast: "Fast food", cafe: "Café", bar: "Bar", dessert: "Dessert" },

  start() {
    this.places = [];
    this.fam = { favorites: {}, chosen: {}, notes: {} };
    this.state = null;
    this.resetFilters();
    this.sendSocketNotification("OS_FD_INIT", { provider: this.config.provider, lat: this.config.lat, lon: this.config.lon, radiusKm: this.config.radiusKm });
    setInterval(() => { if (this.root && this.places.length) this.renderCards(); }, 60 * 1000);   // open / closed follow the clock
  },

  resetFilters() { this.f = { kind: "all", open: false, takeout: false, delivery: false, fav: false, cuisine: "", sort: "near" }; },
  locale() { return (typeof config !== "undefined" && config.locale) || "en-US"; },
  hour12() { return !(typeof config !== "undefined" && config.timeFormat === 24); },
  svg(p, cls = "") { return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${p}</svg>`; },
  ICON: {
    heart: '<path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 0 0-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 0 0 0-7.8z"/>',
    bag: '<path d="M6 7h12l-1 13H7z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
    car: '<path d="M5 17h14M5 17v2.5M19 17v2.5M3.5 12l2-5.5A2 2 0 0 1 7.4 5h9.2a2 2 0 0 1 1.9 1.5l2 5.5"/><rect x="3" y="11.5" width="18" height="6" rx="2"/>',
    pin: '<path d="M12 21s-7-6.2-7-11.5a7 7 0 0 1 14 0C19 14.8 12 21 12 21z"/><circle cx="12" cy="9.5" r="2.5"/>',
    phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
    dice: '<rect x="3" y="3" width="18" height="18" rx="4"/><circle cx="8" cy="8" r="1.3"/><circle cx="16" cy="8" r="1.3"/><circle cx="12" cy="12" r="1.3"/><circle cx="8" cy="16" r="1.3"/><circle cx="16" cy="16" r="1.3"/>',
    star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
    check: '<path d="M5 12.5l4.5 4.5L19 7.5"/>',
    retry: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>'
  },
  dist(p) {
    if (this.config.units === "metric") return `${p.km < 10 ? p.km.toFixed(1) : Math.round(p.km)} km`;
    const mi = p.km * 0.621371;
    return `${mi < 10 ? mi.toFixed(1) : Math.round(mi)} mi`;
  },
  today() { const d = new Date(), p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },

  // "Open · until 10 PM" / "Closed · opens 11 AM" / "Closed today" / "" (unknown)
  status(p, now = new Date()) {
    const H = window.OpenSkyHours;
    if (!H || !p.hours) return { open: null, text: p.hoursText ? "See hours" : "Hours not listed" };
    const t = (min) => new Date(now.getTime() + min * 60000).toLocaleTimeString(this.locale(), { hour: "numeric", minute: "2-digit", hour12: this.hour12() }).replace(/:00(?= ?[AP]M)/, "");
    if (H.isOpen(p.hours, now)) {
      const c = H.closesIn(p.hours, now);
      return { open: true, text: c === Infinity ? "Open 24 hours" : c != null && c <= 24 * 60 ? (c <= 60 ? `Open · closes soon (${t(c)})` : `Open · until ${t(c)}`) : "Open" };
    }
    const n = H.opensNext(p.hours, now);
    if (!n) return { open: false, text: "Closed" };
    if (n.inMinutes < 24 * 60 && new Date(now.getTime() + n.inMinutes * 60000).getDate() === now.getDate()) return { open: false, text: `Closed · opens ${t(n.inMinutes)}` };
    const dayName = new Date(2024, 0, 7 + n.day).toLocaleDateString(this.locale(), { weekday: "short" });
    return { open: false, text: `Closed · opens ${n.inMinutes < 48 * 60 ? "tomorrow" : dayName} ${t(n.inMinutes)}` };
  },

  notificationReceived(n) {
    if (n === "OPENSKY_IDLE_RESET") { this.closePopup(); this.resetFilters(); this.render(); const g = this.root && this.root.querySelector(".fd-cards"); if (g) g.scrollTop = 0; }
    else if (n === "PAGE_CHANGED") this.closePopup();
  },

  socketNotificationReceived(n, p) {
    if (n === "OS_FD_PLACES") {
      this.state = p;
      this.trying = false;
      this.places = Array.isArray(p.places) ? p.places : [];
      this.fam = p.family || this.fam;
      this.render();
    } else if (n === "OS_FD_FAMILY") {
      this.fam = p.family;
      this.renderCards();
      if (this.popup && this.popupPlace) this.detail(this.popupPlace, true);
    } else if (n === "OS_FD_ERROR") window.OpenSkyToast(p.message, "error");
  },

  /* ---------------- the page ---------------- */
  getDom() {
    if (!this.root) {
      this.root = document.createElement("div");
      this.root.className = "fd-root";
      this.root.innerHTML = `
        <header class="fd-head">
          <span class="fd-title">${this.svg('<path d="M5 3v7a2 2 0 0 0 2 2h1v9M10 3v7M7.5 3v6"/><path d="M18 21V3c-2.2 0-4 2.2-4 6v4h4"/>')}Food</span>
          <span class="fd-count"></span>
          <span class="fd-spacer"></span>
          <button class="fd-btn fd-surprise">${this.svg(this.ICON.dice)}<span>Surprise me</span></button>
        </header>
        <div class="fd-bar">
          <div class="fd-chips fd-kinds"></div>
          <div class="fd-chips fd-filters"></div>
          <span class="fd-spacer"></span>
          <select class="fd-select fd-cuisine" data-osp-title="Cuisine"></select>
          <select class="fd-select fd-sort" data-osp-title="Sort by"></select>
        </div>
        <div class="fd-msg" hidden></div>
        <div class="fd-cards"></div>`;
      this.root.querySelector(".fd-surprise").onclick = () => this.surprise();
    }
    this.render();
    return this.root;
  },

  shown() {
    const f = this.f, now = new Date();
    let list = this.places.filter((p) => (f.kind === "all" || p.kind === f.kind) && (!f.takeout || p.takeout === true) && (!f.delivery || p.delivery === true) &&
      (!f.fav || this.fam.favorites[p.id]) && (!f.cuisine || p.cuisine.includes(f.cuisine)) && (!f.open || this.status(p, now).open === true));
    const chosen = (p) => (this.fam.chosen[p.id] || []).length;
    const sorts = { near: (a, b) => a.km - b.km, name: (a, b) => a.name.localeCompare(b.name), rated: (a, b) => (b.rating || 0) - (a.rating || 0) || a.km - b.km, chosen: (a, b) => chosen(b) - chosen(a) || a.km - b.km };
    return list.sort(sorts[f.sort] || sorts.near);
  },

  render() {
    if (!this.root) return;
    const q = (s) => this.root.querySelector(s), f = this.f;
    const chip = (box, label, on, fn, icon) => { const b = document.createElement("button"); b.className = "fd-chip" + (on ? " on" : ""); b.innerHTML = `${icon ? this.svg(icon) : ""}<span></span>`; b.lastChild.textContent = label; b.onclick = fn; box.appendChild(b); };
    const kinds = q(".fd-kinds"); kinds.innerHTML = "";
    const present = new Set(this.places.map((p) => p.kind));
    this.KINDS.filter(([k]) => k === "all" || present.has(k)).forEach(([k, label]) => chip(kinds, label, f.kind === k, () => { f.kind = k; this.render(); }));
    const filters = q(".fd-filters"); filters.innerHTML = "";
    chip(filters, "Open now", f.open, () => { f.open = !f.open; this.render(); });
    if (this.places.some((p) => p.takeout)) chip(filters, "Takeout", f.takeout, () => { f.takeout = !f.takeout; this.render(); }, this.ICON.bag);
    if (this.places.some((p) => p.delivery)) chip(filters, "Delivery", f.delivery, () => { f.delivery = !f.delivery; this.render(); }, this.ICON.car);
    chip(filters, "Favorites", f.fav, () => { f.fav = !f.fav; this.render(); }, this.ICON.heart);
    // cuisine: the ones that appear, most common first; sort
    const counts = {};
    this.places.forEach((p) => p.cuisine.forEach((c) => { counts[c] = (counts[c] || 0) + 1; }));
    const cuisines = Object.keys(counts).sort((a, b) => counts[b] - counts[a] || a.localeCompare(b)).slice(0, 40);
    // a new <select> each time (its touch picker is made again below; a copy would keep the "done" mark)
    const fresh = (sel) => {
      const n = document.createElement("select");
      n.className = sel.className;
      n.dataset.ospTitle = sel.dataset.ospTitle;
      if (sel.nextElementSibling && sel.nextElementSibling.classList.contains("osp-field")) sel.nextElementSibling.remove();
      sel.replaceWith(n);
      return n;
    };
    const cs = fresh(q(".fd-cuisine"));
    cs.innerHTML = `<option value="">Any cuisine</option>${cuisines.map((c) => `<option value="${c.replace(/[&<>"]/g, "")}">${c.replace(/[&<>"]/g, "")} (${counts[c]})</option>`).join("")}`;
    cs.value = f.cuisine;
    cs.onchange = () => { f.cuisine = cs.value; this.render(); };
    const so = fresh(q(".fd-sort"));
    const hasRating = this.places.some((p) => p.rating);
    so.innerHTML = [["near", "Closest first"], ["name", "A – Z"], ...(hasRating ? [["rated", "Top rated"]] : []), ["chosen", "Most chosen"]].map(([v, l]) => `<option value="${v}">${l}</option>`).join("");
    so.value = f.sort;
    so.onchange = () => { f.sort = so.value; this.render(); };
    if (window.OpenSkyPicker) window.OpenSkyPicker.enhance(q(".fd-bar"));
    this.renderCards();
  },

  /** What went wrong, in plain words, and what can be done: {big, title, text, retry, setup}.
   *  errorCode from the Pi (lib/food.js): busy · offline · setup · other. `stale` = an older list is still shown. */
  problem(st, stale) {
    const service = st.provider === "google" ? "Google Places" : "OpenStreetMap";
    const at = st.retryAt ? new Date(st.retryAt).toLocaleTimeString(this.locale(), { hour: "numeric", minute: "2-digit", hour12: this.hour12() }) : "";
    const code = st.errorCode || "other";
    if (stale) {
      const when = st.fetchedAt ? new Date(st.fetchedAt).toLocaleDateString(this.locale(), { month: "short", day: "numeric" }) : "";
      return { text: code === "setup" ? `Couldn't update the list: ${st.error}` : when ? `Couldn't update the list — showing the one from ${when}.` : "Couldn't update the list — showing the last one.",
        retry: code !== "setup", setup: code === "setup" };
    }
    const again = at ? ` OpenSky tries again by itself at ${at}.` : "";
    if (code === "busy") return { big: true, title: `${service} is busy right now`,
      text: st.provider === "google" ? `Nothing is wrong with your setup.${again}` : `Nothing is wrong with your setup: the free service that lists places to eat is sometimes overloaded.${again}`, retry: true };
    if (code === "offline") return { big: true, title: "No internet connection",
      text: `Check the Wi-Fi.${again}`, retry: true };
    if (code === "setup") return { big: true, title: "Food needs setting up", text: st.error, setup: true };
    return { big: true, title: "Couldn't load places to eat", text: st.error, retry: true };
  },

  /** The message area: one line, or (big) a title, an explanation and buttons — Try again / Set up from your phone. */
  message(box, m) {
    box.hidden = false;
    box.className = "fd-msg" + (m.big ? " big" : "");
    box.innerHTML = `<div class="fd-msg-words">${m.title ? "<b class=\"fd-msg-title\"></b>" : ""}<span class="fd-msg-text"></span></div><div class="fd-msg-acts"></div>`;
    if (m.title) box.querySelector(".fd-msg-title").textContent = m.title;
    box.querySelector(".fd-msg-text").textContent = m.text || "";
    const acts = box.querySelector(".fd-msg-acts");
    const btn = (label, cls, fn, icon) => { const b = document.createElement("button"); b.className = `fd-btn ${cls}`; b.innerHTML = `${this.svg(icon)}<span></span>`; b.lastChild.textContent = label; b.onclick = fn; acts.appendChild(b); return b; };
    if (m.setup) btn("Set up from your phone", "fd-setup", () => this.sendNotification("OPENSKY_SETUP_OPEN"), this.ICON.phone);
    if (m.retry) {
      const b = btn(this.trying ? "Trying…" : "Try again", "fd-retry" + (m.setup ? " quiet" : ""), () => { this.trying = true; b.disabled = true; b.lastChild.textContent = "Trying…"; this.sendSocketNotification("OS_FD_REFRESH"); }, this.ICON.retry);
      b.disabled = !!this.trying;
    }
    acts.hidden = !acts.children.length;
  },

  renderCards() {
    if (!this.root) return;
    const q = (s) => this.root.querySelector(s), st = this.state;
    const msg = q(".fd-msg"), cards = q(".fd-cards");
    const list = this.shown();
    const radius = st ? (this.config.units === "metric" ? `${st.radiusKm} km` : `${Math.round(st.radiusKm * 0.621371 * 10) / 10} mi`) : "";
    q(".fd-count").textContent = st ? `${list.length === this.places.length ? this.places.length : `${list.length} of ${this.places.length}`} places within ${radius}` : "";
    q(".fd-surprise").disabled = !list.length;
    if (!st) { this.message(msg, { text: "Finding places to eat near you…" }); cards.innerHTML = ""; return; }
    if (st.error && !this.places.length) { q(".fd-count").textContent = ""; this.message(msg, this.problem(st, false)); cards.innerHTML = ""; return; }
    if (st.error) this.message(msg, this.problem(st, true));
    else if (!list.length) this.message(msg, { text: this.places.length ? "Nothing matches — try fewer filters." : "No places found nearby. A bigger distance (phone setup → Food) may help." });
    else msg.hidden = true;
    const top = cards.scrollTop;
    cards.innerHTML = "";
    const now = new Date();
    for (const p of list.slice(0, 300)) {
      const s = this.status(p, now);
      const c = document.createElement("button");
      c.className = `fd-card fd-k-${p.kind}` + (s.open === false ? " closed" : "");
      c.dataset.id = p.id;
      const chosen = (this.fam.chosen[p.id] || []).length;
      c.innerHTML = `<span class="fd-card-top"><b class="fd-name"></b>${this.fam.favorites[p.id] ? `<span class="fd-fav">${this.svg(this.ICON.heart)}</span>` : ""}</span>
        <span class="fd-what"></span>
        <span class="fd-status ${s.open === true ? "open" : s.open === false ? "shut" : "unknown"}"></span>
        <span class="fd-meta"><span class="fd-dist">${this.svg(this.ICON.pin)}<span></span></span>
          ${p.takeout ? `<span class="fd-tag" title="Takeout">${this.svg(this.ICON.bag)}</span>` : ""}${p.delivery ? `<span class="fd-tag" title="Delivery">${this.svg(this.ICON.car)}</span>` : ""}
          ${p.rating ? `<span class="fd-rating">${this.svg(this.ICON.star)}${p.rating.toFixed(1)}</span>` : ""}${p.price ? `<span class="fd-price">${"$".repeat(p.price)}</span>` : ""}
          ${chosen ? `<span class="fd-chosen">${this.svg(this.ICON.check)}${chosen}×</span>` : ""}</span>`;
      c.querySelector(".fd-name").textContent = p.name;
      c.querySelector(".fd-what").textContent = [this.KIND_NAMES[p.kind], ...p.cuisine].filter((x, i, a) => x && a.indexOf(x) === i).join(" · ");
      c.querySelector(".fd-status").textContent = s.text;
      c.querySelector(".fd-dist span").textContent = `${this.dist(p)} · ~${p.minutes} min`;
      c.onclick = () => this.detail(p);
      cards.appendChild(c);
    }
    cards.scrollTop = top;
  },

  surprise() {
    const list = this.shown();
    if (!list.length) return;
    const open = list.filter((p) => this.status(p).open === true);
    const pool = open.length ? open : list;
    let pick = pool[Math.floor(Math.random() * pool.length)];
    if (pool.length > 1 && this.lastSurprise === pick.id) pick = pool[(pool.indexOf(pick) + 1) % pool.length];
    this.lastSurprise = pick.id;
    this.detail(pick, false, true);
  },

  /* ---------------- the detail popup ---------------- */
  closePopup() {
    if (!this.popup) return;
    this.popup.remove();
    this.popup = null;
    this.popupPlace = null;
    this.sendNotification("HIDE_KEYBOARD");
  },

  detail(p, keep, surprise) {
    const scroll = keep && this.popup ? this.popup.querySelector(".os-pop-body").scrollTop : 0;
    const wasSurprise = keep ? this.popupSurprise : !!surprise;
    this.closePopup();
    this.popupPlace = p;
    this.popupSurprise = wasSurprise;
    const s = this.status(p), H = window.OpenSkyHours, fav = !!this.fam.favorites[p.id];
    const chosen = this.fam.chosen[p.id] || [], today = this.today(), choseToday = chosen.includes(today);
    const o = document.createElement("div");
    o.className = "os-pop-overlay fd-pop";
    o.innerHTML = `<div class="os-pop fd-detail" role="dialog">
      <div class="os-pop-head"><span class="os-pop-title"></span><button class="os-pop-x" aria-label="Close">×</button></div>
      <div class="os-pop-body">
        ${wasSurprise ? `<div class="fd-surprised">${this.svg(this.ICON.dice)}How about…</div>` : ""}
        <div class="fd-d-what"></div>
        <div class="fd-d-row"><span class="fd-status ${s.open === true ? "open" : s.open === false ? "shut" : "unknown"}"></span><span class="fd-d-dist"></span></div>
        <div class="fd-d-cols">
          <div class="fd-d-left">
            <div class="fd-d-hours"></div>
            <div class="fd-d-info"></div>
          </div>
          <div class="fd-d-qr"><div class="fd-qr"></div><small></small></div>
        </div>
        <div class="fd-d-family">
          <button class="fd-act fd-act-fav${fav ? " on" : ""}">${this.svg(this.ICON.heart)}<span>${fav ? "Favorite" : "Add to favorites"}</span></button>
          <button class="fd-act fd-act-chose${choseToday ? " on" : ""}">${this.svg(this.ICON.check)}<span>${choseToday ? "Chosen today ✓" : "We chose this!"}</span></button>
        </div>
        <div class="fd-d-tally"></div>
        <div><div class="os-pop-label">Our note</div><input class="os-pop-input fd-note" maxlength="300" placeholder="e.g. Ask for the corner booth"></div>
      </div>
      <div class="os-pop-actions"></div></div>`;
    const q = (sel) => o.querySelector(sel);
    q(".os-pop-title").textContent = p.name;
    q(".fd-d-what").textContent = [this.KIND_NAMES[p.kind], ...p.cuisine, p.price ? "$".repeat(p.price) : null, p.rating ? `★ ${p.rating.toFixed(1)}${p.ratings ? ` (${p.ratings})` : ""}` : null].filter(Boolean).join(" · ");
    q(".fd-d-row .fd-status").textContent = s.text;
    q(".fd-d-dist").textContent = `${this.dist(p)} away · about ${p.minutes} min by car`;
    // hours: the week, today first and bold
    const hours = q(".fd-d-hours");
    const same = p.hours && H && [0, 1, 2, 3, 4, 5, 6].every((d) => H.dayText(p.hours, d) === H.dayText(p.hours, 0));
    if (same) {
      const r = document.createElement("div");
      r.className = "fd-h today";
      r.innerHTML = "<span>Every day</span><span></span>";
      r.lastChild.textContent = H.dayText(p.hours, 0, this.locale(), this.hour12());
      hours.appendChild(r);
    } else if (p.hours && H) {
      const now = new Date().getDay();
      for (let k = 0; k < 7; k++) {
        const d = (now + k) % 7;
        const r = document.createElement("div");
        r.className = "fd-h" + (k === 0 ? " today" : "");
        r.innerHTML = "<span></span><span></span>";
        r.firstChild.textContent = k === 0 ? "Today" : new Date(2024, 0, 7 + d).toLocaleDateString(this.locale(), { weekday: "long" });
        r.lastChild.textContent = H.dayText(p.hours, d, this.locale(), this.hour12());
        hours.appendChild(r);
      }
    } else {
      hours.className = "fd-d-hours none";
      hours.textContent = p.hoursText ? `Hours: ${p.hoursText}` : "Opening hours aren't listed — call ahead.";
    }
    const info = q(".fd-d-info");
    const line = (icon, txt) => { if (!txt) return; const r = document.createElement("div"); r.className = "fd-i"; r.innerHTML = `${this.svg(icon)}<span></span>`; r.lastChild.textContent = txt; info.appendChild(r); };
    line(this.ICON.pin, p.address);
    line(this.ICON.phone, p.phone);
    const opts = [p.dineIn === false ? null : p.dineIn ? "Dine in" : null, p.takeout ? "Takeout" : p.takeout === false ? "No takeout" : null, p.delivery ? "Delivery" : p.delivery === false ? "No delivery" : null].filter(Boolean);
    line(this.ICON.bag, opts.join(" · "));
    // QR: directions (or the website) on a phone
    const target = `https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lon}`;
    try {
      const qr = qrcode(0, "M"); qr.addData(target); qr.make();
      q(".fd-qr").innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
      q(".fd-d-qr small").textContent = "Scan for directions";
    } catch (e) { q(".fd-d-qr").remove(); }
    if (p.website) { const w = document.createElement("div"); w.className = "fd-i fd-web"; w.textContent = p.website.replace(/^https?:\/\/(www\.)?/, "").replace(/\/$/, ""); info.appendChild(w); }
    // tally
    q(".fd-d-tally").textContent = chosen.length ? `Chosen ${chosen.length} time${chosen.length > 1 ? "s" : ""} · last ${new Date(`${chosen[chosen.length - 1]}T12:00`).toLocaleDateString(this.locale(), { month: "long", day: "numeric" })}` : "";
    const note = q(".fd-note");
    note.value = this.fam.notes[p.id] || "";
    const saveNote = () => { const v = note.value.replace(/\s+/g, " ").trim(); if (v !== (this.fam.notes[p.id] || "")) this.sendSocketNotification("OS_FD_NOTE", { id: p.id, text: v }); };
    note.addEventListener("change", saveNote);
    note.addEventListener("keydown", (e) => { if (e.key === "Enter") { saveNote(); note.blur(); } });
    q(".fd-act-fav").onclick = () => this.sendSocketNotification("OS_FD_FAV", { id: p.id, on: !fav });
    q(".fd-act-chose").onclick = () => this.sendSocketNotification(choseToday ? "OS_FD_UNCHOSE" : "OS_FD_CHOSE", { id: p.id, day: today });
    const acts = q(".os-pop-actions");
    const btn = (label, cls, fn) => { const b = document.createElement("button"); b.className = `os-pop-btn ${cls}`; b.textContent = label; b.onclick = fn; acts.appendChild(b); };
    if (wasSurprise) btn("Pick another", "", () => { saveNote(); this.surprise(); });
    btn("Close", "primary", () => { saveNote(); this.closePopup(); });
    q(".os-pop-x").onclick = () => { saveNote(); this.closePopup(); };
    let pressedOutside = false;
    o.addEventListener("pointerdown", (e) => { pressedOutside = e.target === o; });
    o.addEventListener("click", (e) => { if (e.target === o && pressedOutside) { saveNote(); this.closePopup(); } });
    document.body.appendChild(o);
    this.popup = o;
    q(".os-pop-body").scrollTop = scroll;
  }
});
