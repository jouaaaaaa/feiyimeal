import { animateFeedback, catalogLevel, esc } from "./common.js";
import { areaCodes } from "./coverage.js";
import { icon } from "./icons.js";
import { prepareGeographicMap } from "./geographic-map.js";

const levels = ["国家级", "省级", "市级", "县级", "相关示例"];

function groupPlaces(dishes) {
  const places = new Map();
  for (const dish of dishes) {
    const key = dish.place?.code ?? dish.province + "/" + dish.city;
    if (!places.has(key)) places.set(key, {
      key, name: dish.place?.name ?? dish.city, province: dish.province,
      position: dish.position, dishes: [],
    });
    places.get(key).dishes.push(dish);
  }
  return [...places.values()].sort((a, b) => b.dishes.length - a.dishes.length || a.name.localeCompare(b.name, "zh-CN"));
}

export function mountMap(root, dishes, showCard, openingId, openingArea) {
  const deferLoad = !openingId && "IntersectionObserver" in window;
  const compact = matchMedia("(max-width: 820px)");
  const modeButtons = [...root.querySelectorAll("[data-map-mode]")];
  const setMode = mode => {
    root.dataset.mode = mode;
    for (const button of modeButtons) button.setAttribute("aria-pressed", String(button.dataset.mapMode === mode));
  };
  setMode("canvas");
  let selected, entry, map, timer;
  let visible = [];
  let alive = true;
  let loading = false;
  let loadObserver;
  const search = root.querySelector("#map-search");
  const province = root.querySelector("#map-province");
  const level = root.querySelector("#map-level");
  const city = root.querySelector("#map-city");
  const provinceCodes = new Map();
  for (const dish of dishes) {
    const [code] = areaCodes(dish);
    if (code) provinceCodes.set(dish.province, code);
  }
  let areas = {};
  const areaName = dish => areas[areaCodes(dish)[1]]?.[0] ?? "";

  function updateCities(code = "") {
    const parent = provinceCodes.get(province.value);
    const options = Object.entries(areas).filter(([, [, owner, tier]]) =>
      (!parent || parent === owner) && (tier === 2 || (tier === 3 && areas[owner]?.[2] === 1
        && !["110000", "120000", "310000", "500000"].includes(owner))));
    city.innerHTML = '<option value="">全部地市及省直辖县</option>' + options.map(([key, [name]]) =>
      `<option value="${key}">${esc(name)}</option>`).join("");
    city.disabled = !options.length;
    if (city.disabled) city.options[0].textContent = "无下辖地市";
    if (options.some(([key]) => key === code)) city.value = code;
  }

  function focusArea() {
    if (!map) return;
    const parent = provinceCodes.get(province.value);
    const missing = city.value && !map.hasRegion(city.value);
    // DataV may predate a newly assigned county. Keep the index usable then.
    map.focusRegion(missing ? parent : city.value || parent);
    if (missing && markerPlaces().length) map.focusPlace(markerPlaces()[0].position);
    root.querySelector("[data-map-layer]").textContent = !map.hasCities ? "市级边界加载失败，显示省级地图" :
      missing ? "该地暂无单独边界，显示所在省域" : "市级行政区";
  }

  function selectRegion(code) {
    const parent = areas[code]?.[1] || code;
    // Festival locations can precede the first food archive for a province.
    if (areas[parent]?.[2] === 1 && ![...provinceCodes.values()].includes(parent)) {
      const label = areas[parent][0].replace(/省$/, "");
      provinceCodes.set(label, parent);
      province.add(new Option(label, label));
    }
    const item = [...provinceCodes].find(([, key]) => key === parent);
    if (!item) return;
    province.value = item[0];
    updateCities(code);
    filter();
    focusArea();
  }
  const result = root.querySelector("#map-count");
  const places = root.querySelector("#map-places");
  const selectedView = root.querySelector("#map-selected");
  const sheet = root.querySelector(".expo-map-sheet");
  const selectedDock = selectedView.parentElement;
  function dockDetails() {
    if (compact.matches) {
      sheet.append(selectedView);
      if (!selectedView.hidden && !sheet.open) sheet.showModal();
    } else {
      if (sheet.open) sheet.close();
      selectedDock.prepend(selectedView);
    }
  }
  const mapRegion = root.querySelector("#live-map");
  const canvas = root.querySelector("#map-canvas");
  const status = root.querySelector("#map-status");
  const message = status.querySelector("p");
  const retry = status.querySelector("button");
  const zoomIn = root.querySelector('[data-zoom="in"]');
  const zoomOut = root.querySelector('[data-zoom="out"]');
  const zoomReset = root.querySelector('[data-zoom="reset"]');
  const zoomReadout = root.querySelector("#map-zoom-value");

  province.innerHTML += [...new Set(dishes.map(dish => dish.province))].sort((a, b) => a.localeCompare(b, "zh-CN"))
    .map(name => `<option>${esc(name)}</option>`).join("");
  level.innerHTML += levels.map(name => `<option>${name}</option>`).join("");

  function buttonFor(place) {
    return `<button class="atlas-place" type="button" data-place="${esc(place.key)}" aria-pressed="${place.key === selected}">
      <span><strong>${esc(place.name)}</strong><small>${esc(place.province)}</small></span>
      <span class="place-count">${place.dishes.length} 项</span>
    </button>`;
  }

  function paintSelections() {
    for (const button of places.querySelectorAll("[data-place]")) {
      button.setAttribute("aria-pressed", button.dataset.place === selected);
    }
  }

  let shownEntry, shownPlace;
  function showDetails(place) {
    if (place && place === shownPlace && !selectedView.hidden) {
      if (entry === shownEntry) return;
      shownEntry = entry;
      for (const control of selectedView.querySelectorAll("[data-entry]")) {
        const active = control.dataset.entry === entry.id;
        control.setAttribute("aria-pressed", String(active));
        control.closest(".place-entry").classList.toggle("is-current", active);
      }
      const preview = selectedView.querySelector(".place-description");
      preview.innerHTML = showCard(entry);
      preview.scrollIntoView({ block: "nearest" });
      return;
    }
    shownPlace = place;
    shownEntry = place ? entry : undefined;
    selectedView.hidden = !place;
    if (!place) {
      if (sheet.open) sheet.close();
      selectedView.replaceChildren();
      return false;
    }
    const cityHref = place.name && place.name !== place.province
      ? `#place/${encodeURIComponent(place.province)}/${encodeURIComponent(place.name)}`
      : `#place/${encodeURIComponent(place.province)}`;
    selectedView.innerHTML = `<div class="place-head">
      <div><h2 tabindex="-1"><a class="place-inline-link" href="${cityHref}" title="查看${esc(place.name)}地方介绍">${esc(place.name)}</a></h2>
        <p class="muted small"><a class="place-inline-link" href="#place/${encodeURIComponent(place.province)}">${esc(place.province)}</a> · ${place.dishes.length} 项饮食非遗 · <a class="text-link" href="${cityHref}">地方介绍 ${icon("chevronRight", { size: 12 })}</a></p></div>
      <span class="dragon-mini" data-dragon="tea" aria-hidden="true"></span>
      <button class="icon-button" type="button" data-close aria-label="关闭地点详情">${icon("close", { size: 17 })}</button>
    </div>
    ${place.dishes.length > 1 ? `<div class="place-dish-list" aria-label="此地项目">${place.dishes.map(dish =>
      `<div class="place-entry${dish === entry ? " is-current" : ""}">
        <a href="#dish/${esc(dish.id)}"><strong>${esc(dish.name)}</strong>
          <span>${esc(dish.related ? catalogLevel(dish) : dish.registry?.originalLevel ?? dish.level ?? "国家级")} · 查看档案 ${icon("chevronRight", { size: 12 })}</span>
        </a>
        <button type="button" data-entry="${esc(dish.id)}" aria-label="预览${esc(dish.name)}" aria-pressed="${dish === entry}">预览</button>
      </div>`).join("")}</div>` : ""}
    <div class="place-description">${showCard(entry)}</div>`;
    dockDetails();
    animateFeedback(selectedView.querySelector(".place-description"), { duration: 195 });
    selectedView.scrollTop = 0;
    if (sheet.open) sheet.scrollTop = 0;
    const active = selectedView.querySelector(".place-entry.is-current");
    if (active) active.parentElement.scrollTop = active.offsetTop;
  }

  function select(place, fromMap = false) {
    selected = place.key;
    entry = place.dishes.find(dish => dish.id === entry?.id) ?? place.dishes[0];
    paintSelections();
    showDetails(place);
    if (fromMap && compact.matches) {
      selectedView.querySelector("h2")?.focus({preventScroll:true});
    }
  }

  const markerPlaces = () => visible.filter(place => Array.isArray(place.position));
  const hasFilter = () => Boolean(province.value || city.value || level.value || search.value.trim());
  function drawMarkers() {
    map?.replaceMarkers(markerPlaces(), select, hasFilter());
  }

  function matchesFilters(dish, query) {
    return (!province.value || dish.province === province.value)
      && (!city.value || areaCodes(dish).includes(city.value))
      && (!level.value || (catalogLevel(dish) ?? "国家级") === level.value)
      && (!query || [dish.name, dish.title, dish.province, areaName(dish), dish.city, dish.place?.name, dish.registry?.title,
        dish.registry?.applicant, dish.registry?.code, dish.archive?.distribution, ...(dish.searchTerms ?? []),
        dish.category, ...dish.ingredients, ...dish.techniques].join(" ").toLowerCase().includes(query));
  }

  function filter() {
    const query = search.value.trim().toLowerCase();
    const matching = dishes.filter(dish => matchesFilters(dish, query));
    visible = groupPlaces(matching);
    if (openingId) {
      selected = visible.find(place => place.dishes.some(dish => dish.id === openingId))?.key;
      entry = matching.find(dish => dish.id === openingId);
      openingId = undefined;
    }
    const place = visible.find(candidate => candidate.key === selected);
    if (!place) selected = entry = undefined;
    else if (!place.dishes.includes(entry)) entry = place.dishes[0];
    result.textContent = `${visible.length} 个地点 · ${matching.length} 项`;
    const calendar = document.createElement("a");
    const params = new URLSearchParams();
    if (province.value) params.set("province", province.value);
    if (city.value && areas[city.value]) params.set("q", areas[city.value][0]);
    calendar.href = params.size ? "#festivals?" + params : "#festivals";
    calendar.textContent = params.size ? "查看当地节俗" : "节令食历";
    result.append(" · ", calendar);
    places.innerHTML = visible.length ? visible.map(buttonFor).join("") :
      '<p class="muted small">没有匹配的项目。试试其他关键词或清除筛选。</p>';
    drawMarkers();
    showDetails(place);
  }

  function updateZoomControls() {
    const value = map?.getZoom();
    zoomOut.disabled = !map || value <= map.minZoom;
    zoomIn.disabled = !map || value >= map.maxZoom;
    zoomReset.disabled = !map;
    zoomReadout.textContent = map ? `${Math.round(value * 100)}%` : "—";
  }

  function zoomAction(action) {
    if (!map) return;
    if (action === "reset") {
      province.value = "";
      updateCities();
      filter();
      focusArea();
    } else map.changeZoom(action === "in" ? 1 : -1);
  }

  async function loadMap(retrying = false) {
    if (!alive || loading || map || (compact.matches && root.dataset.mode === "index")) return;
    loadObserver?.disconnect();
    loading = true;
    message.textContent = "正在加载阿里云行政区地图…";
    retry.hidden = true;
    mapRegion.setAttribute("aria-busy", "true");
    try {
      const mount = await prepareGeographicMap();
      // Let pending scroll/input paint once before the synchronous canvas setup.
      if (document.visibilityState === "visible") {
        await Promise.race([new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))),
          new Promise(resolve => setTimeout(resolve, 100))]);
      }
      if (!alive) return;
      canvas.hidden = false;
      const points = markerPlaces();
      const place = points.find(candidate => candidate.key === selected);
      map = mount(canvas, updateZoomControls, { places: points, select, selectRegion,
        center: place?.position ?? (hasFilter() && points.length === 1 ? points[0].position : undefined) });
      if (!map.hasCities) root.querySelector("[data-map-layer]").textContent = "市级边界加载失败，显示省级地图";
      if (!place && (province.value || city.value)) focusArea();
      status.hidden = true;
      updateZoomControls();
      if (retrying) canvas.focus({ preventScroll: true });
    } catch {
      if (!alive) return;
      map?.destroy();
      map = undefined;
      canvas.hidden = true;
      message.textContent = "地图暂时无法加载。可继续使用地点索引浏览档案。";
      retry.hidden = false;
      updateZoomControls();
    } finally {
      loading = false;
      mapRegion.removeAttribute("aria-busy");
    }
  }

  function click(event) {
    const mode = event.target.closest("[data-map-mode]")?.dataset.mapMode;
    if (mode) { setMode(mode); if (mode === "canvas") loadMap(); return; }
    const placeButton = event.target.closest("[data-place]");
    const option = event.target.closest("[data-entry]");
    const zoomButton = event.target.closest("[data-zoom]");
    if (placeButton) {
      const place = visible.find(item => item.key === placeButton.dataset.place);
      if (place) { select(place); if (place.position) map?.focusPlace(place.position, 10); }
    } else if (option) {
      const place = visible.find(item => item.key === selected);
      if (!place) return;
      entry = place.dishes.find(dish => dish.id === option.dataset.entry) ?? entry;
      showDetails(place);
    } else if (zoomButton) {
      zoomAction(zoomButton.dataset.zoom);
    } else if (event.target.closest("[data-close]")) {
      const previous = [...places.querySelectorAll("[data-place]")].find(button => button.dataset.place === selected);
      selected = entry = undefined;
      paintSelections();
      showDetails(null);
      const fallback = compact.matches && root.dataset.mode === "canvas" && !canvas.hidden ? canvas : (previous ?? search);
      fallback.focus({ preventScroll: true });
    }
  }

  search.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(filter, 70); });
  fetch("/assets/administrative-index.json").then(response => response.json()).then(index => {
    if (!alive) return;
    areas = index;
    if (!openingId && Object.hasOwn(areas, openingArea) && !hasFilter()) {
      const [, parent, tier] = areas[openingArea];
      selectRegion(tier === 3 && areas[parent]?.[2] === 2 ? parent : openingArea);
      return;
    }
    updateCities(city.value);
    if (search.value.trim()) filter();
  }).catch(() => { city.options[0].textContent = "地市索引不可用"; });
  province.addEventListener("change", () => { updateCities(); filter(); focusArea(); });
  city.addEventListener("change", () => {
    if (city.value && !province.value) selectRegion(city.value);
    else { filter(); focusArea(); }
  });
  level.addEventListener("change", filter);
  retry.addEventListener("click", () => loadMap(true));
  root.addEventListener("click", click);
  // ECharts handles a tap on touchend. Cancel the follow-up synthetic click
  // only when the map just opened a sheet over the tapped position.
  canvas.addEventListener("touchend", event => {
    if (sheet.open && event.cancelable) event.preventDefault();
  }, { passive: false });
  canvas.addEventListener("keydown", event => {
    const action = { "+": "in", "=": "in", "-": "out", Home: "reset" }[event.key];
    if (action) { event.preventDefault(); zoomAction(action); }
  });
  sheet.addEventListener("cancel", event => {
    event.preventDefault();
    selectedView.querySelector("[data-close]")?.click();
  });
  sheet.addEventListener("click", event => {
    if (event.target !== sheet) return;
    const rect = sheet.getBoundingClientRect();
    if (event.clientY < rect.top || event.clientX < rect.left || event.clientX > rect.right)
      selectedView.querySelector("[data-close]")?.click();
  });
  const viewport = () => { dockDetails(); if (!compact.matches || root.dataset.mode === "canvas") loadMap(); };
  compact.addEventListener("change",viewport);
  updateZoomControls();
  filter();
  if (deferLoad) {
    loadObserver = new IntersectionObserver(entries => {
      if (entries.some(entry => entry.isIntersecting)) loadMap();
    }, { rootMargin: "240px 0px" });
    loadObserver.observe(mapRegion);
  } else loadMap();
  return {
    destroy() {
      alive = false;
      clearTimeout(timer);
      compact.removeEventListener("change",viewport);
      loadObserver?.disconnect();
      if (sheet.open) sheet.close();
      map?.destroy();
      root.removeEventListener("click", click);
    },
  };
}
