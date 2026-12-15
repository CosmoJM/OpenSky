/* The chore pictures (24×24, 2 px round strokes, Lucide-style). Shared by the Chores page (window.OpenSkyChoreIcons),
 * lib/chores.js (the names it accepts) and the phone setup page (sent with the chores). */
(function (root, icons) {
  if (typeof module === "object" && module.exports) module.exports = icons;
  else root.OpenSkyChoreIcons = icons;
})(typeof window !== "undefined" ? window : this, {
    star: '<path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1.1 6.2L12 17.3l-5.6 2.9 1.1-6.2L3 9.6l6.2-.9z"/>',
    bed: '<path d="M3 6v13M21 19v-6a3 3 0 0 0-3-3h-8v6M3 16h18"/><circle cx="6.8" cy="12" r="1.8"/>',
    teeth: '<path d="M7.5 3C5 3 3.5 5 3.5 7.5c0 3 1.5 4.5 2 7.5.4 3 1 6 2.5 6s1.8-3 2.5-5c.4-1 1.6-1 2 0 .7 2 1 5 2.5 5s2.1-3 2.5-6c.5-3 2-4.5 2-7.5C20.5 5 19 3 16.5 3c-2 0-2.6 1-4.5 1S9.5 3 7.5 3z"/>',
    dishes: '<circle cx="12" cy="12" r="8.5"/><circle cx="12" cy="12" r="4.5"/>',
    trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/>',
    laundry: '<path d="M8 3 3 6l2 4 2-1v12h10V9l2 1 2-4-5-3a4 4 0 0 1-8 0z"/>',
    pet: '<circle cx="6" cy="10" r="1.8"/><circle cx="9.5" cy="5.8" r="1.8"/><circle cx="14.5" cy="5.8" r="1.8"/><circle cx="18" cy="10" r="1.8"/><path d="M8 17c0-2.5 1.8-5 4-5s4 2.5 4 5c0 2.2-2 3-4 3s-4-.8-4-3z"/>',
    plant: '<path d="M12 21v-9M12 12c0-4 3-7 7-7 0 4-3 7-7 7zM12 15c0-3-2.5-5.5-6-5.5 0 3.5 2.5 5.5 6 5.5zM7 21h10"/>',
    book: '<path d="M4 4.5A1.5 1.5 0 0 1 5.5 3H20v15H5.5A1.5 1.5 0 0 0 4 19.5z"/><path d="M4 19.5A1.5 1.5 0 0 0 5.5 21H20v-3"/>',
    backpack: '<rect x="5" y="6" width="14" height="15" rx="4"/><path d="M9 6V4.5A1.5 1.5 0 0 1 10.5 3h3A1.5 1.5 0 0 1 15 4.5V6M5 13h14M10 13v2"/>',
    broom: '<path d="M20 3 12 11M9.5 10.5l4 4M5.5 12.5c2.2-2 4-2 4-2l4 4s0 1.8-2 4c-2.3 2.5-7.5 2.5-7.5 2.5s0-5.2 1.5-8.5z"/>',
    toys: '<rect x="3" y="12.5" width="8" height="8" rx="1.5"/><rect x="13" y="12.5" width="8" height="8" rx="1.5"/><rect x="8" y="3.5" width="8" height="8" rx="1.5"/>',
    shower: '<path d="M12 3s6 6.5 6 11a6 6 0 0 1-12 0c0-4.5 6-11 6-11z"/>',
    table: '<path d="M5 3v7a2 2 0 0 0 2 2h1v9M10 3v7M7.5 3v6"/><path d="M18 21V3c-2.2 0-4 2.2-4 6v4h4"/>',
    car: '<path d="M5 17h14M5 17v2.5M19 17v2.5M3.5 12l2-5.5A2 2 0 0 1 7.4 5h9.2a2 2 0 0 1 1.9 1.5l2 5.5"/><rect x="3" y="11.5" width="18" height="6" rx="2"/><path d="M7 14.5h.01M17 14.5h.01"/>',
    music: '<path d="M9 18V5l11-2v13"/><circle cx="6.5" cy="18" r="2.5"/><circle cx="17.5" cy="16" r="2.5"/>',
    homework: '<path d="M16 3.5l4.5 4.5L8 20.5H3.5V16z"/><path d="M13.5 6l4.5 4.5"/>',
    food: '<path d="M12 7.5c-1.5-1-4-1.5-5.5 0C4 9.5 4.5 14 6.5 17.5 8 20 10 21 12 20c2 1 4 0 5.5-2.5C19.5 14 20 9.5 17.5 7.5c-1.5-1.5-4-1-5.5 0z"/><path d="M12 7.5c0-2 1-3.5 3-4.5"/>'
});
