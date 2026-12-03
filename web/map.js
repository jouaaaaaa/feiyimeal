import { esc } from "./common.js";

let mapScript;
const levels = ["国家级", "省级", "市级", "县级", "相关示例"];

function groupPlaces(dishes) {
  const places = new Map();
  for (const dish of dishes) {
    const key = dish.place?.code ?? dish.province + "/" + dish.city;
    if (!places.has(key)) places.set(key, {
      key, name: dish.place?.name ?? dish.city, province: dish.province,
      position: dish.position, onMap: dish.place?.onMap, dishes: [],
    });
    places.get(key).dishes.push(dish);
  }
  return [...places.values()].sort((a, b) => b.dishes.length - a.dishes.length || a.name.localeCompare(b.name, "zh-CN"));
}

function loadAMap(key) {
  if (window.AMap) return Promise.resolve(window.AMap);
  if (!mapScript) {
    mapScript = new Promise((resolve, reject) => {
      window._AMapSecurityConfig = { serviceHost: location.origin + "/_AMapService" };
      const script = document.createElement("script");
      script.src = "https://webapi.amap.com/maps?v=2.0&key=" + encodeURIComponent(key);
      const timeout = setTimeout(fail, 8500);
      function fail() {
        clearTimeout(timeout);
        script.remove();
        reject(new Error("高德地图加载失败"));
      }
      script.addEventListener("error", fail, { once: true });
      script.addEventListener("load", () => {
        clearTimeout(timeout);
        if (window.AMap) resolve(window.AMap); else fail();
      }, { once: true });
      document.head.append(script);
    }).catch(error => {
      mapScript = undefined;
      throw error;
    });
  }
  return mapScript;
}

