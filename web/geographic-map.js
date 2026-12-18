const boundaryUrl = "/assets/china-administrative.json";
const mapName = "feiyimeal-china";
let prepared;

export function prepareGeographicMap() {
  prepared ??= Promise.all([
    import("./assets/echarts-map.js"),
    fetch(boundaryUrl, { signal: AbortSignal.timeout(4500) }).then(response => {
      if (!response.ok) throw new Error("行政区地图不可用");
      return response.json();
    }),
  ]).then(([charts, geometry]) => {
    if (geometry.type !== "FeatureCollection" || geometry.features.length < 30) {
      throw new Error("行政区地图数据不完整");
    }
    charts.registerMap(mapName, geometry);
    return (container, onZoom, initial) => mountGeographicMap(charts, container, onZoom, initial);
  }).catch(error => {
    prepared = undefined;
    throw error;
  });
  return prepared;
}

const markerData = places => places.map(({ name, position, dishes }) => ({
  name: `${name} · ${dishes.length} 项`, value: position,
}));

function mountGeographicMap(charts, container, onZoom, { places, select, center, zoom = 5, markerSize = 7 }) {
  const chart = charts.init(container, null, { renderer: "canvas", devicePixelRatio: Math.min(window.devicePixelRatio, 2) });
  let visible = places, selectPlace = select;
  function palette() {
    const css = getComputedStyle(container);
    const color = (token, fallback) => css.getPropertyValue(token).trim() || fallback;
    return {
      tooltip: { backgroundColor: color("--panel", "#fff"), textStyle: { color: color("--ink", "#493b32") } },
      geo: {
        itemStyle: { areaColor: color("--map-area", "#eee3cb"), borderColor: color("--map-border", "#a99a7b"), borderWidth: .7 },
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
      map: mapName, roam: true, zoom: center ? zoom : 1, center: center ?? null, scaleLimit: { min: 1, max: 14 },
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
    const place = visible?.[event.dataIndex];
    if (place) selectPlace(place, true);
  });
  return {
    minZoom: 1, maxZoom: 14,
    getZoom,
    focusPlace: (position, level = 5) => setView(level, position),
    changeZoom: direction => setView(Math.max(1, Math.min(14, getZoom() * (direction > 0 ? 1.5 : 1 / 1.5))), chart.getOption().geo[0].center),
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
