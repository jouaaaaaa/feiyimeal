const cache = new Map();
const entities = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
export const esc = value => String(value).replace(/[&<>"']/g, char => entities[char]);

export function stored(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? cache.get(key) ?? fallback;
  } catch {
    return cache.get(key) ?? fallback;
  }
}

export function store(key, value) {
  cache.set(key, value);
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // The current tab still works when storage is blocked.
  }
}

export function uuid() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = [...bytes].map(byte => byte.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export async function api(path, body) {
  const headers = {};
  if (path !== "/api/catalog") {
    let player = stored("xunwei-player");
    if (!player) {
      player = uuid();
      store("xunwei-player", player);
    }
    headers["X-Player"] = player;
  }
  if (body) headers["Content-Type"] = "application/json";
  const response = await fetch(path, {
    headers,
    method: body ? "POST" : "GET",
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(12000),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "服务暂不可用");
  return result;
}

let toastTimeout;
export function toast(message) {
  const node = document.querySelector("#toast");
  node.textContent = message;
  node.hidden = false;
  clearTimeout(toastTimeout);
  toastTimeout = setTimeout(() => { node.hidden = true; }, 2300);
}
