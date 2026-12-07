// SF-Symbols-inspired unified SVG icon library (1.75px rounded strokes).
const PATHS = {
  heart: '<path d="M12 20.4s-7.2-4.6-9.2-8.7C1.4 8.8 2.9 5.3 6.2 4.6c2-.4 4 .5 5.1 2.1L12 7.7l.7-1c1.1-1.6 3.1-2.5 5.1-2.1 3.3.7 4.8 4.2 3.4 7.1-2 4.1-9.2 8.7-9.2 8.7z"/>',
  heartFill: '<path fill="currentColor" stroke="currentColor" d="M12 20.4s-7.2-4.6-9.2-8.7C1.4 8.8 2.9 5.3 6.2 4.6c2-.4 4 .5 5.1 2.1L12 7.7l.7-1c1.1-1.6 3.1-2.5 5.1-2.1 3.3.7 4.8 4.2 3.4 7.1-2 4.1-9.2 8.7-9.2 8.7z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2.8v2.1M12 19.1v2.1M4.9 4.9l1.5 1.5M17.6 17.6l1.5 1.5M2.8 12h2.1M19.1 12h2.1M4.9 19.1l1.5-1.5M17.6 6.4l1.5-1.5"/>',
  moon: '<path d="M20.2 14.8A8.5 8.5 0 0 1 9.2 3.8a8.5 8.5 0 1 0 11 11z"/>',
  sliders: '<path d="M4 7h6m4 0h6M4 17h10m4 0h2"/><circle cx="12" cy="7" r="2"/><circle cx="16" cy="17" r="2"/>',
  compare: '<rect x="3" y="4.5" width="18" height="15" rx="3"/><path d="M12 4.5v15M7.5 10.5L6 12l1.5 1.5M16.5 10.5L18 12l-1.5 1.5"/>',
  sparkles: '<path d="M12 3l1.7 4.6L18.3 9.3l-4.6 1.7L12 15.6l-1.7-4.6L5.7 9.3l4.6-1.7L12 3zM18.5 15.5l.8 2.1 2.1.8-2.1.8-.8 2.1-.8-2.1-2.1-.8 2.1-.8.8-2.1zM5.5 15l.6 1.6 1.6.6-1.6.6-.6 1.6-.6-1.6-1.6-.6 1.6-.6.6-1.6z"/>',
  search: '<circle cx="10.8" cy="10.8" r="6.3"/><path d="M15.6 15.6L20.2 20.2"/>',
  chevronRight: '<path d="M9.5 6.5L15 12l-5.5 5.5"/>',
  chevronLeft: '<path d="M14.5 6.5L9 12l5.5 5.5"/>',
  chevronDown: '<path d="M6.5 9.5L12 15l5.5-5.5"/>',
  arrowRight: '<path d="M5 12h14m-5.5-5.5L19 12l-5.5 5.5"/>',
  arrowDown: '<path d="M12 5v14m-5.5-5.5L12 19l5.5-5.5"/>',
  arrowUpRight: '<path d="M7 17L17 7M9 7h8v8"/>',
  plus: '<path d="M12 5.5v13M5.5 12h13"/>',
  minus: '<path d="M5.5 12h13"/>',
  close: '<path d="M6.5 6.5l11 11M17.5 6.5l-11 11"/>',
  check: '<path d="M5.5 12.5l4.2 4.2 8.8-9.2"/>',
  starFill: '<path fill="currentColor" stroke="currentColor" d="M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.2-4.1 5.8-.8L12 3.3z"/>',
  star: '<path d="M12 3.3l2.6 5.3 5.8.8-4.2 4.1 1 5.8-5.2-2.8-5.2 2.8 1-5.8-4.2-4.1 5.8-.8L12 3.3z"/>',
  expand: '<path d="M14.5 4.5h5v5M9.5 19.5h-5v-5M19.5 4.5l-6 6M4.5 19.5l6-6"/>',
  zoomIn: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l4.5 4.5M10.5 7.8v5.4M7.8 10.5h5.4"/>',
  zoomOut: '<circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l4.5 4.5M7.8 10.5h5.4"/>',
  grid: '<rect x="3.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="3.5" width="7" height="7" rx="1.5"/><rect x="3.5" y="13.5" width="7" height="7" rx="1.5"/><rect x="13.5" y="13.5" width="7" height="7" rx="1.5"/>',
  list: '<path d="M9 6h11.5M9 12h11.5M9 18h11.5"/><circle cx="4.5" cy="6" r="1" fill="currentColor"/><circle cx="4.5" cy="12" r="1" fill="currentColor"/><circle cx="4.5" cy="18" r="1" fill="currentColor"/>',
  user: '<circle cx="12" cy="8.2" r="3.6"/><path d="M4.8 19.6c1.1-3.3 4-4.9 7.2-4.9s6.1 1.6 7.2 4.9"/>',
  mapPin: '<path d="M12 20.8s6.5-5.6 6.5-10.6a6.5 6.5 0 1 0-13 0c0 5 6.5 10.6 6.5 10.6z"/><circle cx="12" cy="10.2" r="2.2"/>',
  flame: '<path d="M12.4 3.2c.4 2.7-1.7 4.4-2.8 6-.9 1.3-1.2 2.9-.7 4.4-1.2-.5-2-1.8-2.1-3.2-1.5 1.3-2.3 3.3-2.1 5.4.4 3.1 3.2 5.4 7.3 5.4 4.2 0 7.2-2.7 7.2-6.8 0-4.4-3-8.1-6.8-11.2z"/>',
  compass: '<circle cx="12" cy="12" r="8.5"/><polygon points="15.4 8.6 13.7 13.7 8.6 15.4 10.3 10.3 15.4 8.6"/>',
  eye: '<path d="M2.5 12s3.5-6 9.5-6 9.5 6 9.5 6-3.5 6-9.5 6-9.5-6-9.5-6z"/><circle cx="12" cy="12" r="2.6"/>',
  eyeOff: '<path d="M3.5 3.5l17 17M9.9 5.3A9.8 9.8 0 0 1 12 5c6 0 9.5 7 9.5 7a16.8 16.8 0 0 1-3.1 4.1M6.4 7.5A16.5 16.5 0 0 0 2.5 12s3.5 7 9.5 7c1.6 0 3.1-.4 4.4-1"/>',
  shieldCheck: '<path d="M12 3.2l7 2.8v5.5c0 4.6-2.9 8.2-7 9.5-4.1-1.3-7-4.9-7-9.5V6l7-2.8z"/><path d="M9 12.2l2.1 2.1 4-4.2"/>',
  book: '<path d="M4.5 5.5A2.5 2.5 0 0 1 7 3h12.5v16.5H7a2.5 2.5 0 0 0-2.5 2.5V5.5z"/><path d="M4.5 19.5A2.5 2.5 0 0 1 7 17h12.5"/>',
  share: '<path d="M7 8.5H5.5a1.8 1.8 0 0 0-1.8 1.8v8.5a1.8 1.8 0 0 0 1.8 1.8h13a1.8 1.8 0 0 0 1.8-1.8v-8.5a1.8 1.8 0 0 0-1.8-1.8H17M12 3v12M8.8 6.2 12 3l3.2 3.2"/>',
};

export function icon(name, { size = 18, className = "", strokeWidth = 1.75 } = {}) {
  const path = PATHS[name];
  if (!path) return "";
  const cls = className ? ` class="hig-icon ${className}"` : ' class="hig-icon"';
  return `<svg${cls} aria-hidden="true" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${path}</svg>`;
}
