/* OpenSky touch pickers (loaded by modules via getScripts: "modules/opensky-lib/client/picker.js"; styles in picker.css).
 * Replaces the browser's own dropdowns and date/time pickers on the screen. Those open in a separate native popup
 * that a finger can't drag to scroll on a touchscreen (a user had to plug in a keyboard to reach the lower choices).
 * These open inside the page instead: a list that scrolls with a finger, and tap-only grids for times and dates.
 *
 *   OpenSkyPicker.enhance(root, { firstDayOfWeek })  — every <select>, <input type=time|date> inside root
 *   OpenSkyPicker.closeAll()                         — e.g. when the auto-return resets the screen
 *
 * The original element stays in the page, hidden, as the value holder: code that reads .value or listens for
 * "change" keeps working, and setting .value from code updates the button's text.
 */
(function () {
  if (window.OpenSkyPicker) return;

  const SVG = {
    chevron: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m6 9 6 6 6-6"/></svg>',
    check: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
    prev: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    next: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
    clock: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>',
    cal: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="5" width="18" height="16" rx="3"/><path d="M3 10h18M8 3v4M16 3v4"/></svg>'
  };
  const pad = (n) => String(n).padStart(2, "0");
  const locale = () => (typeof config !== "undefined" && config.locale) || "en-US";
  const hour12 = () => !(typeof config !== "undefined" && config.timeFormat === 24);
  const el = (tag, cls, html) => { const e = document.createElement(tag); if (cls) e.className = cls; if (html != null) e.innerHTML = html; return e; };
  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);

  // "HH:MM" ↔ text; "YYYY-MM-DD" ↔ Date (local)
  const timeText = (v) => { const m = /^(\d\d):(\d\d)/.exec(v || ""); return m ? new Date(2000, 0, 1, +m[1], +m[2]).toLocaleTimeString(locale(), { hour: "numeric", minute: "2-digit", hour12: hour12() }) : "Pick a time"; };
  const parseDate = (v) => { const m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(v || ""); return m ? new Date(+m[1], +m[2] - 1, +m[3]) : null; };
  const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const dateText = (v) => { const d = parseDate(v); return d ? d.toLocaleDateString(locale(), { weekday: "short", month: "short", day: "numeric", year: "numeric" }) : "Pick a date"; };

  /* ---------- the popup (one at a time) ---------- */
  let current = null;
  function closeAll() {
    if (!current) return;
    clearInterval(current.watch);
    current.overlay.remove();
    const back = current.field;
    current = null;
    if (back && back.isConnected) back.focus({ preventScroll: true });
  }
  function popup(field, title, kind) {
    closeAll();
    const overlay = el("div", `osp-overlay osp-kind-${kind}`);
    const sheet = el("div", "osp-sheet");
    sheet.setAttribute("role", "dialog");
    sheet.setAttribute("aria-label", title);
    sheet.appendChild(el("div", "osp-title", esc(title)));
    overlay.appendChild(sheet);
    // a tap on the dark background closes it, only when the press started there too (a drag out of the list doesn't)
    let pressedOutside = false;
    overlay.addEventListener("pointerdown", (e) => { pressedOutside = e.target === overlay; });
    overlay.addEventListener("click", (e) => { if (e.target === overlay && pressedOutside) closeAll(); });
    document.body.appendChild(overlay);
    // its field went away (the editor or Settings closed, the auto-return) → close too
    const watch = setInterval(() => { if (!field.isConnected || !field.getClientRects().length) closeAll(); }, 300);
    current = { overlay, field, watch };
    return sheet;
  }

  // the hidden original keeps the value; setting it from code updates the button
  function mirror(orig, refresh) {
    const d = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(orig), "value");
    Object.defineProperty(orig, "value", { configurable: true, get() { return d.get.call(orig); }, set(v) { d.set.call(orig, v); refresh(); } });
    orig.addEventListener("change", refresh);
  }
  function commit(orig, value) {
    if (orig.value === value) return;
    orig.value = value;
    orig.dispatchEvent(new Event("input", { bubbles: true }));
    orig.dispatchEvent(new Event("change", { bubbles: true }));
  }
  // the label people see next to it: <label for=id>, else the row's label text
  function titleFor(orig, fallback) {
    if (orig.dataset.ospTitle) return orig.dataset.ospTitle;
    const lab = orig.id && document.querySelector(`label[for="${orig.id}"]`);
    const prev = orig.previousElementSibling;
    const txt = (lab && lab.textContent) || (prev && /label/.test(prev.className) && prev.textContent) || fallback;
    return String(txt).replace(/\s*\*\s*$/, "").trim();
  }
  function makeField(orig, icon) {
    const btn = el("button", `${orig.className} osp-field`, `<span class="osp-ic">${icon || ""}</span><span class="osp-text"></span><span class="osp-chev">${SVG.chevron}</span>`);
    btn.type = "button";
    btn.setAttribute("aria-haspopup", "dialog");
    if (!icon) btn.querySelector(".osp-ic").remove();
    orig.style.display = "none";
    orig.after(btn);
    if (orig.id) { const lab = document.querySelector(`label[for="${orig.id}"]`); if (lab) lab.addEventListener("click", (e) => { e.preventDefault(); btn.click(); }); }
    return btn;
  }

  /* ---------- a list of choices ---------- */
  function enhanceSelect(sel) {
    const btn = makeField(sel);
    const refresh = () => { const o = sel.options[sel.selectedIndex]; btn.querySelector(".osp-text").textContent = o ? o.textContent : ""; btn.disabled = sel.disabled; };
    mirror(sel, refresh);
    refresh();
    btn.addEventListener("click", () => {
      const sheet = popup(btn, titleFor(sel, "Choose"), "list");
      const list = el("div", "osp-list");
      list.setAttribute("role", "listbox");
      [...sel.options].forEach((o) => {
        const row = el("button", `osp-option${o.selected ? " on" : ""}`, `<span>${esc(o.textContent)}</span>${o.selected ? SVG.check : ""}`);
        row.type = "button";
        row.disabled = o.disabled;
        row.setAttribute("role", "option");
        row.setAttribute("aria-selected", String(o.selected));
        row.dataset.value = o.value;
        row.addEventListener("click", () => { closeAll(); commit(sel, o.value); });
        list.appendChild(row);
      });
      sheet.appendChild(list);
      const on = list.querySelector(".on");
      if (on) on.scrollIntoView({ block: "center" });
    });
  }

  /* ---------- a time: taps only ---------- */
  function enhanceTime(input) {
    input.type = "hidden";   // keeps the "HH:MM" value
    const btn = makeField(input, SVG.clock);
    const refresh = () => { btn.querySelector(".osp-text").textContent = timeText(input.value); };
    mirror(input, refresh);
    refresh();
    btn.addEventListener("click", () => {
      const m0 = /^(\d\d):(\d\d)/.exec(input.value) || [null, "09", "00"];
      let h = +m0[1], m = +m0[2];
      const twelve = hour12();
      const sheet = popup(btn, titleFor(input, "Time"), "time");
      const show = el("div", "osp-preview");
      const hours = el("div", `osp-grid ${twelve ? "osp-h12" : "osp-h24"}`);
      const mins = el("div", "osp-grid osp-mins");
      const ampm = el("div", "osp-seg");
      const cell = (box, label, on, fn, data) => { const b = el("button", `osp-cell${on ? " on" : ""}`, esc(label)); b.type = "button"; b.dataset.v = data; b.onclick = fn; box.appendChild(b); };
      const draw = () => {
        show.textContent = timeText(`${pad(h)}:${pad(m)}`);
        hours.innerHTML = ""; mins.innerHTML = ""; ampm.innerHTML = "";
        if (twelve) {
          for (const x of [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]) cell(hours, String(x), h % 12 === x % 12, () => { h = (x % 12) + (h >= 12 ? 12 : 0); draw(); }, x);
          for (const [label, pm] of [["AM", false], ["PM", true]]) cell(ampm, label, (h >= 12) === pm, () => { h = (h % 12) + (pm ? 12 : 0); draw(); }, label);
        } else {
          for (let x = 0; x < 24; x++) cell(hours, pad(x), h === x, () => { h = x; draw(); }, x);
        }
        const steps = [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55];
        if (!steps.includes(m)) steps.push(m), steps.sort((a, b) => a - b);   // keep an odd saved minute (e.g. :07)
        for (const x of steps) cell(mins, `:${pad(x)}`, m === x, () => { m = x; draw(); }, x);
      };
      draw();
      const col = (label, box) => { const w = el("div", "osp-col"); w.appendChild(el("div", "osp-sub", label)); w.appendChild(box); return w; };
      sheet.appendChild(show);
      const body = el("div", "osp-time-body");
      body.appendChild(col("Hour", hours));
      if (twelve) body.firstChild.appendChild(ampm);
      body.appendChild(col("Minutes", mins));
      sheet.appendChild(body);
      sheet.appendChild(actions(() => commit(input, `${pad(h)}:${pad(m)}`)));
    });
  }

  /* ---------- a date: a month to tap on ---------- */
  function enhanceDate(input, opts) {
    input.type = "hidden";   // keeps the "YYYY-MM-DD" value
    const btn = makeField(input, SVG.cal);
    const refresh = () => { btn.querySelector(".osp-text").textContent = dateText(input.value); };
    mirror(input, refresh);
    refresh();
    btn.addEventListener("click", () => {
      const chosen = parseDate(input.value);
      const shown = chosen ? new Date(chosen.getFullYear(), chosen.getMonth(), 1) : new Date(new Date().getFullYear(), new Date().getMonth(), 1);
      const first = opts.firstDayOfWeek === 1 ? 1 : 0;
      const sheet = popup(btn, titleFor(input, "Date"), "date");
      const head = el("div", "osp-month-head");
      const prev = el("button", "osp-nav osp-prev", SVG.prev); prev.type = "button"; prev.setAttribute("aria-label", "Previous month");
      const next = el("button", "osp-nav osp-next", SVG.next); next.type = "button"; next.setAttribute("aria-label", "Next month");
      const name = el("div", "osp-month");
      head.append(prev, name, next);
      const grid = el("div", "osp-days");
      const today = ymd(new Date());
      const draw = () => {
        name.textContent = shown.toLocaleDateString(locale(), { month: "long", year: "numeric" });
        grid.innerHTML = "";
        for (let i = 0; i < 7; i++) grid.appendChild(el("div", "osp-dow", esc(new Date(2024, 0, 7 + ((i + first) % 7)).toLocaleDateString(locale(), { weekday: "narrow" }))));
        const lead = (shown.getDay() - first + 7) % 7;
        for (let i = 0; i < lead; i++) grid.appendChild(el("div", "osp-blank"));
        const days = new Date(shown.getFullYear(), shown.getMonth() + 1, 0).getDate();
        for (let d = 1; d <= days; d++) {
          const v = ymd(new Date(shown.getFullYear(), shown.getMonth(), d));
          const b = el("button", `osp-day${v === input.value ? " on" : ""}${v === today ? " today" : ""}`, String(d));
          b.type = "button";
          b.dataset.v = v;
          b.onclick = () => { closeAll(); commit(input, v); };
          grid.appendChild(b);
        }
      };
      prev.onclick = () => { shown.setMonth(shown.getMonth() - 1); draw(); };
      next.onclick = () => { shown.setMonth(shown.getMonth() + 1); draw(); };
      draw();
      sheet.append(head, grid);
      const foot = el("div", "osp-actions");
      const tBtn = el("button", "osp-btn", "Today"); tBtn.type = "button";
      tBtn.onclick = () => { closeAll(); commit(input, today); };
      const cancel = el("button", "osp-btn", "Cancel"); cancel.type = "button"; cancel.onclick = closeAll;
      foot.append(cancel, tBtn);
      sheet.appendChild(foot);
    });
  }

  function actions(onDone) {
    const foot = el("div", "osp-actions");
    const cancel = el("button", "osp-btn", "Cancel"); cancel.type = "button"; cancel.onclick = closeAll;
    const done = el("button", "osp-btn osp-primary", "Done"); done.type = "button";
    done.onclick = () => { closeAll(); onDone(); };
    foot.append(cancel, done);
    return foot;
  }

  window.OpenSkyPicker = {
    closeAll,
    isOpen: () => !!current,
    enhance(root, opts = {}) {
      if (!root) return;
      root.querySelectorAll("select, input[type=time], input[type=date]").forEach((e) => {
        if (e.dataset.ospDone) return;
        e.dataset.ospDone = "1";
        if (e.tagName === "SELECT") enhanceSelect(e);
        else if (e.type === "time") enhanceTime(e);
        else enhanceDate(e, opts);
      });
    }
  };
})();
