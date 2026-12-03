import { esc } from "./common.js";
import { onlineMapNames, prepareOnlineMap } from "./online-map.js";
import { prepareGeographicMap } from "./geographic-map.js";
const providerNames = { ...onlineMapNames, geographic: "行政区地图" };
const levels = ["国家级", "省级", "市级", "县级", "相关示例"];
const MAX_ZOOM = 6;
const PIN_DISTANCE = 23;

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

export function mountMap(root, dishes, keys, showCard, openingId) {
  let selected, entry, map, timer;
  let visible = [];
  let alive = true;
  let zoom = 1;
  let clusters = [];
  let expandedCluster;
  let gestureMoved = false;
  let suppressClick = false;
  let pinch;
  const pointers = new Map();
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
  const credit = root.querySelector("#map-credit");
  const standardCredit = credit.textContent;
  const image = frame.querySelector("img");
  const zoomIn = root.querySelector('[data-zoom="in"]');
  const zoomOut = root.querySelector('[data-zoom="out"]');
  const zoomReadout = root.querySelector("#map-zoom-value");

  province.innerHTML += [...new Set(dishes.map(d => d.province))].sort((a, b) => a.localeCompare(b, "zh-CN"))
    .map(name => `<option>${esc(name)}</option>`).join("");
  level.innerHTML += levels.map(name => `<option>${name}</option>`).join("");
  for (const [kind, name] of Object.entries(onlineMapNames)) {
    if (keys[kind]) mapSwitch.add(new Option(name, kind));
  }
  mapSwitch.add(new Option(providerNames.geographic, "geographic"));
  mapSwitch.parentElement.hidden = false;

  function buttonFor(place) {
    const selectedState = place.key === selected;
    return `<button class="atlas-place" type="button" data-place="${esc(place.key)}" aria-pressed="${selectedState}">
      <span><strong>${esc(place.name)}</strong><small>${esc(place.province)}</small></span>
      <span class="place-count">${place.dishes.length} 项</span>
    </button>`;
  }

  function select(place, fromMap = false) {
    expandedCluster = undefined;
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
    const { width, height } = frame.getBoundingClientRect();
    if (!width || !height) return;
    clusters = [];
    for (const place of visible) {
      if (!Array.isArray(place.onMap)) continue;
      const [x, y] = place.onMap;
      const group = clusters.find(g => Math.hypot((x - g.x) * width, (y - g.y) * height) < PIN_DISTANCE * 100);
      if (group) {
        const count = group.places.length;
        group.x = (group.x * count + x) / (count + 1);
        group.y = (group.y * count + y) / (count + 1);
        group.places.push(place);
      } else clusters.push({ x, y, places: [place] });
    }
    layer.innerHTML = clusters.map(({ x, y, places: group }, index) => {
      const style = `style="--pin-x:${x}%; --pin-y:${y}%"`;
      if (group.length > 1) {
        return `<button type="button" class="atlas-pin atlas-cluster" data-cluster="${index}" ${style}
          aria-label="${group.length} 个附近地点，${zoom < MAX_ZOOM ? '放大查看' : '查看地点列表'}"><span>${group.length}</span></button>`;
      }
      const [place] = group;
      return `<button type="button" class="atlas-pin" data-place="${esc(place.key)}" aria-pressed="${place.key === selected}"
        aria-label="${esc(place.name)}，${place.dishes.length} 个项目" title="${esc(place.name)} · ${place.dishes.length} 项" ${style}><span></span></button>`;
    }).join("");
  }

  function showCluster(cluster) {
    expandedCluster = cluster;
    selected = entry = undefined;
    paintSelections();
    selectedView.hidden = false;
    selectedView.innerHTML = `<div class="place-head"><h2>附近 ${cluster.places.length} 个地点</h2>
      <button class="icon-button" type="button" data-close aria-label="关闭地点详情">×</button></div>
      <div class="place-dish-list">${cluster.places.map(buttonFor).join("")}</div>`;
    if (matchMedia("(max-width: 820px)").matches) selectedView.scrollIntoView({ block: "start" });
    selectedView.querySelector("[data-place]")?.focus({ preventScroll: true });
  }

  function drawProviderPins(fit) {
    map?.replaceMarkers(visible.filter(place => Array.isArray(place.position)), select, fit);
  }

  function filter() {
    expandedCluster = undefined;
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

  function updateZoomControls() {
    const value = map ? map.getZoom() : zoom;
    zoomOut.disabled = value <= (map ? (map.minZoom ?? 3) : 1);
    zoomIn.disabled = value >= (map ? (map.maxZoom ?? 16) : MAX_ZOOM);
    zoomReadout.textContent = map && !map.minZoom ? `级别 ${Math.round(value)}` : `${Math.round(value * 100)}%`;
  }

  function viewportCenter() {
    const box = raster.getBoundingClientRect();
    return { x: box.left + raster.clientWidth / 2, y: box.top + raster.clientHeight / 2 };
  }

  function setZoom(next, anchor = viewportCenter(), destination = anchor) {
    const previous = frame.getBoundingClientRect();
    if (!previous.width || !previous.height) return;
    const relativeX = (anchor.x - previous.left) / previous.width;
    const relativeY = (anchor.y - previous.top) / previous.height;
    const oldZoom = zoom;
    zoom = Math.min(MAX_ZOOM, Math.max(1, next));
    frame.style.setProperty("--zoom", zoom);
    const current = frame.getBoundingClientRect();
    raster.scrollBy(current.left + current.width * relativeX - destination.x,
      current.top + current.height * relativeY - destination.y);
    if (zoom !== oldZoom) {
      if (expandedCluster) {
        expandedCluster = undefined;
        showDetails(null);
      }
      paintPins();
    }
    updateZoomControls();
  }

  function zoomAction(action) {
    if (map) {
      if (action === "reset") map.reset();
      else map.changeZoom(action === "in" ? 1 : -1);
    } else if (action === "reset") {
      setZoom(1);
      raster.scrollTo(0, 0);
    } else setZoom(zoom * (action === "in" ? 1.5 : 1 / 1.5));
  }

  function gesture() {
    const [a, b] = pointers.values();
    return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, distance: Math.hypot(a.x - b.x, a.y - b.y) };
  }

  function pointerDown(event) {
    if (event.button !== 0) return;
    if (!pointers.size) gestureMoved = suppressClick = false;
    pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.size === 2) {
      pinch = gesture();
      gestureMoved = true;
    }
  }

  function pointerMove(event) {
    const previous = pointers.get(event.pointerId);
    if (!previous) return;
    const next = { x: event.clientX, y: event.clientY };
    const dx = next.x - previous.x, dy = next.y - previous.y;
    if (!gestureMoved && Math.hypot(dx, dy) < 5) return;
    gestureMoved = true;
    if (!raster.hasPointerCapture(event.pointerId)) raster.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, next);
    if (pointers.size > 1) {
      const current = gesture();
      if (pinch?.distance > 0) setZoom(zoom * (current.distance / pinch.distance), pinch, current);
      pinch = current;
    } else raster.scrollBy(-dx, -dy);
  }

  function pointerEnd(event) {
    if (!pointers.delete(event.pointerId)) return;
    if (pointers.size < 2) pinch = undefined;
    if (!pointers.size) suppressClick = gestureMoved;
  }

  function closeOnlineMap() {
    const previous = map;
    map = undefined;
    previous?.destroy();
    mapRegion.replaceChildren();
  }

  function showDefault() {
    closeOnlineMap();
    mapRegion.hidden = true;
    raster.hidden = false;
    mapSwitch.value = "standard";
    credit.textContent = standardCredit;
    paintPins();
    updateZoomControls();
  }

  async function switchMap() {
    const kind = mapSwitch.value;
    if (kind === "standard") {
      showDefault();
      return;
    }
    mapSwitch.disabled = true;
    const fail = () => {
      if (!alive) return;
      showDefault();
      result.textContent += ` · ${providerNames[kind]}暂不可用`;
    };
    try {
      const mount = await (kind === "geographic" ? prepareGeographicMap() : prepareOnlineMap(kind, keys[kind]));
      if (!alive) return;
      closeOnlineMap();
      const canvas = document.createElement("div");
      canvas.id = "online-map-canvas";
      mapRegion.append(canvas);
      mapRegion.hidden = false;
      map = mount(canvas, updateZoomControls, fail);
      raster.hidden = true;
      mapRegion.setAttribute("aria-label", providerNames[kind]);
      credit.textContent = kind === "geographic" ? "行政区边界：阿里云 DataV.GeoAtlas" : `底图：${providerNames[kind]}`;
      drawProviderPins(Boolean(province.value || search.value.trim()));
      updateZoomControls();
    } catch {
      fail();
    } finally {
      mapSwitch.disabled = false;
    }
  }

  function click(event) {
    const pin = event.target.closest("[data-place]");
    const option = event.target.closest("[data-entry]");
    const zoomButton = event.target.closest("[data-zoom]");
    const clusterButton = event.target.closest("[data-cluster]");
    if ((pin?.classList.contains("atlas-pin") || clusterButton) && suppressClick && event.detail) return;
    if (clusterButton) {
      const cluster = clusters[Number(clusterButton.dataset.cluster)];
      if (!cluster) return;
      if (zoom >= MAX_ZOOM) showCluster(cluster);
      else {
        const { left, top, width, height } = frame.getBoundingClientRect();
        setZoom(zoom * 1.8, { x: left + cluster.x * width / 100, y: top + cluster.y * height / 100 }, viewportCenter());
        raster.focus({ preventScroll: true });
      }
    } else if (pin) {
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
      zoomAction(zoomButton.dataset.zoom);
    } else if (event.target.closest("[data-close]")) {
      selected = entry = undefined;
      expandedCluster = undefined;
      paintSelections();
      showDetails(null);
    }
  }

  const delayedFilter = () => { clearTimeout(timer); timer = setTimeout(filter, 70); };
  search.addEventListener("input", delayedFilter);
  province.addEventListener("change", filter);
  level.addEventListener("change", filter);
  mapSwitch.addEventListener("change", switchMap);
  root.addEventListener("click", click);
  raster.addEventListener("pointerdown", pointerDown);
  raster.addEventListener("pointermove", pointerMove);
  for (const type of ["pointerup", "pointercancel", "lostpointercapture", "pointerleave"]) {
    raster.addEventListener(type, event => {
      if (type !== "pointerleave" || !raster.hasPointerCapture(event.pointerId)) pointerEnd(event);
    });
  }
  raster.addEventListener("wheel", event => {
    if (!event.deltaY) return;
    event.preventDefault();
    setZoom(zoom * (event.deltaY < 0 ? 1.2 : 1 / 1.2), { x: event.clientX, y: event.clientY });
  }, { passive: false });
  raster.addEventListener("keydown", event => {
    const action = { "+": "in", "=": "in", "-": "out", Home: "reset" }[event.key];
    if (action) { event.preventDefault(); zoomAction(action); }
  });
  image.addEventListener("load", paintPins, { once: true });
  const resize = new ResizeObserver(paintPins);
  resize.observe(raster);
  updateZoomControls();
  filter();
  mapSwitch.value = keys.tianditu ? "tianditu" : "geographic";
  switchMap();
  return () => {
    alive = false;
    clearTimeout(timer);
    resize.disconnect();
    closeOnlineMap();
    root.removeEventListener("click", click);
  };
}
