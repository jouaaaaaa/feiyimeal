import { esc } from "./common.js";

let loadPromise;

function loadMap(key) {
  if (window.AMap) return Promise.resolve(window.AMap);
  if (!loadPromise) {
    loadPromise = new Promise((resolve, reject) => {
      window._AMapSecurityConfig = { serviceHost: location.origin + "/_AMapService" };
      const script = document.createElement("script");
      script.src = "https://webapi.amap.com/maps?v=2.0&key=" + encodeURIComponent(key);
      function fail() {
        script.remove();
        reject(new Error("地图加载失败"));
      }
      const timeout = setTimeout(fail, 8500);
      script.addEventListener("error", () => { clearTimeout(timeout); fail(); }, { once: true });
      script.addEventListener("load", () => {
        clearTimeout(timeout);
        if (window.AMap) resolve(window.AMap);
        else fail();
      }, { once: true });
      document.head.append(script);
    }).catch(error => {
      loadPromise = undefined;
      throw error;
    });
  }
  return loadPromise;
}

export function mountMap(root, dishes, mapKey, card, initialDish) {
  const regionNames = ["全部", ...new Set(dishes.map(dish => dish.region))];
  let selected = dishes.find(dish => dish.id === initialDish) ?? null;
  let region = selected?.region ?? "全部";
  let alive = true;
  let map, AMap, markers = [];
  const regions = root.querySelector("#map-regions");
  const cities = root.querySelector("#map-cities");
  const dossier = root.querySelector("#map-dossiers");
  const status = root.querySelector("#map-status");
  const canvas = root.querySelector("#live-map");

  function filtered() {
    return dishes.filter(dish => region === "全部" || dish.region === region);
  }

  function select(dish) {
    selected = dish;
    updateList();
    cities.querySelector(`[data-place="${dish.id}"]`)?.scrollIntoView({ block: "nearest", behavior: "instant" });
    if (map) {
      map.setZoomAndCenter(9, dish.position);
    }
  }

  function updateList() {
    const previousFocus = document.activeElement?.dataset.place;
    const entries = filtered();
    cities.innerHTML = entries.map(dish =>
      `<li><button class="city-option" data-place="${esc(dish.id)}" aria-pressed="${dish === selected}">
        <strong>${esc(dish.name)}</strong><span>${esc(dish.city)}</span></button></li>`).join("");
    dossier.innerHTML = selected ? card(selected) :
      `<div class="panel"><h2>从一道地方风味开始</h2><p class="muted">当前有 ${entries.length} 条档案。选择左侧菜品查看详情，或用地域筛选。</p></div>`;
    for (const button of cities.querySelectorAll("button")) {
      button.addEventListener("click", () => select(entries.find(dish => dish.id === button.dataset.place)));
      if (previousFocus === button.dataset.place) button.focus({ preventScroll: true });
    }
  }

  function drawMarkers() {
    if (!map) return;
    if (markers.length) map.remove(markers);
    markers = filtered().map(dish => {
      const marker = new AMap.Marker({ position: dish.position, title: dish.name });
      marker.on("click", () => select(dish));
      return marker;
    });
    map.add(markers);
    if (selected) map.setZoomAndCenter(9, selected.position);
    else if (markers.length > 1) map.setFitView(markers, false, [45, 45, 45, 45], 7);
    else if (markers.length === 1) map.setZoomAndCenter(7, markers[0].getPosition());
  }

  regions.innerHTML = regionNames.map(name =>
    `<button class="chip" data-region="${esc(name)}" aria-pressed="${name === region}">${esc(name)}</button>`).join("");
  function changeRegion(event) {
    const button = event.target.closest("[data-region]");
    if (!button) return;
    region = button.dataset.region;
    selected = null;
    for (const chip of regions.querySelectorAll("button")) chip.setAttribute("aria-pressed", chip === button);
    updateList();
    drawMarkers();
  }

  function mapError() {
    canvas.hidden = true;
    map?.destroy();
    map = null;
    status.className = "panel small";
    status.textContent = "高德地图暂时无法加载。可通过地域索引继续浏览档案。";
  }

  regions.addEventListener("click", changeRegion);
  updateList();
  if (mapKey) {
    status.textContent = "正在加载高德地图…";
    loadMap(mapKey).then(provider => {
      if (!alive) return;
      AMap = provider;
      canvas.hidden = false;
      map = new AMap.Map(canvas, { center: [104.08, 32.2], zoom: 4, zooms: [3, 16], viewMode: "2D" });
      status.className = "small muted";
      status.textContent = "地图底图与标注以高德地图界面公示为准。地点为技艺流布地索引。";
      map.on("error", mapError);
      drawMarkers();
    }).catch(() => { if (alive) mapError(); });
  } else {
    status.className = "panel small";
    status.textContent = "当前站点使用地域索引。配置高德 JS API 后可在地图上查看档案分布。";
  }
  return () => {
    alive = false;
    if (map) map.destroy();
    regions.removeEventListener("click", changeRegion);
  };
}
