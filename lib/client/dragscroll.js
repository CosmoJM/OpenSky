/* OpenSky drag to scroll (loaded by MMM-OpenSky-Sidebar, started once for the whole screen).
 * Some touchscreens tell the computer they are a mouse: a finger press is a mouse press, a swipe is a mouse drag.
 * A browser scrolls for a finger, but a mouse drag only selects text — so on those screens nothing scrolls by touch
 * (Settings, Lists, the agenda, Food…), while sliders still work. This makes a mouse drag scroll whatever scrolls
 * under it, with the same coasting a finger gets, and the press doesn't count as a tap.
 *
 * Only drags that arrive as a mouse are handled (PointerEvent.pointerType "mouse"). A real touchscreen sends "touch",
 * which the browser scrolls itself, exactly as before. Left alone: sliders, text boxes, dropdowns, the on-screen
 * keyboard, web pages, and anything marked data-no-drag-scroll.
 *
 *   OpenSkyDragScroll.start()   — on (opensky.json screen.dragToScroll: false leaves it off)
 */
(function () {
  if (window.OpenSkyDragScroll) return;
  const START = 10;                 // px of movement before a press becomes a drag (less = still a tap)
  const SKIP = 'input:not([type=button]):not([type=submit]):not([type=checkbox]):not([type=radio]), textarea, select, [contenteditable=""], [contenteditable="true"], webview, iframe, .okb, [data-no-drag-scroll]';

  const scrolls = (el, axis) => {
    const cs = getComputedStyle(el), o = axis === "y" ? cs.overflowY : cs.overflowX;
    if (o !== "auto" && o !== "scroll") return false;
    return axis === "y" ? el.scrollHeight > el.clientHeight + 1 : el.scrollWidth > el.clientWidth + 1;
  };
  // the nearest box under the press that can scroll (either way)
  const scroller = (t) => {
    for (let el = t; el && el !== document.body && el !== document.documentElement; el = el.parentElement) {
      const y = scrolls(el, "y"), x = scrolls(el, "x");
      if (y || x) return { el, y, x };
    }
    return null;
  };

  let press = null, coast = 0, started = false;

  function stopCoast() { if (coast) cancelAnimationFrame(coast); coast = 0; }

  function onDown(e) {
    stopCoast();
    if (e.pointerType !== "mouse" || e.button !== 0 || !e.isPrimary) return;
    const t = e.target instanceof Element ? e.target : null;
    if (!t || t.closest(SKIP)) return;
    const s = scroller(t);
    if (!s) return;
    press = { ...s, x0: e.clientX, y0: e.clientY, top: s.el.scrollTop, left: s.el.scrollLeft, dragging: false, trail: [{ t: performance.now(), x: e.clientX, y: e.clientY }] };
  }

  function onMove(e) {
    if (!press || e.pointerType !== "mouse") return;
    if (!(e.buttons & 1)) { press = null; return; }   // the button came up somewhere we didn't hear
    const dx = e.clientX - press.x0, dy = e.clientY - press.y0;
    if (!press.dragging) {
      if (Math.abs(press.y ? dy : 0) < START && Math.abs(press.x ? dx : 0) < START) return;
      press.dragging = true;
      document.body.classList.add("os-drag-scrolling");   // no text selection, no hover effects while dragging
      const sel = window.getSelection && window.getSelection(); if (sel) sel.removeAllRanges();
    }
    const z = parseFloat(document.body.style.zoom) || 1;   // the screen's scale (MMM-OpenSky-Sidebar applyScale)
    if (press.y) press.el.scrollTop = press.top - dy / z;
    if (press.x) press.el.scrollLeft = press.left - dx / z;
    const now = performance.now();
    press.trail.push({ t: now, x: e.clientX, y: e.clientY });
    while (press.trail.length > 2 && now - press.trail[0].t > 100) press.trail.shift();
    e.preventDefault();
  }

  function onUp(e) {
    if (!press || e.pointerType !== "mouse") return;
    const p = press; press = null;
    if (!p.dragging) return;   // a tap: nothing to do
    document.body.classList.remove("os-drag-scrolling");
    // the click this release makes is not a tap on whatever is under it
    const eat = (c) => { c.stopPropagation(); c.preventDefault(); };
    window.addEventListener("click", eat, { capture: true, once: true });
    setTimeout(() => window.removeEventListener("click", eat, true), 0);
    // coast on, like a finger fling, slowing down
    const a = p.trail[0], b = p.trail[p.trail.length - 1], dt = Math.max(1, b.t - a.t);
    if (performance.now() - b.t > 80) return;   // held still before letting go: no coasting
    const z = parseFloat(document.body.style.zoom) || 1;
    let vy = p.y ? -(b.y - a.y) / dt / z : 0, vx = p.x ? -(b.x - a.x) / dt / z : 0;   // px per ms
    let last = performance.now();
    const step = (now) => {
      const ms = Math.min(50, now - last); last = now;
      p.el.scrollTop += vy * ms; p.el.scrollLeft += vx * ms;
      const k = Math.pow(0.996, ms); vy *= k; vx *= k;
      coast = Math.abs(vy) + Math.abs(vx) > 0.02 ? requestAnimationFrame(step) : 0;
    };
    if (Math.abs(vy) + Math.abs(vx) > 0.1) coast = requestAnimationFrame(step);
  }

  function start() {
    if (started) return;
    started = true;
    document.addEventListener("pointerdown", onDown, { capture: true, passive: true });
    window.addEventListener("pointermove", onMove, { capture: true, passive: false });
    window.addEventListener("pointerup", onUp, true);
    window.addEventListener("pointercancel", () => { press = null; document.body.classList.remove("os-drag-scrolling"); }, true);
    window.addEventListener("wheel", stopCoast, { capture: true, passive: true });
    const st = document.createElement("style");
    st.textContent = "body.os-drag-scrolling, body.os-drag-scrolling * { user-select: none !important; cursor: grabbing !important; }";
    document.head.appendChild(st);
  }

  window.OpenSkyDragScroll = { start, get on() { return started; } };
})();
