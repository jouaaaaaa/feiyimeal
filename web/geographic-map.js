const boundaryUrl = "/assets/china-administrative.json";
const mapName = "feiyimeal-china";
const maxZoom = 40;
let prepared;

async function boundaries(url, minimum) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10000) });
  if (!response.ok) throw new Error("行政区地图不可用");
  const layer = await response.json();
  if (layer.type !== "FeatureCollection" || !Array.isArray(layer.features) || layer.features.length < minimum) {
    throw new Error("行政区地图数据不完整");
  }
  return layer.features;
}

export function prepareGeographicMap() {
  prepared ??= Promise.all([
    import("./assets/echarts-map.js"),
    boundaries(boundaryUrl, 34),
    boundaries("/assets/china-cities.json", 333).catch(() => []),
  ]).then(([charts, national, cities]) => {
    // Keep the original national features for municipalities, HK, Macao, Taiwan and the maritime line.
    const parents = new Set(cities.map(f => f.properties.parent.adcode));
    const features = national.filter(f => !parents.has(f.properties.adcode)).concat(cities);
    const regions = new Map([...national, ...cities].map(({ properties }) => [String(properties.adcode), properties]));
    charts.registerMap(mapName, { type: "FeatureCollection", features });
    return (container, onZoom, initial) => mountGeographicMap(charts, container, onZoom, initial, regions, features);
  }).catch(error => {
    prepared = undefined;
    throw error;
  });
  return prepared;
}

const markerData = places => places.map(({ name, position, dishes }) => ({
  name: `${name} · ${dishes.length} 项`, value: position,
}));

function mountGeographicMap(charts, container, onZoom, { places, select, center, zoom = 5, markerSize = 7, selectRegion }, regions, features) {
  const chart = charts.init(container, null, { renderer: "canvas", devicePixelRatio: Math.min(window.devicePixelRatio, 2) });
  let visible = places, selectPlace = select;
  const byName = new Map(features.map(({ properties }) => [properties.name, String(properties.adcode)]));
  function palette() {
    const css = getComputedStyle(container);
    const color = (token, fallback) => css.getPropertyValue(token).trim() || fallback;
    return {
      tooltip: { backgroundColor: color("--panel", "#fff"), textStyle: { color: color("--ink", "#493b32") } },
      geo: {
        itemStyle: { areaColor: color("--map-area", "#eee3cb"), borderColor: color("--map-border", "#a99a7b"), borderWidth: .45 },
        emphasis: { label: { show: true, color: color("--map-label", "#493b32") },
          itemStyle: { areaColor: color("--map-hover", "#e2cba1") } },
      },
      point: { opacity: 1, borderWidth: 1, color: color("--map-pin", "#a43a27"), borderColor: color("--map-pin-edge", "#fff4df") },
    };
  }
  const colors = palette();
  // Initialize geometry, palette and points together instead of rebuilding the
  // entire canvas separately for each part of the first draw.
  chart.setOption({
    animation: false,
    tooltip: { renderMode: "richText", trigger: "item", ...colors.tooltip },
    geo: {
      map: mapName, roam: true, zoom: center ? zoom : 1, center: center ?? null, scaleLimit: { min: 1, max: maxZoom },
      layoutCenter: ["50%", "50%"], layoutSize: "94%", aspectScale: .8, silent: false,
      tooltip: { show: false }, ...colors.geo,
    },
    series: [{
      type: "scatter", coordinateSystem: "geo", symbolSize: markerSize,
      itemStyle: colors.point, emphasis: { scale: 1.5 },
      tooltip: { formatter: item => item.data.name }, data: markerData(visible),
    }],
  });
  const appearance = new MutationObserver(() => {
    const { tooltip, geo, point } = palette();
    chart.setOption({ tooltip, geo, series: [{ itemStyle: point }] });
  });
  appearance.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  const resize = new ResizeObserver(() => {
    if (chart.getWidth() !== container.clientWidth || chart.getHeight() !== container.clientHeight) chart.resize();
  });
  resize.observe(container);
  const getZoom = () => chart.getOption().geo[0].zoom ?? 1;
  function setView(zoom, center) {
    chart.setOption({ geo: { zoom, center } });
    onZoom();
  }
  chart.on("georoam", onZoom);
  chart.on("click", { seriesIndex: 0 }, event => {
    if (event.componentType !== "series") return;
    const place = visible?.[event.dataIndex];
    if (place) selectPlace(place, true);
  });
  if (selectRegion) chart.on("click", { geoIndex: 0 }, event => {
    if (event.componentType === "geo" && event.name) selectRegion(byName.get(event.name));
  });
  return {
    hasCities: features.length > 300,
    hasRegion: code => regions.has(code),
    focusRegion(code) {
      const region = regions.get(code);
      const match = region && byName.has(region.name);
      const center = region?.centroid ?? region?.center;
      chart.setOption({ geo: {
        regions: match ? [{ name: region.name, label: { show: true, color: "#492916",
          backgroundColor: "#fff4deed", padding: [3, 5], borderRadius: 4 }, itemStyle: { areaColor: "#ddb880" } }] : [],
        ...(center ? { center, zoom: region.level === "city" || match ? 10 : 3.5 } : { center: null, zoom: 1 }),
      } });
      onZoom();
    },
    minZoom: 1, maxZoom,
    getZoom,
    focusPlace: (position, level = 5) => setView(level, position),
    changeZoom: direction => setView(Math.max(1, Math.min(maxZoom, getZoom() * (direction > 0 ? 1.5 : 1 / 1.5))), chart.getOption().geo[0].center),
    reset: () => setView(1, null),
    replaceMarkers(places, select, fit) {
      visible = places;
      selectPlace = select;
      const focus = fit && places.length === 1;
      chart.setOption({ series: [{ data: markerData(places) }],
        ...(focus ? { geo: { zoom: 5, center: places[0].position } } : {}) });
      if (focus) onZoom();
    },
    destroy() { appearance.disconnect(); resize.disconnect(); chart.dispose(); },
  };
}
