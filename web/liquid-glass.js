// Progressive adapter wrapping https://glass.goose.cc.cd/liquid-glass.js
// exclusively for switching UI controls (tabs, segmented filters, view switches, toggles).

const GLASS_ICONS = {
  map: "M20.5 3l-.16.03L15 5.1 9 3 3.36 4.9c-.21.07-.36.25-.36.48V20.5c0 .28.22.5.5.5l.16-.03L9 18.9l6 2.1 5.64-1.9c.21-.07.36-.25.36-.48V3.5c0-.28-.22-.5-.5-.5zM15 19l-6-2.11V5l6 2.11V19z",
  atlas: "M4 6H2v14c0 1.1.9 2 2 2h14v-2H4V6zm16-4H8c-1.1 0-2 .9-2 2v12c0 1.1.9 2 2 2h12c1.1 0 2-.9 2-2V4c0-1.1-.9-2-2-2zm-1 9H9V9h10v2zm-4 4H9v-2h6v2zm4-8H9V5h10v2z",
  kitchen: "M13.5.67s.74 2.65.74 4.8c0 2.06-1.35 3.73-3.41 3.73-2.07 0-3.63-1.67-3.63-3.73l.03-.36C5.21 7.51 4 10.62 4 14c0 4.42 3.58 8 8 8s8-3.58 8-8C20 8.61 17.41 3.8 13.5.67zM11.71 19c-1.78 0-3.22-1.4-3.22-3.14 0-1.62 1.05-2.76 2.81-3.12 1.77-.36 3.6-1.21 4.62-2.58.39 1.29.59 2.65.59 4.04 0 2.65-2.15 4.8-4.8 4.8z",
  all: "M4 8h4V4H4v4zm6 12h4v-4h-4v4zm-6 0h4v-4H4v4zm0-6h4v-4H4v4zm6 0h4v-4h-4v4zm6-10v4h4V4h-4zm-6 4h4V4h-4v4zm6 6h4v-4h-4v4zm0 6h4v-4h-4v4z",
  national: "M23 12l-2.44-2.79.34-3.69-3.61-.82-1.89-3.2L12 2.96 8.6 1.5 6.71 4.69 3.1 5.5l.34 3.7L1 12l2.44 2.79-.34 3.7 3.61.82L8.6 22.5l3.4-1.47 3.4 1.46 1.89-3.19 3.61-.82-.34-3.69L23 12zm-12.91 4.72l-3.8-3.81 1.48-1.48 2.32 2.33 5.85-5.87 1.48 1.48-7.33 7.35z",
  provincial: "M17 3H7c-1.1 0-1.99.9-1.99 2L5 21l7-3 7 3V5c0-1.1-.9-2-2-2z",
  playable: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z",
  grid: "M3 3v8h8V3H3zm6 6H5V5h4v4zm-6 4v8h8v-8H3zm6 6H5v-4h4v4zm4-16v8h8V3h-8zm6 6h-4V5h4v4zm-6 4v8h8v-8h-8zm6 6h-4v-4h4v4z",
  list: "M3 13h2v-2H3v2zm0 4h2v-2H3v2zm0-8h2V7H3v2zm4 4h14v-2H7v2zm0 4h14v-2H7v2zM7 7v2h14V7H7z",
  favorites: "M12 21.35l-1.45-1.32C5.4 15.36 2 12.28 2 8.5 2 5.42 4.42 3 7.5 3c1.74 0 3.41.81 4.5 2.09C13.09 3.81 14.76 3 16.5 3 19.58 3 22 5.42 22 8.5c0 3.78-3.4 6.86-8.55 11.54L12 21.35z",
  reviews: "M12 17.27L18.18 21l-1.64-7.03L22 9.24l-7.19-.61L12 2 9.19 8.63 2 9.24l5.46 4.73L5.82 21z",
  history: "M13 3a9 9 0 0 0-9 9H1l3.89 3.89.07.14L9 12H6c0-3.87 3.13-7 7-7s7 3.13 7 7-3.13 7-7 7c-1.93 0-3.68-.79-4.94-2.06l-1.42 1.42A8.954 8.954 0 0 0 13 21a9 9 0 0 0 0-18zm-1 5v5l4.28 2.54.72-1.21-3.5-2.08V8H12z",
  system: "M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm0 18V4c4.41 0 8 3.59 8 8s-3.59 8-8 8z",
  light: "M6.76 4.84l-1.8-1.79-1.41 1.41 1.79 1.79 1.42-1.41zM4 10.5H1v2h3v-2zm9-9.95h-2V3.5h2V.55zm7.45 3.91l-1.41-1.41-1.79 1.79 1.41 1.41 1.79-1.79zm-3.21 13.7l1.79 1.8 1.41-1.41-1.8-1.79-1.4 1.4zM20 10.5v2h3v-2h-3zm-8-5c-3.31 0-6 2.69-6 6s2.69 6 6 6 6-2.69 6-6-2.69-6-6-6zm-1 16.95h2V19.5h-2v2.95zm-7.45-3.91l1.41 1.41 1.79-1.8-1.41-1.41-1.79 1.8z",
  dark: "M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.389 5.389 0 0 1-4.4 2.26 5.403 5.403 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z",
  font: "M9 4v3h5v12h3V7h5V4H9zm-6 8h3v7h3v-7h3V9H3v3z",
};

