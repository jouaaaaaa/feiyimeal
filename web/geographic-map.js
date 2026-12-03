const boundaryUrl = "https://geo.datav.aliyun.com/areas_v3/bound/100000_full.json";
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
      itemStyle: { areaColor: "#eee3cb", borderColor: "#a99a7b", borderWidth: .7 },
      emphasis: { label: { show: true, color: "#493b32" }, itemStyle: { areaColor: "#e2cba1" } },
    },
    series: [{
      type: "scatter", coordinateSystem: "geo", symbolSize: 7,
      itemStyle: { color: "#a43a27", opacity: 1, borderColor: "#fff4df", borderWidth: 1 },
      emphasis: { scale: 1.5 },
      tooltip: { formatter: item => item.data.name },
      data: [],
    }],
  });
  let visible, selectPlace;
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
    destroy() { resize.disconnect(); chart.dispose(); },
  };
}
