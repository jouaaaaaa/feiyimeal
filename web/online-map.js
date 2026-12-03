const CHINA_CENTER = [104.08, 34];
const INITIAL_ZOOM = 4;
const MIN_ZOOM = 3;
const MAX_ZOOM = 16;
const pending = new Map();

export const onlineMapNames = { amap: "高德地图", tianditu: "天地图" };

function loadProvider(kind, key) {
  const available = () => {
    const sdk = kind === "amap" ? window.AMap : window.T;
    return sdk?.Map && sdk.Marker && (kind === "amap" || sdk.Icon && sdk.Point && sdk.LngLat);
  };
  if (available()) return Promise.resolve();
  if (!pending.has(kind)) {
    const loading = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      if (kind === "amap") {
        window._AMapSecurityConfig = { serviceHost: location.origin + "/_AMapService" };
        script.src = "https://webapi.amap.com/maps?v=2.0&key=" + encodeURIComponent(key);
      } else {
        script.src = "https://api.tianditu.gov.cn/api?v=4.0&tk=" + encodeURIComponent(key);
      }
      function finish(ok) {
        clearInterval(poll);
        clearTimeout(timeout);
        script.removeEventListener("error", fail);
        if (ok) resolve();
        else {
          script.remove();
          reject(new Error("在线地图加载失败"));
        }
      }
      function fail() { finish(false); }
      const poll = setInterval(() => { if (available()) finish(true); }, 60);
      const timeout = setTimeout(fail, 8500);
      script.addEventListener("error", fail, { once: true });
      document.head.append(script);
    });
    pending.set(kind, loading.catch(error => {
      pending.delete(kind);
      throw error;
    }));
  }
  return pending.get(kind);
}

export async function prepareOnlineMap(kind, key) {
  await loadProvider(kind, key);
  return kind === "amap" ? mountAMap : mountTianditu;
}

function mountAMap(container, onZoom, onError) {
  const AMap = window.AMap;
  const map = new AMap.Map(container, { center: CHINA_CENTER, zoom: INITIAL_ZOOM, zooms: [MIN_ZOOM, MAX_ZOOM], viewMode: "2D" });
  let markers = [];
  map.on("zoomend", onZoom);
  map.on("error", onError);
  return {
    getZoom: () => map.getZoom(),
    changeZoom: amount => map.setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, map.getZoom() + amount))),
    reset: () => map.setZoomAndCenter(INITIAL_ZOOM, CHINA_CENTER),
    replaceMarkers(places, select, fit) {
      if (markers.length) map.remove(markers);
      markers = places.map(place => {
        const dot = document.createElement("span");
        dot.className = "online-map-dot";
        const marker = new AMap.Marker({ title: place.name, position: place.position, content: dot, anchor: "center" });
        marker.on("click", () => select(place, true));
        return marker;
      });
      if (markers.length) map.add(markers);
      if (fit && markers.length) map.setFitView(markers, false, [45, 45, 45, 45], 7);
    },
    destroy() {
      map.off("zoomend", onZoom);
      map.off("error", onError);
      map.destroy();
    },
  };
}

function mountTianditu(container, onZoom) {
  const T = window.T;
  const map = new T.Map(container.id, { minZoom: MIN_ZOOM, maxZoom: MAX_ZOOM });
  const point = ([longitude, latitude]) => new T.LngLat(longitude, latitude);
  const reset = () => map.centerAndZoom(point(CHINA_CENTER), container.clientWidth < 550 ? MIN_ZOOM : INITIAL_ZOOM);
  reset();
  map.enableScrollWheelZoom();
  map.addEventListener("zoomend", onZoom);

  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 24;
  const drawing = canvas.getContext("2d");
  drawing.beginPath();
  drawing.arc(12, 12, 4, 0, Math.PI * 2);
  drawing.fillStyle = "#a33a26";
  drawing.fill();
  drawing.strokeStyle = "#fff8eb";
  drawing.stroke();
  const icon = new T.Icon({ iconUrl: canvas.toDataURL(), iconSize: new T.Point(24, 24), iconAnchor: new T.Point(12, 12) });

  return {
    getZoom: () => map.getZoom(),
    changeZoom: amount => map.setZoom(Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, map.getZoom() + amount))),
    reset,
    replaceMarkers(places, select, fit) {
      map.clearOverLays();
      const points = places.map(place => {
        const location = point(place.position);
        const marker = new T.Marker(location, { icon, title: place.name });
        marker.addEventListener("click", () => select(place, true));
        map.addOverLay(marker);
        return location;
      });
      if (fit && points.length === 1) map.centerAndZoom(points[0], 7);
      else if (fit && points.length > 1) map.setViewport(points);
    },
    destroy() {
      map.removeEventListener("zoomend", onZoom);
      map.clearOverLays();
      if (typeof map.destroy === "function") map.destroy();
      else {
        map.clearLayers();
        map.disableAutoResize();
        map.disableKeyboard();
      }
    },
  };
}