const wallpaperCache = new Map();
const routeCleanups = new Set();
const reducedTransparency = matchMedia("(prefers-reduced-transparency: reduce)");
const highContrast = matchMedia("(prefers-contrast: more)");
let cdnPromise = null;

function isAllowed() {
  return !reducedTransparency.matches && !highContrast.matches;
}

function waitForLiquidGlass() {
  if (!isAllowed()) return Promise.resolve(false);
  if (customElements.get("liquid-glass")) return Promise.resolve(true);
  if (!cdnPromise) {
    cdnPromise = new Promise(resolve => {
      let settled = false;
      const done = ok => {
        if (settled) return;
        settled = true;
        resolve(ok);
      };
      customElements.whenDefined("liquid-glass").then(() => done(true));
      const cdnScript = document.querySelector('script[src*="glass.goose.cc.cd"]');
      cdnScript?.addEventListener("error", () => {
        console.warn("GooseHyperGlassCDN blocked or unreachable; falling back to native controls.");
        done(false);
      }, { once: true });
      setTimeout(() => {
        if (!customElements.get("liquid-glass")) done(false);
      }, 6500);
    });
  }
  return cdnPromise;
}

function getWallpaperDataUrl(dark, surface = "page") {
  const key = `${dark ? "d" : "l"}-${surface}`;
  if (wallpaperCache.has(key)) return wallpaperCache.get(key);
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext("2d");
  if (!ctx) return "gradient";

  // Smooth multi-stop silk gradient filling the entire trimmed capsule so WebGL refraction bends rich crystal color without seams.
  const linear = ctx.createLinearGradient(0, 0, canvas.width, canvas.height);
  if (dark) {
    linear.addColorStop(0, "#241d22");
    linear.addColorStop(0.35, "#1f222e");
    linear.addColorStop(0.68, "#1b2634");
    linear.addColorStop(1, "#221e28");
  } else {
    linear.addColorStop(0, "#f6e7e3");
    linear.addColorStop(0.36, "#f7f3eb");
    linear.addColorStop(0.7, "#e8f0f9");
    linear.addColorStop(1, "#ececf3");
  }
  ctx.fillStyle = linear;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const highlight = ctx.createRadialGradient(canvas.width * 0.3, canvas.height * 0.25, 10, canvas.width * 0.3, canvas.height * 0.25, 220);
  highlight.addColorStop(0, dark ? "rgba(255, 138, 120, 0.28)" : "rgba(224, 114, 92, 0.16)");
  highlight.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = highlight;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const cool = ctx.createRadialGradient(canvas.width * 0.78, canvas.height * 0.72, 10, canvas.width * 0.78, canvas.height * 0.72, 220);
  cool.addColorStop(0, dark ? "rgba(92, 174, 255, 0.28)" : "rgba(76, 154, 224, 0.16)");
  cool.addColorStop(1, "rgba(0,0,0,0)");
  ctx.fillStyle = cool;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  const url = canvas.toDataURL("image/png");
  wallpaperCache.set(key, url);
  return url;
}

function isDarkMode() {
  return document.documentElement.dataset.theme === "dark";
}

function applyThemeAttrs(el, surface) {
  const dark = isDarkMode();
  if (dark) el.setAttribute("dark", "");
  else el.removeAttribute("dark");
  el.setAttribute("wallpaper", getWallpaperDataUrl(dark, surface));
}

