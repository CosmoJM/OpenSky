/* MMM-OpenSky-Meals — the Meals page: the week's meals (Dinner, and Breakfast / Lunch / Snack when turned on), kept on
 * the Pi (lib/meals.js).
 * - tap a slot: type a meal or pick a saved one; "Remember" keeps it (with its ingredients) for next time
 * - a planned meal: change it, clear it, move it to another day (swaps), or put its ingredients on a list
 * - Saved meals: change or delete the family's saved meals
 * - ‹ This week ›; the auto-return goes back to this week
 * Also gives Home its days' meals: Home sends OPENSKY_MEALS_WANTED {from, days} → OPENSKY_MEALS {from, meals}.
 */
Module.register("MMM-OpenSky-Meals", {
  defaults: {
    slots: ["dinner"],        // which meals: breakfast, lunch, dinner, snack
    list: "",                 // the list ingredients go to (a list's name); "" = the first list
    firstDayOfWeek: 0
  },

  getStyles() { return ["MMM-OpenSky-Meals.css"]; },
  getScripts() { return ["modules/opensky-lib/client/opensky-client.js"]; },

  SLOT_NAMES: { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", snack: "Snack" },

  start() {
    this.offset = 0;   // weeks from this one
    this.week = null;
    this.popup = null;
    this.lists = new Map();   // list provider → lists (for "Add ingredients to …")
    this.slots = ["breakfast", "lunch", "dinner", "snack"].filter((s) => this.config.slots.includes(s));
    if (!this.slots.length) this.slots = ["dinner"];
    this.sendSocketNotification("OS_ML_INIT", { firstDay: this.config.firstDayOfWeek });
    this.ask();
    this.today = this.ymd(new Date());
    setInterval(() => { const t = this.ymd(new Date()); if (t !== this.today) { this.today = t; this.ask(); this.render(); } }, 60 * 1000);
  },

  ymd(d) { const p = (n) => String(n).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; },
  locale() { return (typeof config !== "undefined" && config.locale) || "en-US"; },
  shownDay() { const d = new Date(); d.setHours(12, 0, 0, 0); d.setDate(d.getDate() + this.offset * 7); return this.ymd(d); },
  ask() { this.sendSocketNotification("OS_ML_WEEK", { day: this.shownDay() }); },
  svg(paths) { return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${paths}</svg>`; },
  dateOf(k) { return new Date(`${k}T12:00:00`); },

  notificationReceived(n, p) {
    if (n === "OPENSKY_IDLE_RESET") { this.closePopup(true); if (this.offset !== 0) { this.offset = 0; this.ask(); this.render(); } }
    else if (n === "PAGE_CHANGED") this.closePopup(true);
    else if (n === "OPENSKY_MEALS_WANTED" && p) this.sendSocketNotification("OS_ML_HOME", p);
    else if (n === "OPENSKY_LISTS" && p && p.source) this.lists.set(p.source, Array.isArray(p.lists) ? p.lists : []);
    else if (n === "OPENSKY_LIST_ITEMS_ADDED" && p && p.from === this.identifier) {
      if (p.error) window.OpenSkyToast(p.error, "error");
      else window.OpenSkyToast(p.added ? `${p.added} added to ${p.list}${p.skipped ? ` (${p.skipped} already there)` : ""}` : `Already on ${p.list}`, "success");
      this.popupBusy(false);
      if (!p.error) this.closePopup(true);
    }
  },

  socketNotificationReceived(n, p) {
    if (n === "OS_ML_STATE") {
      if (p.days.every((d) => d.day !== this.shownDay())) return;   // a week no longer shown
      this.week = p;
      this.render();
    } else if (n === "OS_ML_HOME") {
      this.sendNotification("OPENSKY_MEALS", p);
    } else if (n === "OS_ML_DONE") {
      if (p && p.keepOpen && this.popup && this.popup.classList.contains("ml-saved-pop")) { this.popupBusy(false); this.savedMeals(); return; }
      this.closePopup(true);
    } else if (n === "OS_ML_ERROR") {
      window.OpenSkyToast(p.message, "error");
      this.popupBusy(false, p.message);
    }
  },

  /* ---------------- the page ---------------- */
  getDom() {
    if (!this.root) {
      this.root = document.createElement("div");
      this.root.className = "ml-root";
      this.root.innerHTML = `
        <header class="ml-head">
          <span class="ml-title">${this.svg('<path d="M5 3v7a2 2 0 0 0 2 2h1v9M10 3v7M7.5 3v6"/><path d="M18 21V3c-2.2 0-4 2.2-4 6v4h4"/>')}Meals</span>
          <span class="ml-range"></span>
          <span class="ml-spacer"></span>
          <button class="ml-btn ml-saved">${this.svg('<path d="M19 21l-7-4-7 4V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>')}<span>Saved meals</span></button>
          <span class="ml-nav">
            <button class="ml-btn ml-prev" aria-label="Week before">${this.svg('<path d="M15 5l-7 7 7 7"/>')}</button>
            <button class="ml-btn ml-this">This week</button>
            <button class="ml-btn ml-next" aria-label="Week after">${this.svg('<path d="M9 5l7 7-7 7"/>')}</button>
          </span>
        </header>
        <div class="ml-grid"></div>`;
      const q = (s) => this.root.querySelector(s);
      q(".ml-prev").onclick = () => this.move(-1);
      q(".ml-next").onclick = () => this.move(1);
      q(".ml-this").onclick = () => { this.offset = 0; this.ask(); this.render(); };
      q(".ml-saved").onclick = () => this.savedMeals();
    }
    this.render();
    return this.root;
  },

  move(d) { this.offset = Math.max(-8, Math.min(52, this.offset + d)); this.ask(); this.render(); },

  render() {
    if (!this.root) return;
    const q = (s) => this.root.querySelector(s);
    q(".ml-prev").disabled = this.offset <= -8;
    q(".ml-this").classList.toggle("on", this.offset === 0);
    const w = this.week;
    if (!w || !w.days.some((d) => d.day === this.shownDay())) return;
    const a = this.dateOf(w.days[0].day), b = this.dateOf(w.days[6].day), loc = this.locale();
    q(".ml-range").textContent = `${a.toLocaleDateString(loc, { month: "short", day: "numeric" })} – ${b.toLocaleDateString(loc, a.getMonth() === b.getMonth() ? { day: "numeric" } : { month: "short", day: "numeric" })}`;
    const grid = q(".ml-grid");
    grid.style.setProperty("--ml-rows", this.slots.length);
    grid.classList.toggle("ml-one", this.slots.length === 1);
    grid.innerHTML = "";
    const today = this.ymd(new Date());
    for (const d of w.days) {
      const col = document.createElement("section");
      col.className = "ml-day" + (d.day === today ? " ml-today" : "") + (d.day < today ? " ml-past" : "");
      const dt = this.dateOf(d.day);
      col.innerHTML = `<div class="ml-day-head"><b></b><span></span></div>`;
      col.querySelector("b").textContent = d.day === today ? "Today" : dt.toLocaleDateString(loc, { weekday: "short" });
      col.querySelector("span").textContent = dt.toLocaleDateString(loc, { month: "short", day: "numeric" });
      for (const slot of this.slots) {
        const m = d.meals[slot];
        const cell = document.createElement("button");
        cell.className = `ml-cell ml-${slot}` + (m ? " set" : "");
        cell.dataset.day = d.day;
        cell.dataset.slot = slot;
        cell.innerHTML = `${this.slots.length > 1 ? `<small class="ml-slot"></small>` : ""}<span class="ml-name"></span>${m && m.ingredients.length ? `<span class="ml-ing">${this.svg('<path d="M6 7h12l-1 13H7z"/><path d="M9 7a3 3 0 0 1 6 0"/>')}<span></span></span>` : ""}`;
        if (this.slots.length > 1) cell.querySelector(".ml-slot").textContent = this.SLOT_NAMES[slot];
        cell.querySelector(".ml-name").textContent = m ? m.name : "+ Add";
        const ing = cell.querySelector(".ml-ing span");
        if (ing) ing.textContent = `${m.ingredients.length} ingredient${m.ingredients.length === 1 ? "" : "s"}`;
        cell.onclick = () => this.editSlot(d, slot);
        col.appendChild(cell);
      }
      grid.appendChild(col);
    }
  },

  /* ---------------- popups ---------------- */
  openPopup(title, cls = "") {
    this.closePopup(true);
    const o = document.createElement("div");
    o.className = `os-pop-overlay ml-pop ${cls}`;
    o.innerHTML = `<div class="os-pop" role="dialog"><div class="os-pop-head"><span class="os-pop-title"></span><button class="os-pop-x" aria-label="Close">×</button></div>
      <div class="os-pop-body"></div><div class="os-pop-error" hidden></div><div class="os-pop-actions"></div></div>`;
    o.querySelector(".os-pop-title").textContent = title;
    o.querySelector(".os-pop-x").onclick = () => this.closePopup();
    let pressedOutside = false;
    o.addEventListener("pointerdown", (e) => { pressedOutside = e.target === o; });
    o.addEventListener("click", (e) => { if (e.target === o && pressedOutside) this.closePopup(); });
    document.body.appendChild(o);
    this.popup = o;
    const body = o.querySelector(".os-pop-body"), acts = o.querySelector(".os-pop-actions");
    return {
      body,
      field: (label, el) => { const w = document.createElement("div"); w.innerHTML = `<div class="os-pop-label"></div>`; w.firstChild.textContent = label; w.appendChild(el); body.appendChild(w); return w; },
      actions: (list) => { acts.replaceChildren(); list.forEach(([label, cls2, fn]) => { const b = document.createElement("button"); b.className = `os-pop-btn ${cls2}`; b.textContent = label; b.onclick = fn; acts.appendChild(b); }); }
    };
  },

  closePopup(force) {
    if (!this.popup || (this.popBusy && !force)) return;
    this.popup.remove();
    this.popup = null;
    this.popBusy = false;
    this.sendNotification("HIDE_KEYBOARD");
  },

  popupBusy(on, error) {
    this.popBusy = on;
    if (!this.popup) return;
    this.popup.querySelectorAll(".os-pop-actions button").forEach((b) => { b.disabled = on; });
    const e = this.popup.querySelector(".os-pop-error");
    if (error) { e.textContent = error; e.hidden = false; } else if (on) e.hidden = true;
  },

  allLists() { return [...this.lists.entries()].flatMap(([source, ls]) => ls.map((l) => ({ ...l, source }))); },
  targetList() {
    const all = this.allLists(), want = String(this.config.list || "").toLowerCase();
    return all.find((l) => String(l.title || l.id).toLowerCase() === want) || all[0] || null;
  },

  editSlot(d, slot) {
    const cur = d.meals[slot] || null;
    const when = this.dateOf(d.day).toLocaleDateString(this.locale(), { weekday: "long", month: "short", day: "numeric" });
    const pop = this.openPopup(`${this.SLOT_NAMES[slot]} · ${when}`);
    const st = { name: cur ? cur.name : "", mealId: cur ? cur.mealId : null, ingredients: cur ? [...cur.ingredients] : [], remember: false };
    const input = document.createElement("input");
    input.className = "os-pop-input";
    input.maxLength = 80;
    input.placeholder = "e.g. Tacos";
    input.value = st.name;
    pop.field("Meal", input);
    // saved meals: one tap; the list narrows as you type
    const saved = this.week ? this.week.saved : [];
    const chips = document.createElement("div");
    chips.className = "os-chips ml-saved-chips";
    const drawChips = () => {
      const t = input.value.trim().toLowerCase();
      chips.replaceChildren();
      saved.filter((m) => !t || m.name.toLowerCase().includes(t)).slice(0, 24).forEach((m) => {
        const b = document.createElement("button");
        b.className = "os-chip" + (st.mealId === m.id ? " on" : "");
        b.textContent = m.name;
        b.onclick = () => { input.value = m.name; st.mealId = m.id; st.ingredients = [...m.ingredients]; ingBox.value = st.ingredients.join("\n"); drawChips(); };
        chips.appendChild(b);
      });
      savedWrap.hidden = !chips.children.length;
    };
    const savedWrap = pop.field("Saved meals", chips);
    input.addEventListener("input", () => { st.mealId = null; drawChips(); });
    input.addEventListener("keydown", (e) => { if (e.key === "Enter") save(); });
    // remember it (with ingredients)
    const remember = document.createElement("button");
    remember.className = "os-chip ml-remember";
    const ingBox = document.createElement("textarea");
    ingBox.className = "os-pop-input ml-ing-box";
    ingBox.rows = 4;
    ingBox.placeholder = "Ingredients, one per line (optional)";
    ingBox.value = st.ingredients.join("\n");
    const ingWrap = pop.field("Ingredients", ingBox);
    const drawRemember = () => { remember.classList.toggle("on", st.remember); remember.textContent = st.remember ? "Saved meal ✓ (with these ingredients)" : "Save it as a saved meal"; ingWrap.hidden = !st.remember; };
    remember.onclick = () => { st.remember = !st.remember; drawRemember(); };
    pop.body.insertBefore(remember, ingWrap);
    drawRemember();
    drawChips();
    // a planned meal: move it to another day of the week (swaps with what's there)
    if (cur && this.week) {
      const days = document.createElement("div");
      days.className = "os-chips";
      for (const x of this.week.days) {
        if (x.day === d.day) continue;
        const b = document.createElement("button");
        b.className = "os-chip";
        b.textContent = this.dateOf(x.day).toLocaleDateString(this.locale(), { weekday: "short" }) + (x.meals[slot] ? " (swap)" : "");
        b.onclick = () => { this.popupBusy(true); this.sendSocketNotification("OS_ML_MOVE", { from: d.day, to: x.day, slot }); };
        days.appendChild(b);
      }
      pop.field("Move to", days);
    }
    const save = () => {
      const name = input.value.replace(/\s+/g, " ").trim();
      if (!name) { this.popupBusy(false, cur ? "Type a meal, or tap Clear" : "Type a meal or pick a saved one"); input.focus(); return; }
      this.popupBusy(true);
      this.sendSocketNotification("OS_ML_PLAN", { day: d.day, slot, name, mealId: st.mealId, remember: st.remember, ingredients: ingBox.value.split("\n") });
    };
    const acts = [];
    if (cur) acts.push(["Clear", "danger", () => { this.popupBusy(true); this.sendSocketNotification("OS_ML_PLAN", { day: d.day, slot, name: "" }); }]);
    const list = this.targetList();
    if (cur && cur.ingredients.length && list) acts.push([`Add to ${list.title || list.id}`, "", () => this.addIngredients(cur, list)]);
    acts.push(["Cancel", "", () => this.closePopup()], ["Save", "primary", save]);
    pop.actions(acts);
    if (!cur) setTimeout(() => input.focus(), 50);
  },

  addIngredients(meal, list) {
    this.popupBusy(true);
    this.sendNotification("OPENSKY_LIST_ADD_ITEMS", { source: list.source, listId: list.id, items: meal.ingredients, from: this.identifier });
  },

  savedMeals() {
    const pop = this.openPopup("Saved meals", "ml-saved-pop");
    const saved = this.week ? this.week.saved : [];
    if (!saved.length) {
      const p = document.createElement("p");
      p.className = "ml-none";
      p.textContent = "No saved meals yet. When you plan a meal, tap “Save it as a saved meal” to keep it (and its ingredients) for next time.";
      pop.body.appendChild(p);
    }
    for (const m of saved) {
      const r = document.createElement("button");
      r.className = "ml-saved-row";
      r.innerHTML = `<b></b><small></small>`;
      r.querySelector("b").textContent = m.name;
      r.querySelector("small").textContent = m.ingredients.length ? m.ingredients.join(", ") : "No ingredients";
      r.onclick = () => this.editSaved(m);
      pop.body.appendChild(r);
    }
    pop.actions([["Close", "primary", () => this.closePopup()]]);
  },

  editSaved(m) {
    const pop = this.openPopup(m.name, "ml-saved-pop");
    const input = document.createElement("input");
    input.className = "os-pop-input";
    input.maxLength = 80;
    input.value = m.name;
    pop.field("Name", input);
    const ing = document.createElement("textarea");
    ing.className = "os-pop-input ml-ing-box";
    ing.rows = 6;
    ing.placeholder = "Ingredients, one per line";
    ing.value = m.ingredients.join("\n");
    pop.field("Ingredients", ing);
    pop.actions([
      ["Delete", "danger", () => { this.popupBusy(true); this.sendSocketNotification("OS_ML_REMOVE_MEAL", { id: m.id }); }],
      ["Back", "", () => this.savedMeals()],
      ["Save", "primary", () => {
        const name = input.value.replace(/\s+/g, " ").trim();
        if (!name) { this.popupBusy(false, "Please give the meal a name"); return; }
        this.popupBusy(true);
        this.sendSocketNotification("OS_ML_SAVE_MEAL", { meal: { id: m.id, name, ingredients: ing.value.split("\n") } });
      }]
    ]);
  }
});
