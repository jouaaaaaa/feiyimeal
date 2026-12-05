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
    return (container, onZoom) => mountGeographicMap(charts, container, onZoom);
  }).catch(error => {
    prepared = undefined;
    throw error;
  });
  return prepared;
}

function mountGeographicMap(charts, container, onZoom) {
  const chart = charts.init(container, null, { renderer: "canvas", devicePixelRatio: Math.min(window.devicePixelRatio, 2) });
  chart.setOption({
    animation: false,
    tooltip: { renderMode: "richText", trigger: "item" },
    geo: {
      map: mapName, roam: true, zoom: 1, scaleLimit: { min: 1, max: 14 },
      layoutCenter: ["50%", "50%"], layoutSize: "94%", aspectScale: .8, silent: false,
      tooltip: { show: false },
      itemStyle: { borderWidth: .7 },
      emphasis: { label: { show: true } },
    },
    series: [{
      type: "scatter", coordinateSystem: "geo", symbolSize: 7,
      itemStyle: { opacity: 1, borderWidth: 1 },
      emphasis: { scale: 1.5 },
      tooltip: { formatter: item => item.data.name },
      data: [],
    }],
  });
  let visible, selectPlace;
  function applyPalette() {
    const css = getComputedStyle(container);
    const color = (token, fallback) => css.getPropertyValue(token).trim() || fallback;
    chart.setOption({
      tooltip: { backgroundColor: color("--panel", "#fff"), textStyle: { color: color("--ink", "#493b32") } },
      geo: {
        itemStyle: { areaColor: color("--map-area", "#eee3cb"), borderColor: color("--map-border", "#a99a7b") },
        emphasis: { label: { color: color("--map-label", "#493b32") }, itemStyle: { areaColor: color("--map-hover", "#e2cba1") } },
      },
      series: [{ itemStyle: { color: color("--map-pin", "#a43a27"), borderColor: color("--map-pin-edge", "#fff4df") } }],
    });
  }
  const appearance = new MutationObserver(applyPalette);
  appearance.observe(document.documentElement, { attributeFilter: ["data-theme"] });
  applyPalette();
  const resize = new ResizeObserver(() => chart.resize());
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
    focusPlace: position => setView(5, position),
    changeZoom: direction => setView(Math.max(1, Math.min(14, getZoom() * (direction > 0 ? 1.5 : 1 / 1.5))), chart.getOption().geo[0].center),
    reset: () => setView(1, null),
    replaceMarkers(places, select, fit) {
      visible = places;
      selectPlace = select;
      chart.setOption({ series: [{ data: places.map(({ name, position, dishes }) => ({
        name: `${name} · ${dishes.length} 项`, value: position,
      })) }] });
      if (fit && places.length === 1) setView(5, places[0].position);
    },
    destroy() { appearance.disconnect(); resize.disconnect(); chart.dispose(); },
  };
}