function normalizeTab(tab) {
  return {
    icon: GLASS_ICONS[tab.icon] ?? tab.icon ?? GLASS_ICONS.all,
    label: String(tab.label ?? ""),
    viewport: tab.viewport ?? 24,
  };
}

function clampIndex(index, count) {
  if (!count) return 0;
  return Math.max(0, Math.min(count - 1, Number(index) || 0));
}

export function mountLiquidTabs(container, options) {
  const state = {
    tabs: [...(options.tabs ?? [])],
    activeIndex: clampIndex(options.activeIndex ?? 0, (options.tabs ?? []).length),
    outsideRoute: Boolean(options.outsideRoute),
    surface: options.surface ?? "page",
    ariaLabel: options.ariaLabel ?? "切换标签",
    scope: options.scope ?? "route",
    onChange: options.onChange,
    destroyed: false,
    suppress: false,
    shell: null,
    el: null,
  };

  let handle = {
    setIndex(idx, isOutside = false) {
      state.outsideRoute = Boolean(isOutside);
      const next = clampIndex(idx, state.tabs.length);
      state.activeIndex = next;
      if (state.el && state.el.isConnected && typeof state.el.setState === "function") {
        state.suppress = true;
        try { state.el.setState({ selectedTab: next }); } finally { state.suppress = false; }
      }
    },
    setTabs(nextTabs, nextIdx = state.activeIndex) {
      state.tabs = [...nextTabs];
      state.activeIndex = clampIndex(nextIdx, state.tabs.length);
      if (state.el && state.el.isConnected && typeof state.el.setTabs === "function") {
        state.suppress = true;
        try {
          state.el.setTabs([state.tabs.map(normalizeTab)]);
          state.el.setState({ selectedTab: state.activeIndex });
        } finally {
          state.suppress = false;
        }
      }
    },
    destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      routeCleanups.delete(handle.destroy);
      window.removeEventListener("xunwei-theme-change", onThemeChange);
      if (state.shell) {
        state.shell.remove();
        state.shell = null;
      }
      state.el = null;
      container?.classList.remove("is-lg-ready");
    },
  };

  function onThemeChange() {
    if (state.el && state.el.isConnected) applyThemeAttrs(state.el, state.surface);
  }

  if (state.scope === "route") routeCleanups.add(handle.destroy);

  waitForLiquidGlass().then(ready => {
    if (!ready || state.destroyed || !container || !container.isConnected) return;
    if (container.querySelector(".lg-tabs-shell")) return;

    const shell = document.createElement("div");
    shell.className = "lg-tabs-shell";
    shell.setAttribute("role", "tablist");
    shell.setAttribute("tabindex", "0");
    shell.setAttribute("aria-label", state.ariaLabel);

    const el = document.createElement("liquid-glass");
    el.setAttribute("corner-style", "2");
    el.setAttribute("dpr", String(Math.min(window.devicePixelRatio || 1, 2)));
    applyThemeAttrs(el, state.surface);

    shell.append(el);
    container.append(shell);
    container.classList.add("is-lg-ready");
    el.setAttribute("mode", "single-bottom-tabs");

    state.shell = shell;
    state.el = el;
    window.addEventListener("xunwei-theme-change", onThemeChange);

    el.addEventListener("lg-statechange", event => {
      if (state.suppress) return;
      const nextIdx = Number(event.detail?.selectedTab);
      if (!Number.isInteger(nextIdx) || nextIdx < 0 || nextIdx >= state.tabs.length) return;
      if (nextIdx === state.activeIndex && !state.outsideRoute) return;
      state.activeIndex = nextIdx;
      state.outsideRoute = false;
      state.onChange?.(nextIdx, state.tabs[nextIdx]);
    });

    // When active page is outside the bar (e.g. #saved / #account), allow clicking the currently highlighted segment cleanly.
    el.addEventListener("pointerup", event => {
      if (!state.outsideRoute || !state.tabs.length) return;
      const rect = el.getBoundingClientRect();
      const pad = 36;
      const innerW = Math.max(1, rect.width - pad * 2);
      const relX = event.clientX - rect.left - pad;
      if (relX < 0 || relX > innerW) return;
      const hitIdx = clampIndex(Math.floor((relX / innerW) * state.tabs.length), state.tabs.length);
      if (hitIdx === state.activeIndex) {
        state.outsideRoute = false;
        state.onChange?.(hitIdx, state.tabs[hitIdx]);
      }
    });

    shell.addEventListener("keydown", event => {
      if (!state.tabs.length) return;
      let next = state.activeIndex;
      if (event.key === "ArrowRight") next = (state.activeIndex + 1) % state.tabs.length;
      else if (event.key === "ArrowLeft") next = (state.activeIndex - 1 + state.tabs.length) % state.tabs.length;
      else if (event.key === "Home") next = 0;
      else if (event.key === "End") next = state.tabs.length - 1;
      else return;
      event.preventDefault();
      state.outsideRoute = false;
      handle.setIndex(next);
      state.onChange?.(next, state.tabs[next]);
    });

    requestAnimationFrame(() => {
      if (state.destroyed || !el.isConnected) return;
      state.suppress = true;
      try {
        if (typeof el.setTabs === "function") el.setTabs([state.tabs.map(normalizeTab)]);
        if (typeof el.setState === "function") el.setState({ selectedTab: state.activeIndex });
      } finally {
        state.suppress = false;
      }
    });
  });

  return handle;
}