export function mountMap(root, dishes, key, showCard, openingId) {
  let selected, entry, map, markers = [], timer;
  let visible = [];
  let alive = true;
  let zoom = 1;
  let providerActive = false;
  const search = root.querySelector("#map-search");
  const province = root.querySelector("#map-province");
  const level = root.querySelector("#map-level");
  const result = root.querySelector("#map-count");
  const places = root.querySelector("#map-places");
  const selectedView = root.querySelector("#map-selected");
  const raster = root.querySelector("#map-raster");
  const frame = root.querySelector("#map-frame");
  const layer = root.querySelector("#map-pins");
  const mapRegion = root.querySelector("#live-map");
  const mapSwitch = root.querySelector("#map-provider");

  province.innerHTML += [...new Set(dishes.map(d => d.province))].sort((a, b) => a.localeCompare(b, "zh-CN"))
    .map(name => `<option>${esc(name)}</option>`).join("");
  level.innerHTML += levels.map(name => `<option>${name}</option>`).join("");
  mapSwitch.hidden = !key;

  function buttonFor(place) {
    const selectedState = place.key === selected;
    return `<button class="atlas-place" type="button" data-place="${esc(place.key)}" aria-pressed="${selectedState}">
      <span><strong>${esc(place.name)}</strong><small>${esc(place.province)}</small></span>
      <span class="place-count">${place.dishes.length} 项</span>
    </button>`;
  }

  function select(place, fromMap = false) {
    selected = place.key;
    entry = place.dishes.find(d => d.id === entry?.id) ?? place.dishes[0];
    paintSelections();
    showDetails(place);
    if (fromMap && matchMedia("(max-width: 820px)").matches) {
      selectedView.scrollIntoView({ block: "start" });
    }
  }

  function paintSelections() {
    for (const button of root.querySelectorAll("[data-place]")) {
      button.setAttribute("aria-pressed", button.dataset.place === selected);
    }
  }

  function showDetails(place) {
    selectedView.hidden = !place;
    if (!place) {
      selectedView.replaceChildren();
      return;
    }
    selectedView.innerHTML = `<div class="place-head">
      <div><h2>${esc(place.name)}</h2><p class="muted small">${esc(place.province)} · ${place.dishes.length} 项饮食非遗</p></div>
      <button class="icon-button" type="button" data-close aria-label="关闭地点详情">×</button>
    </div>
    ${place.dishes.length > 1 ? `<div class="place-dish-list" aria-label="此地项目">${place.dishes.map(dish =>
      `<button type="button" data-entry="${esc(dish.id)}" class="place-entry" aria-pressed="${dish === entry}">
        <strong>${esc(dish.name)}</strong><span>${esc(dish.level ?? "国家级")}</span>
      </button>`).join("")}</div>` : ""}
    <div class="place-description">${showCard(entry)}</div>`;
  }

  function paintPins() {
    const pins = visible.filter(place => Array.isArray(place.onMap));
    layer.innerHTML = pins.map(place => {
      const [x, y] = place.onMap;
      return `<button type="button" class="atlas-pin" data-place="${esc(place.key)}" aria-pressed="${place.key === selected}"
        aria-label="${esc(place.name)}，${place.dishes.length} 个项目" title="${esc(place.name)} · ${place.dishes.length} 项"
        style="--pin-x:${x}%; --pin-y:${y}%"><span>${place.dishes.length > 1 ? place.dishes.length : ""}</span></button>`;
    }).join("");
  }

  function drawProviderPins(fit) {
    if (!map) return;
    if (markers.length) map.remove(markers);
    markers = visible.filter(place => Array.isArray(place.position)).map(place => {
      const marker = new window.AMap.Marker({ title: place.name + " · " + place.dishes.length + " 项", position: place.position });
      marker.on("click", () => select(place, true));
      return marker;
    });
    map.add(markers);
    if (fit && markers.length) map.setFitView(markers, false, [45, 45, 45, 45], 7);
  }

  function filter() {
    const q = search.value.trim().toLowerCase();
    const matching = dishes.filter(dish => (!province.value || dish.province === province.value)
        && (!level.value || (dish.level ?? "国家级") === level.value)
        && (!q || [dish.name, dish.title, dish.province, dish.city, dish.place?.name, dish.registry?.applicant,
          dish.category, ...dish.ingredients, ...dish.techniques].join(" ").toLowerCase().includes(q)));
    visible = groupPlaces(matching);
    if (!selected && openingId) {
      selected = visible.find(place => place.dishes.some(d => d.id === openingId))?.key;
      entry = matching.find(dish => dish.id === openingId);
      openingId = undefined;
    }
    const place = visible.find(candidate => candidate.key === selected);
    if (!place) {
      selected = undefined;
      entry = undefined;
    } else if (!place.dishes.includes(entry)) {
      entry = place.dishes[0];
    }
    result.textContent = `${visible.length} 个地点 · ${matching.length} 项`;
    places.innerHTML = visible.length ? visible.map(buttonFor).join("") :
      '<p class="muted small">没有匹配的项目。试试其他关键词或清除筛选。</p>';
    paintPins();
    drawProviderPins(Boolean(province.value || q));
    showDetails(place);
  }

  function setZoom(next, center = false) {
    const previous = frame.getBoundingClientRect();
    const middle = [(raster.scrollLeft + raster.clientWidth / 2) / previous.width,
      (raster.scrollTop + raster.clientHeight / 2) / previous.height];
    zoom = Math.min(3, Math.max(1, next));
    frame.style.setProperty("--zoom", zoom);
    if (center) {
      raster.scrollTo(0, 0);
    } else {
      raster.scrollTo(frame.offsetWidth * middle[0] - raster.clientWidth / 2,
        frame.offsetHeight * middle[1] - raster.clientHeight / 2);
    }
    root.querySelector('[data-zoom="out"]').disabled = zoom === 1;
    root.querySelector('[data-zoom="in"]').disabled = zoom === 3;
  }

  function showDefault() {
    providerActive = false;
    if (map) map.destroy();
    map = null;
    markers = [];
    mapRegion.hidden = true;
    raster.hidden = false;
    root.querySelector(".zoom-buttons").hidden = false;
    mapSwitch.textContent = "切换高德地图";
  }

  async function provider() {
    if (providerActive) return showDefault();
    mapSwitch.disabled = true;
    mapSwitch.textContent = "正在加载地图…";
    try {
      const AMap = await loadAMap(key);
      if (!alive) return;
      mapRegion.hidden = false;
      map = new AMap.Map(mapRegion, { center: [104.08, 34], zoom: 4, zooms: [3, 16], viewMode: "2D" });
      map.on("error", showDefault);
      raster.hidden = true;
      root.querySelector(".zoom-buttons").hidden = true;
      providerActive = true;
      mapSwitch.textContent = "切换标准底图";
      drawProviderPins(false);
    } catch {
      if (alive) {
        showDefault();
        result.textContent += " · 高德地图暂不可用";
      }
    } finally {
      mapSwitch.disabled = false;
    }
  }

  function click(event) {
    const pin = event.target.closest("[data-place]");
    const option = event.target.closest("[data-entry]");
    const zoomButton = event.target.closest("[data-zoom]");
    if (pin) {
      const place = visible.find(item => item.key === pin.dataset.place);
      if (place) select(place, pin.classList.contains("atlas-pin"));
    } else if (option) {
      const place = visible.find(item => item.key === selected);
      entry = place.dishes.find(dish => dish.id === option.dataset.entry);
      showDetails(place);
      for (const control of selectedView.querySelectorAll("[data-entry]")) {
        if (control.dataset.entry === entry.id) control.focus({ preventScroll: true });
      }
    } else if (zoomButton) {
      const action = zoomButton.dataset.zoom;
      setZoom(action === "in" ? zoom + .5 : action === "out" ? zoom - .5 : 1, action === "reset");
    } else if (event.target.closest("[data-close]")) {
      selected = entry = undefined;
      paintSelections();
      showDetails(null);
    }
  }

  const delayedFilter = () => { clearTimeout(timer); timer = setTimeout(filter, 70); };
  search.addEventListener("input", delayedFilter);
  province.addEventListener("change", filter);
  level.addEventListener("change", filter);
  mapSwitch.addEventListener("click", provider);
  root.addEventListener("click", click);
  setZoom(1, true);
  filter();
  return () => {
    alive = false;
    clearTimeout(timer);
    map?.destroy();
    root.removeEventListener("click", click);
  };
}
