import { store, stored, toast } from "./common.js";
import { mountLiquidTabs, mountLiquidToggle } from "./liquid-glass.js";

const root = document.documentElement;
const systemDark = matchMedia("(prefers-color-scheme: dark)");
const systemReducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
const header = document.querySelector(".site-header");
const menu = document.querySelector("#appearance-menu");
const menuTrigger = menu.querySelector("summary");
const themeGroup = menu.querySelector("[data-lg-theme-group]");
const scaleGroup = menu.querySelector("[data-lg-scale-group]");
const motionSlot = menu.querySelector(".lg-motion-slot");
const themeRadios = Array.from(menu.querySelectorAll("[name=appearance]"));
const scaleRadios = Array.from(menu.querySelectorAll("[name=text-scale]"));
const motion = menu.querySelector("[name=background-motion]");
const motionNote = menu.querySelector(".appearance-motion-note");
const quickThemeBtn = document.querySelector("#quick-theme-toggle");

const THEME_VALUES = ["system", "light", "dark"];
const SCALE_VALUES = ["default", "large", "xlarge"];

const savedTheme = stored("xunwei-theme");
const savedScale = stored("xunwei-text-scale");

let theme = themeRadios.some(choice => choice.value === savedTheme) ? savedTheme : "system";
let textScale = scaleRadios.some(choice => choice.value === savedScale) ? savedScale : "default";
let animated = stored("xunwei-background-motion") !== false;

let themeGlass = null;
let scaleGlass = null;
let motionGlass = null;

function isDarkEffective() {
  return theme === "dark" || (theme === "system" && systemDark.matches);
}

function syncScrollState() {
  if (header) header.classList.toggle("is-scrolled", window.scrollY > 12);
}

function syncMenuGlass() {
  themeGlass?.setIndex(Math.max(0, THEME_VALUES.indexOf(theme)));
  scaleGlass?.setIndex(Math.max(0, SCALE_VALUES.indexOf(textScale)));
  motionGlass?.setChecked(animated);
}

function destroyMenuGlass() {
  themeGlass?.destroy();
  scaleGlass?.destroy();
  motionGlass?.destroy();
  themeGlass = null;
  scaleGlass = null;
  motionGlass = null;
}

function mountMenuGlass() {
  if (!menu.open || themeGlass) return;
  if (themeGroup) {
    themeGlass = mountLiquidTabs(themeGroup, {
      surface: "popover",
      scope: "manual",
      ariaLabel: "外观模式切换",
      activeIndex: Math.max(0, THEME_VALUES.indexOf(theme)),
      tabs: [
        { icon: "system", label: "系统" },
        { icon: "light", label: "浅色" },
        { icon: "dark", label: "深色" },
      ],
      onChange(idx) {
        theme = THEME_VALUES[idx] ?? "system";
        store("xunwei-theme", theme);
        apply();
      },
    });
  }
  if (scaleGroup) {
    scaleGlass = mountLiquidTabs(scaleGroup, {
      surface: "popover",
      scope: "manual",
      ariaLabel: "字号大小切换",
      activeIndex: Math.max(0, SCALE_VALUES.indexOf(textScale)),
      tabs: [
        { icon: "font", label: "标准" },
        { icon: "font", label: "较大" },
        { icon: "font", label: "大号" },
      ],
      onChange(idx) {
        textScale = SCALE_VALUES[idx] ?? "default";
        store("xunwei-text-scale", textScale);
        apply();
      },
    });
  }
  if (motionSlot) {
    motionGlass = mountLiquidToggle(motionSlot, {
      surface: "popover",
      scope: "manual",
      ariaLabel: "背景微动效开关",
      checked: animated,
      onChange(next) {
        animated = next;
        store("xunwei-background-motion", animated);
        apply();
      },
    });
  }
}

function apply() {
  const dark = isDarkEffective();
  root.dataset.theme = dark ? "dark" : "light";
  root.dataset.textScale = textScale;
  root.dataset.backgroundMotion = animated && !systemReducedMotion.matches ? "on" : "off";

  const themeColor = dark ? "#111114" : "#f5f5f7";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", themeColor);

  for (const choice of themeRadios) choice.checked = choice.value === theme;
  for (const choice of scaleRadios) choice.checked = choice.value === textScale;
  motion.checked = animated;
  motionNote.hidden = !animated || !systemReducedMotion.matches;

  if (quickThemeBtn) {
    quickThemeBtn.setAttribute("aria-pressed", String(dark));
    quickThemeBtn.setAttribute("aria-label", dark ? "切换至浅色模式" : "切换至深色模式");
    quickThemeBtn.title = dark ? "当前深色，点击切换浅色模式" : "当前浅色，点击切换深色模式";
  }

  syncMenuGlass();
  window.dispatchEvent(new CustomEvent("xunwei-theme-change", { detail: { dark } }));
}

menu.addEventListener("toggle", () => {
  if (menu.open) mountMenuGlass();
  else destroyMenuGlass();
});

menu.addEventListener("change", event => {
  if (event.target === motion) {
    animated = motion.checked;
    store("xunwei-background-motion", animated);
  } else if (themeRadios.includes(event.target)) {
    theme = event.target.value;
    store("xunwei-theme", theme);
  } else if (scaleRadios.includes(event.target)) {
    textScale = event.target.value;
    store("xunwei-text-scale", textScale);
  }
  apply();
});

quickThemeBtn?.addEventListener("click", () => {
  theme = isDarkEffective() ? "light" : "dark";
  store("xunwei-theme", theme);
  apply();
  toast(theme === "dark" ? "已切换为深色模式" : "已切换为浅色模式");
});

document.addEventListener("click", event => {
  if (menu.open && !menu.contains(event.target)) menu.open = false;
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && menu.open) {
    const focused = menu.contains(document.activeElement);
    menu.open = false;
    if (focused) menuTrigger.focus();
  }
});
menu.addEventListener("focusout", event => {
  if (event.relatedTarget && !menu.contains(event.relatedTarget)) menu.open = false;
});

window.addEventListener("hashchange", () => { menu.open = false; });
window.addEventListener("scroll", syncScrollState, { passive: true });
systemDark.addEventListener("change", apply);
systemReducedMotion.addEventListener("change", apply);

syncScrollState();
apply();