export function mountLiquidToggle(container, options) {
  const state = {
    checked: Boolean(options.checked),
    surface: options.surface ?? "popover",
    ariaLabel: options.ariaLabel ?? "切换开关",
    scope: options.scope ?? "manual",
    onChange: options.onChange,
    destroyed: false,
    suppress: false,
    shell: null,
    el: null,
  };

  let handle = {
    setChecked(next) {
      state.checked = Boolean(next);
      if (state.el && state.el.isConnected && typeof state.el.setState === "function") {
        state.suppress = true;
        try { state.el.setState({ toggleOn: state.checked }); } finally { state.suppress = false; }
      }
    },
    destroy() {
      if (state.destroyed) return;
      state.destroyed = true;
      routeCleanups.delete(handle.destroy);
      window.removeEventListener("xunwei-theme-change", onThemeChange);
      if (state.shell) {
        state.shell.remove();
        state.shell = null;
      }
      state.el = null;
      container?.classList.remove("is-lg-ready");
    },
  };

  function onThemeChange() {
    if (state.el && state.el.isConnected) applyThemeAttrs(state.el, state.surface);
  }

  if (state.scope === "route") routeCleanups.add(handle.destroy);

  waitForLiquidGlass().then(ready => {
    if (!ready || state.destroyed || !container || !container.isConnected) return;
    if (container.querySelector(".lg-toggle-shell")) return;

    const shell = document.createElement("div");
    shell.className = "lg-toggle-shell";
    shell.setAttribute("role", "switch");
    shell.setAttribute("tabindex", "0");
    shell.setAttribute("aria-checked", String(state.checked));
    shell.setAttribute("aria-label", state.ariaLabel);

    const el = document.createElement("liquid-glass");
    el.setAttribute("corner-style", "2");
    el.setAttribute("dpr", String(Math.min(window.devicePixelRatio || 1, 2)));
    applyThemeAttrs(el, state.surface);

    shell.append(el);
    container.append(shell);
    container.classList.add("is-lg-ready");
    el.setAttribute("mode", "single-toggle");

    state.shell = shell;
    state.el = el;
    window.addEventListener("xunwei-theme-change", onThemeChange);

    el.addEventListener("lg-statechange", event => {
      if (state.suppress) return;
      const next = Boolean(event.detail?.toggleOn);
      if (next === state.checked) return;
      state.checked = next;
      shell.setAttribute("aria-checked", String(next));
      state.onChange?.(next);
    });

    shell.addEventListener("keydown", event => {
      if (event.key !== " " && event.key !== "Enter") return;
      event.preventDefault();
      const next = !state.checked;
      handle.setChecked(next);
      shell.setAttribute("aria-checked", String(next));
      state.onChange?.(next);
    });

    requestAnimationFrame(() => {
      if (state.destroyed || !el.isConnected || typeof el.setState !== "function") return;
      state.suppress = true;
      try { el.setState({ toggleOn: state.checked }); } finally { state.suppress = false; }
    });
  });

  return handle;
}

export function cleanupRouteLiquidGlass() {
  for (const fn of [...routeCleanups]) fn();
}
