import { esc } from "./common.js";

const reduced = matchMedia("(prefers-reduced-motion: reduce)");
const motionAllowed = () => !reduced.matches && document.documentElement.dataset.backgroundMotion !== "off";
const asset = (gesture, kind) => "/assets/dragon-" + gesture + "." + kind;
const played = new Set();

// These are slots in existing UI, not standalone mascot panels.
const placements = {
  home:[".cab-stage-head h2", "welcome"],
  map:[".map-heading .museum-brow", "compass"],
  atlas:[".museum-atlas-mast .museum-brow", "book"],
  dish:[".museum-dish-header .museum-dish-meta", "welcome"],
  fun:[".expo-play-lead > img", "hop", true],
  kitchen:[".museum-kitchen .page-head h1", "steam"],
  cook:[".cook-overview .meta", "steam"],
  account:[".ref-journal-byline h1, .folio-cover h1", "stamp"],
  login:[".folio-auth-head .folio-kicker", "welcome"],
  register:[".folio-auth-head .folio-kicker", "welcome"],
  contribute:[".submission-page > .page-head h1", "book"],
  coverage:[".page-head h1", "compass"],
};

function stillAll() {
  if (motionAllowed()) return;
  for (const image of document.querySelectorAll("img[data-dragon-still]")) {
    if (image.getAttribute("src") !== image.dataset.dragonStill) image.src = image.dataset.dragonStill;
    image.classList.remove("dragon-art-playing");
  }
}
reduced.addEventListener("change", stillAll);
new MutationObserver(stillAll).observe(document.documentElement, {attributeFilter:["data-background-motion"]});

export function mountDragonGuide(main, route, _catalog, _item) {
  if (!Object.hasOwn(placements,route)) return () => {};
  const [selector, gesture, existingArt] = placements[route];
  const anchor = main.querySelector(selector);
  if (!anchor) return () => {};

  const dishCorner = route === "dish";
  const playKey = dishCorner ? location.hash.split("?")[0] : route;
  const image = existingArt ? anchor : document.createElement("img");
  const still = existingArt ? anchor.getAttribute("src") : dishCorner ?
    "/assets/mascot-life-welcome-still.webp" : asset(gesture, "webp");
  image.dataset.dragonStill = still;
  let pocket;
  if (!existingArt) {
    image.className = dishCorner ? "dragon-dish-portrait" : "dragon-native-mark";
    image.alt = "";
    image.width = image.height = 160;
    image.decoding = "async";
    image.loading = "lazy";
    image.src = still;
    if (dishCorner) {
      pocket = document.createElement("span");
      pocket.className = "dragon-dish-corner";
      pocket.setAttribute("aria-hidden", "true");
      pocket.append(image);
      anchor.append(pocket);
    } else anchor.append(image);
  }
  let active = true, timer;
  function restore() {
    image.src = still;
    image.classList.remove("dragon-art-playing");
  }
  function play() {
    if (!active || played.has(playKey) || !motionAllowed() || document.hidden) return;
    played.add(playKey);
    const preload = new Image();
    preload.src = dishCorner ? "/assets/mascot-life-welcome.gif" : asset(gesture,"gif");
    preload.decode().then(() => {
      if (!active || !image.isConnected || !motionAllowed() || document.hidden) return;
      image.src = preload.src;
      if (existingArt) image.classList.add("dragon-art-playing");
      timer = setTimeout(restore, 1400);
    }).catch(() => {});
  }
  const observer = typeof IntersectionObserver === "function" && !played.has(playKey) ? new IntersectionObserver(entries => {
    if (!entries.some(entry => entry.isIntersecting)) return;
    observer.disconnect();
    play();
  }, {threshold:.55}) : null;
  observer?.observe(image);
  return () => {
    observer?.disconnect();
    active = false;
    clearTimeout(timer);
    if (existingArt) {
      restore();
      delete image.dataset.dragonStill;
    } else (pocket ?? image).remove();
  };
}

export function dragonReaction(action, text, animate = true) {
  const still = asset(action, "webp");
  const src = animate && motionAllowed() ? asset(action, "gif") : still;
  return `<p class="dragon-reaction"><img alt="" width="160" height="160" decoding="async"
    src="${src}" data-dragon-still="${still}"><span>${esc(text)}</span></p>`;
}
